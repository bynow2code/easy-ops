import { mt } from '../i18n'
import type { ResolvedLocale } from '../../shared/locale'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { app } from 'electron'
import electronUpdater, { type BaseUpdater } from 'electron-updater'
import { canUseSystemdRun, planRelaunch } from './linuxRelaunch'

export type UpdateEvent =
  | { status: 'checking' }
  | { status: 'available'; version: string }
  | { status: 'not-available' }
  | { status: 'downloading'; percent: number }
  | { status: 'downloaded'; version: string }
  | { status: 'installing' }
  | { status: 'idle' }
  | { status: 'error'; message: string }

export interface UpdaterHandle {
  check: () => Promise<void>
  download: () => Promise<void>
  /** 返回 true 表示安装流程已启动可退出;false 表示未安装成功;Linux deb/rpm 异步返回 Promise */
  install: () => boolean | Promise<boolean>
}

/**
 * deb/rpm 的 pkexec 安装必须异步等待:electron-updater 的 DebUpdater 用 spawnSync 跑 pkexec dpkg,
 * 放在 will-quit 里会同步冻结主进程事件循环(输完密码后界面/退出流程卡死)。
 * 参数走 "$1" 位置参数传入(不经字符串拼接 shell,路径含空格/特殊字符也安全),一次 pkexec 只弹一次密码框。
 */
function installLinuxPackageAsync(emit: (event: UpdateEvent) => void, locale: ResolvedLocale): Promise<boolean> {
  // 读 downloadedUpdateHelper.file 原始路径;LinuxUpdater.installerPath getter 做了 shell 反斜杠转义,不能直接传给 spawn
  const installerPath = (electronUpdater.autoUpdater as unknown as { downloadedUpdateHelper?: { file?: string | null } })
    .downloadedUpdateHelper?.file
  if (!installerPath || !existsSync(installerPath)) {
    emit({ status: 'error', message: mt('updater.downloadMissing', locale) })
    return Promise.resolve(false)
  }

  const shellScript = installerPath.endsWith('.rpm')
    ? 'dnf install -y "$1" || rpm -U "$1"'
    : 'dpkg -i "$1" || apt-get install -f -y'

  emit({ status: 'installing' })
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn('pkexec', ['sh', '-c', shellScript, 'sh', installerPath], { stdio: 'ignore' })
    } catch (err) {
      emit({ status: 'error', message: mt('updater.installFailed', locale, { detail: err instanceof Error ? err.message : String(err) }) })
      resolve(false)
      return
    }

    let settled = false
    const fail = (detail: string): void => {
      if (settled) return
      settled = true
      emit({ status: 'error', message: mt('updater.installFailed', locale, { detail }) })
      resolve(false)
    }

    child.on('error', (err) => fail(err.message))
    child.on('close', (code) => {
      if (settled) return
      if (code !== 0) {
        fail(`pkexec exited with code ${code}`)
        return
      }
      settled = true
      // 装完先不拉起,等 will-quit 真正触发(退出未被草稿确认框取消)才放锁并启动新版本,
      // 否则用户装完后点「取消退出」会留下新旧两个实例同时改同一份配置
      app.once('will-quit', () => {
        app.releaseSingleInstanceLock()
        relaunch(app.getPath('exe'))
      })
      resolve(true)
    })
  })
}

/**
 * 把新版本拉起来。
 *
 * 关键:systemd-run 自己也是我们的子进程,同样在**本进程所属 unit 的 cgroup** 里。
 * 如果只是 spawn 出去然后立刻退出,它可能还没把「建 unit」这个 D-Bus 请求交给 systemd,
 * 就被 unit 结束时的那轮清场一起杀掉了 —— 结果还是什么都没起来。
 * 所以这里必须**同步**发出去(execFileSync),确认请求已交给 systemd 再返回;
 * `--no-block` 让它在「任务已入队」时立刻返回,不必等 unit 启动完成。
 *
 * 失败无处上报(应用正在退出),退回普通 detached 启动 —— 那等于回到修复前的行为,聊胜于无。
 */
