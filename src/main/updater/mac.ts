import { mt, type MainMessageKey } from '../i18n'
import type { ResolvedLocale } from '../../shared/locale'
import { app, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, readFileSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { compareVersions, decideMacUpdateAction, deriveAppPath, buildReplaceScript, parseLatestMacChecksums } from './version'
import { createPercentReporter, parseContentLength } from './progress'
import type { UpdateEvent } from './win-linux'

const REPO = 'bynow2code/scriptman'
const WORK_DIR_PREFIX = 'easyops-update-'

/** API / 清单这类轻量请求的整体超时;GitHub 连接挂起时不能让检查更新永远悬着 */
const FETCH_TIMEOUT_MS = 15_000
/** zip 下载的空闲超时:整体时限在慢速网络下不可行,只惩罚「长时间一个字节都不来」的死连接 */
const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000

/** mac 自研替换脚本的失败现场落点:放每用户私有的 userData,不放多用户共享的 /tmp */
function errorFilePath(): string {
  return path.join(app.getPath('userData'), 'easyops-update-error.log')
}

/** 读取并清除上次自动替换脚本写入的错误现场;无则返回 null */
export function consumeMacUpdateError(): string | null {
  const filePath = errorFilePath()
  try {
    const text = readFileSync(filePath, 'utf8').trim()
    try {
      // 读走后立即清空内容而不是异步删除:同步生效、不留竞态,下次读到空串即不再重复提示
      writeFileSync(filePath, '', 'utf8')
    } catch {
      // 清空失败不影响本次提示
    }
    return text.length > 0 ? text : null
  } catch {
    return null
  }
}

function sha512File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('base64')))
    stream.on('error', reject)
  })
}

interface Release {
  version: string
  htmlUrl: string
  assets: { name: string; browser_download_url: string }[]
  checksums: Record<string, string>
}

/**
 * 直接拉取非预发布最新版的 latest-mac.yml(与 electron-updater 同一份清单)。
 * 不走 api.github.com:未认证 API 限流只有 60 次/小时/IP,共享出口 IP 很容易吃到 403;
 * 静态 download 地址无此限流,且一份清单同时带版本号与各 zip 的 sha512,不用二次拉清单。
 * /releases/latest 与 /releases/latest/download 同样只指向非预发布版,语义与旧 API 一致。
 */
