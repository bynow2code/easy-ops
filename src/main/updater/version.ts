import { mt } from '../i18n'
import type { ResolvedLocale } from '../../shared/locale'
export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '')
}

export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const left = normalizeVersion(a).split('.').map((n) => Number.parseInt(n, 10) || 0)
  const right = normalizeVersion(b).split('.').map((n) => Number.parseInt(n, 10) || 0)
  const length = Math.max(left.length, right.length)

  for (let i = 0; i < length; i += 1) {
    const l = left[i] ?? 0
    const r = right[i] ?? 0
    if (l > r) return 1
    if (l < r) return -1
  }
  return 0
}

/** 把 `app.getAppPath()` 剥到 .app 层级;剥不掉时原样返回,便于上层走手动下载回退 */
export function deriveAppPath(appPath: string): string {
  return appPath.replace(/\/Contents\/Resources\/app\.asar$/, '')
}

/**
 * 单引号包裹:双引号内 `$()`、反引号、`\` 仍会被 shell 展开,而路径里可能带有归档条目名等
 * 外部可控片段(见 mac 更新器对 .app 条目名的读取),必须彻底关掉展开。
 */
function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

/**
 * 后台替换脚本:等待主进程退出(上限 60 秒)→ 拷到 .new → 旧包改名为 .old → 新包改名为 .app → 去隔离 → 重启。
 * 用目录改名代替先 rm 旧包:改名只需父目录可写,旧目录内含非属主文件也不影响;新包就位失败会把旧包移回原位。
 * 任一步失败把原因追加到 errorFile(此时 app 已退出、无处上报),供下次启动读取并提示。
 */
export function buildReplaceScript(input: {
  appPath: string
  extractedAppPath: string
  workDir: string
  errorFile: string
}, locale: ResolvedLocale = 'zh'): string {
  const { appPath, extractedAppPath, workDir, errorFile } = input
  const staged = `${appPath}.new`
  const q = shQuote
  // pgrep -f 按 ERE 正则匹配:先转义路径里的正则元字符,否则带 ( / [ 的路径匹配不到字面进程
  const pgrepPattern = `${appPath}/Contents/MacOS/`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  return [
    '#!/bin/sh',
    // 失败先写错误文件再 cleanup 清理大体积下载/解压产物与脚本目录
    `fail() { printf '%s\\n' "$1" >> ${q(errorFile)} 2>/dev/null || true; cleanup; exit 1; }`,
    // 清理下载/解压产物、脚本自身与其 mkdtemp 空目录(rmdir 只删空目录)
    `cleanup() { rm -rf ${q(workDir)}; rm -f "$0"; rmdir "$(dirname "$0")" 2>/dev/null || true; }`,
    'WAITED=0',
    // 只匹配 App 包内主二进制路径:既避开 .app.new 路径,也不误伤命令行里仅提到 appPath 的无关进程
    `while pgrep -f ${q(pgrepPattern)} > /dev/null 2>&1; do`,
    '  WAITED=$((WAITED + 1))',
    // 超时说明用户在退出确认框里取消了退出:静默收工并清理现场,不写错误文件污染下次启动提示
    `  if [ "$WAITED" -ge 60 ]; then cleanup; exit 0; fi`,
    '  sleep 1',
    'done',
    // 先清掉上次中断残留的暂存目录,避免 ditto 把新文件合并进旧目录留下陈旧文件
    `rm -rf ${q(staged)} 2>/dev/null || true`,
    `ditto ${q(extractedAppPath)} ${q(staged)} || fail ${q(mt('updater.copyFailed', locale))}`,
    // 备份名带 PID 与毫秒时间戳:上次残留的 .old 即便因权限删不掉,也不会撞上或阻塞本次更新
    `BACKUP=${q(appPath)}.old-$$-${Date.now()}`,
    `[ ! -e "$BACKUP" ] || fail ${q(mt('updater.replaceFailed', locale))}`,
    `mv ${q(appPath)} "$BACKUP" || fail ${q(mt('updater.replaceFailed', locale))}`,
    `if ! mv ${q(staged)} ${q(appPath)}; then`,
    `  mv "$BACKUP" ${q(appPath)} 2>/dev/null || true`,
    `  fail ${q(mt('updater.replaceFailed', locale))}`,
    'fi',
    // 旧包若残留非属主文件删不掉不影响新包已就位;下次备份名不同,不会被残留挡住
    `rm -rf "$BACKUP" 2>/dev/null || true`,
    `xattr -dr com.apple.quarantine ${q(appPath)} 2>/dev/null || true`,
    `open ${q(appPath)}`,
    'cleanup'
  ].join('\n')
}

/**
 * 从 electron-updater 的 latest-mac.yml 提取 文件名 → sha512(base64) 映射。
 * 只认 files: 列表下的 url/sha512 项;列表结束(出现其它顶层键)即停,
 * 空/畸形输入返回空映射,由调用方决定如何失败。
 */
export function parseLatestMacChecksums(yml: string): Record<string, string> {
  const result: Record<string, string> = {}
  let inFiles = false
  let currentUrl: string | null = null

  for (const raw of yml.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === 'files:') {
      inFiles = true
      continue
    }
    if (inFiles && !/^(?:-\s+)?(?:url|sha512|size):/.test(line)) break
    if (!inFiles) continue

    const url = line.match(/^(?:-\s+)?url:\s*(\S+)$/)
    if (url) {
      currentUrl = url[1]
      continue
    }
    const sha = line.match(/^sha512:\s*(\S+)$/)
    if (sha && currentUrl) {
      result[currentUrl] = sha[1]
      currentUrl = null
    }
  }
  return result
}

export type MacUpdateAction = 'auto-replace' | 'manual-download'

export function decideMacUpdateAction(input: {
  appPath: string
  canWriteTarget: boolean
}): MacUpdateAction {
  const inApplications = input.appPath.startsWith('/Applications/') || input.appPath === '/Applications'
  if (!inApplications) return 'manual-download'
  if (!input.canWriteTarget) return 'manual-download'
  return 'auto-replace'
}