function relaunch(target: string): void {
  const plan = planRelaunch({
    target,
    unitName: `easyops-relaunch-${Date.now()}`,
    hasSystemdRun: canUseSystemdRun({ exists: existsSync, env: process.env }),
    env: process.env
  })

  if (plan.command === 'systemd-run') {
    try {
      execFileSync(plan.command, plan.args, { stdio: 'ignore', timeout: 5000 })
      return
    } catch {
      // systemd-run 不可用 / 会话总线不通:落到下面的普通启动
    }
  }

  try {
    const child = spawn(target, [], { detached: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    child.unref()
  } catch {
    // 见上:应用马上要退出,没有可上报的通道
  }
}

export function createWinLinuxUpdater(
  emit: (event: UpdateEvent) => void,
  getLocale?: () => ResolvedLocale
): UpdaterHandle {
  const t = (key: Parameters<typeof mt>[0]): string => mt(key, getLocale?.() ?? 'zh')
  const { autoUpdater } = electronUpdater

  autoUpdater.autoDownload = false
  // 只由「重启并安装」显式触发安装:避免正常关窗时 electron-updater 在退出钩子里静默换包且不拉起
  autoUpdater.autoInstallOnAppQuit = false

  autoUpdater.on('checking-for-update', () => emit({ status: 'checking' }))
  autoUpdater.on('update-available', (info) => emit({ status: 'available', version: info.version }))
  autoUpdater.on('update-not-available', () => emit({ status: 'not-available' }))
  autoUpdater.on('download-progress', (progress) => emit({ status: 'downloading', percent: Math.round(progress.percent) }))
  autoUpdater.on('update-downloaded', (info) => emit({ status: 'downloaded', version: info.version }))
  autoUpdater.on('error', (err) => emit({ status: 'error', message: err.message }))

  return {
    async check() {
      if (!app.isPackaged) {
        emit({ status: 'error', message: t('updater.devMode') })
        return
      }
      // Flatpak 内没有 package-type,electron-updater 会误选 AppImageUpdater 去改只读挂载;由 flatpak 自身更新
      if (process.env.FLATPAK_ID) {
        emit({ status: 'error', message: t('updater.flatpakManual') })
        return
      }
      try {
        await autoUpdater.checkForUpdates()
      } catch {
        // 失败已经过 error 事件通道推送;这里再抛会让 IPC handler 也报一次,渲染层弹两个一样的错误
      }
    },
    async download() {
      try {
        await autoUpdater.downloadUpdate()
      } catch {
        // 同 check:错误走事件通道,避免 IPC 层二次抛出
      }
    },
    install() {
      // Windows:NSIS 装完自己会把应用拉起来,不需要我们插手
      if (process.platform !== 'linux') {
        autoUpdater.quitAndInstall()
        return true
      }

      if (!process.env.APPIMAGE) {
        return installLinuxPackageAsync(emit, getLocale?.() ?? 'zh')
      }

      // AppImage:不能让它自己 spawn(新进程继承本 unit 的 cgroup,应用退出时会被一起清掉)。
      // 这里只调公开的 install(false, false) 同步换文件并拿布尔结果,不触发它的 app.quit(),
      // 拉起新版本统一交给我们(见 linuxRelaunch.ts);调用方须确保已进入真正退出流程(will-quit)。
      let renamedTo: string | null = null
      const onRenamed = (filePath: string): void => {
        renamedTo = filePath
      }
      autoUpdater.on('appimage-filename-updated', onRenamed)
      let installed = false
      try {
        // isForceRunAfter=false 时 AppImageUpdater 带 APPIMAGE_EXIT_AFTER_INSTALL 跑 AppRun 只换文件不 exec;
        // DebUpdater/RpmUpdater 收到 isForceRunAfter=false 也不会调它自己的 app.relaunch()
        // AppUpdater 类型上未声明 install,实际实例(AppImage/Deb/RpmUpdater)都是 BaseUpdater 子类
        installed = (autoUpdater as BaseUpdater).install(false, false)
      } finally {
        autoUpdater.off('appimage-filename-updated', onRenamed)
      }

      if (!installed) {
        // 必须清掉缓存里的旧 downloaded 状态,否则重开窗口后界面仍显示可安装但没有任何失败提示
        emit({ status: 'error', message: mt('updater.installNotCompleted', getLocale?.() ?? 'zh') })
        return false
      }
      // 安装真正成功、马上要拉起新版本时才放单实例锁:安装期间(dpkg/pkexec 可能几十秒)保持持锁,
      // 避免旧进程已无窗口但未退完时用户再点图标起第二个实例并发写配置
      app.releaseSingleInstanceLock()
      const appImage = process.env.APPIMAGE
      if (appImage) {
        // 同名原地覆盖(如用户把包改名为 EasyOps.AppImage,文件名不含 x.y.z)时 electron-updater
        // 不发 appimage-filename-updated,但新文件已覆盖到原路径,直接用原路径拉起
        relaunch(renamedTo ?? appImage)
      } else {
        // deb/rpm:包管理器原地覆盖安装,二进制路径不变,用它自己的 app.relaunch() 逃不出 cgroup,统一走这里
        relaunch(app.getPath('exe'))
      }
      return true
    }
  }
}