async function fetchLatestRelease(locale: ResolvedLocale = 'zh'): Promise<Release> {
  const manifestUrl = `https://github.com/${REPO}/releases/latest/download/latest-mac.yml`
  const response = await fetch(manifestUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Scriptman' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(mt('updater.fetchReleaseFailed', locale, { status: response.status }))
  const yml = await response.text()
  const version = yml.match(/^version:\s*['"]?([^'"\s]+)['"]?\s*$/m)?.[1] ?? ''
  if (!version) throw new Error(mt('updater.noVersionInManifest', locale))
  const checksums = parseLatestMacChecksums(yml)
  return {
    version,
    htmlUrl: `https://github.com/${REPO}/releases/tag/v${version}`,
    assets: Object.keys(checksums).map((name) => ({
      name,
      browser_download_url: `https://github.com/${REPO}/releases/download/v${version}/${name}`
    })),
    checksums
  }
}

async function canWrite(targetDir: string): Promise<boolean> {
  try {
    await fs.access(targetDir, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

function runDitto(source: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('ditto', ['-x', '-k', source, target], (err) => (err ? reject(err) : resolve()))
  })
}

/** 清掉上一轮没装成的残留临时目录,避免 /tmp 里堆积 zip 与解压产物 */
async function cleanupStaleWorkDirs(): Promise<void> {
  const tmp = os.tmpdir()
  const entries = await fs.readdir(tmp).catch(() => [])
  await Promise.all(
    entries
      .filter((name) => name.startsWith(WORK_DIR_PREFIX))
      .map((name) => fs.rm(path.join(tmp, name), { recursive: true, force: true }).catch(() => undefined))
  )
}

export interface MacUpdaterHandle {
  check: () => Promise<void>
  download: () => Promise<void>
  /** 返回 true 表示替换脚本已 spawn(可以退出);false 表示未安装,调用方不应退出应用 */
  install: () => Promise<boolean>
}

export function createMacUpdater(
  emit: (event: UpdateEvent) => void,
  getLocale?: () => ResolvedLocale
): MacUpdaterHandle {
  const loc = (): ResolvedLocale => getLocale?.() ?? 'zh'
  const t = (key: MainMessageKey, vars?: Record<string, string | number>): string => mt(key, loc(), vars)
  let pendingRelease: Release | null = null
  let extractedAppPath: string | null = null
  let workDir: string | null = null
  // 下载重入保护:并发进入时后者开头的 cleanupStaleWorkDirs 会删掉前者正在写的 workDir,
  // 首个下载流随即报错,用户看到莫名的 error。IPC 层直接拦下第二次调用
  let downloading = false

  const openReleasePage = async (url: string): Promise<void> => {
    await shell.openExternal(url)
  }

  return {
    async check() {
      // 下载进行中忽略新的检查:否则清掉/替换 pendingRelease 会让正在跑的 download() 读不到候选或张冠李戴
      if (downloading) return
      // 每次检查先清旧候选:即使本次检查已最新或失败,也不能留着上一轮可下载/可安装的旧包
      pendingRelease = null
      extractedAppPath = null
      if (!app.isPackaged) {
        emit({ status: 'error', message: t('updater.devMode') })
        return
      }
      emit({ status: 'checking' })
      try {
        const release = await fetchLatestRelease(loc())
        const current = app.getVersion()
        if (compareVersions(current, release.version) >= 0) {
          emit({ status: 'not-available' })
          return
        }
        pendingRelease = release
        emit({ status: 'available', version: release.version })
      } catch (err) {
        emit({ status: 'error', message: err instanceof Error ? err.message : String(err) })
      }
    },

    async download() {
      if (!pendingRelease) {
        emit({ status: 'error', message: t('updater.checkFirst') })
        return
      }
      if (downloading) {
        emit({ status: 'error', message: t('updater.downloading') })
        return
      }

      // 局部快照候选:跨 await 全程只认这一份 release,不反复读可能被外部改写的共享 pendingRelease
      const release = pendingRelease
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      // 严格匹配当前架构:fallback 到任意架构的 zip 会装上跑不起来的包(还是替换掉旧版之后),
      // 宁可走手动下载分支,绝不静默装错架构
      const asset = release.assets.find((a) => a.name.endsWith(`${arch}.zip`))

      if (!asset) {
        emit({ status: 'error', message: t('updater.noArchAsset') })
        await openReleasePage(release.htmlUrl)
        return
      }

      // check 阶段已拉取并缓存 latest-mac.yml 的 sha512;mac 无代码签名,下载完成后必须按它校验完整性
      const expectedSha512 = release.checksums[asset.name]
      if (!expectedSha512) {
        emit({ status: 'error', message: t('updater.noChecksum', { asset: asset.name }) })
        await openReleasePage(release.htmlUrl)
        return
      }

      // 到这里为止没有 await,不存在重入窗口;标志在第一个 await 前置位,finally 必然释放
      downloading = true
      try {
        await cleanupStaleWorkDirs()
        workDir = await fs.mkdtemp(path.join(os.tmpdir(), WORK_DIR_PREFIX))
        const zipPath = path.join(workDir, asset.name)

        // 空闲超时:每收到一个 chunk 就重置计时器,超过阈值一个字节都不来视为死连接,
        // abort 整条流。不能套整体超时 —— 100MB 的包在慢速网络下要下好几分钟
        const idleController = new AbortController()
        let idleTimer: ReturnType<typeof setTimeout> | null = null
        const armIdleTimer = (): void => {
          if (idleTimer) clearTimeout(idleTimer)
          idleTimer = setTimeout(
            () => idleController.abort(new Error(t('updater.downloadTimeout', { seconds: DOWNLOAD_IDLE_TIMEOUT_MS / 1000 }))),
            DOWNLOAD_IDLE_TIMEOUT_MS
          )
        }

        const response = await fetch(asset.browser_download_url, {
          redirect: 'follow',
          signal: idleController.signal
        })
        if (!response.ok || !response.body) throw new Error(t('updater.downloadHttpFailed', { status: response.status }))

        // 更新包有 100MB 以上,慢速网络下要下几分钟 —— 进度必须边下边报。
        // 这里以 content-length 为分母逐块换算百分比,交给上报器按百分比变化节流后才推给渲染层。
        // 拿不到总长度(如 chunked)时不上报:渲染层会一直停在 0%,这是刻意的取舍 —— 不虚报一个
        // 不会收敛的数字。GitHub Release 的资产必带 content-length(实测 115151193),
        // 若哪天换成开了 chunked 的 CDN,这个分支就会真的生效,届时需要改成不确定态进度条。
        const totalBytes = parseContentLength(response.headers.get('content-length'))
        const reportProgress = createPercentReporter((percent) =>
          emit({ status: 'downloading', percent })
        )
        let receivedBytes = 0

        try {
          armIdleTimer()
          await pipeline(
            Readable.fromWeb(response.body as never),
            new Transform({
              transform(chunk: Buffer, _encoding, callback) {
                armIdleTimer()
                receivedBytes += chunk.length
                reportProgress(receivedBytes, totalBytes)
                callback(null, chunk)
              }
            }),
            createWriteStream(zipPath)
          )
        } finally {
          if (idleTimer) clearTimeout(idleTimer)
        }

        const actualSha512 = await sha512File(zipPath)
        if (actualSha512 !== expectedSha512) {
          throw new Error(t('updater.shaMismatch'))
        }

        // 传输已完成。校验与解压阶段没有字节进度可报,这里补一个 100% 让 UI 停在满格而不是悬在中途。
        // content-length 可得时上报器已在最后一个 chunk 报过 100,再发一次只是重复 IPC;只有拿不到
        // 总长度(reporter 全程沉默)时,它才是唯一能告知「已下完」的信号。
        if (totalBytes === null) emit({ status: 'downloading', percent: 100 })

        const extractDir = path.join(workDir, 'extract')
        await fs.mkdir(extractDir, { recursive: true })
        await runDitto(zipPath, extractDir)

        const entries = await fs.readdir(extractDir)
        const appBundle = entries.find((name) => name.endsWith('.app'))
        if (!appBundle) throw new Error(t('updater.noAppBundle'))
        extractedAppPath = path.join(extractDir, appBundle)

        emit({ status: 'downloaded', version: release.version })
      } catch (err) {
        emit({ status: 'error', message: err instanceof Error ? err.message : String(err) })
        await openReleasePage(release.htmlUrl)
      } finally {
        downloading = false
      }
    },

    install() {
      return (async () => {
        try {
          if (!pendingRelease) {
            emit({ status: 'error', message: t('updater.checkFirst') })
            return false
          }
          if (!extractedAppPath || !workDir) {
            emit({ status: 'error', message: t('updater.downloadMissing') })
            await openReleasePage(pendingRelease.htmlUrl)
            return false
          }

          // spawn 替换脚本前确认解压产物还在:workDir 可能被下一轮清理或已被删,
          // 否则脚本会在 app 退出后静默失败,用户面对凭空消失的应用
          try {
            await fs.access(extractedAppPath)
          } catch {
            emit({ status: 'error', message: t('updater.downloadMissing') })
            await openReleasePage(pendingRelease.htmlUrl)
            return false
          }

          const appPath = deriveAppPath(app.getAppPath())
          const targetDir = path.dirname(appPath)
          const writable = await canWrite(targetDir)

          const action = decideMacUpdateAction({ appPath, canWriteTarget: writable })
          if (action === 'manual-download') {
            emit({
              status: 'error',
              message: t('updater.cannotAutoInstall')
            })
            await openReleasePage(pendingRelease.htmlUrl)
            return false
          }

          // 先清掉旧的失败现场,避免下次启动把上一次的错误当成这次的
          await fs.rm(errorFilePath(), { force: true }).catch(() => undefined)

          const script = buildReplaceScript(
            {
              appPath,
              extractedAppPath,
              workDir,
              errorFile: errorFilePath()
            },
            loc()
          )
          // mkdtemp 建 0700 随机私有目录 + 'wx' 独占写入 + 0o700 权限:
          // 多用户共享 /tmp 下别人无法预置同名文件/符号链接或调包脚本内容(与 runner.ts 同一思路)
          const replaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyops-replace-'))
          const scriptPath = path.join(replaceDir, 'replace.sh')
          await fs.writeFile(scriptPath, script, { mode: 0o700, flag: 'wx' })

          const child = spawn('/bin/sh', [scriptPath], { detached: true, stdio: 'ignore' })
          child.unref()
          // 不在这里自行 app.quit():返回 true 给调用方,由调用方确认脚本已 spawn 后再统一退出
          return true
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err)
          console.error('[EasyOps] 安装更新失败:', detail)
          emit({ status: 'error', message: t('updater.installFailed', { detail }) })
          if (pendingRelease) await openReleasePage(pendingRelease.htmlUrl).catch(() => undefined)
          return false
        }
      })()
    }
  }
}
