import { app, dialog, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { createUpdater, type Updater, type UpdateEvent } from '../updater'
import { consumeMacUpdateError } from '../updater/mac'
import { mt } from '../i18n'
import type { ResolvedLocale } from '../../shared/locale'

export interface UpdaterIpcHandle {
  updater: Updater
  checkOnLaunch: () => void
}

// 只有「一次检查的结论」值得缓存回放:available / downloaded 是用户需要采取行动的信息,
// not-available / error 是本次检查的答复,几分钟后打开设置仍有意义。
// checking / downloading 是瞬态进度,回放会让用户看到一个早已结束的「检查中/下载中」,
// 反而误导,故不缓存。
const REPLAYABLE_STATUS: ReadonlySet<UpdateEvent['status']> = new Set([
  'available',
  'downloaded',
  'error',
  'not-available'
])

export function isReplayableUpdateEvent(event: UpdateEvent): boolean {
  return REPLAYABLE_STATUS.has(event.status)
}

export function registerUpdaterIpc(
  getWindow: () => BrowserWindow | null,
  getLocale?: () => ResolvedLocale,
  ensureWindow?: () => void
): UpdaterIpcHandle {
  const loc = (): ResolvedLocale => getLocale?.() ?? 'zh'
  // 设置面板由 antd Modal 包裹,首次打开前 children 不渲染,启动时(3s 后)推送的事件会被丢弃,
  // 因此这里缓存最近一次可回放的事件,供渲染层挂载时主动来取。
  let lastEvent: UpdateEvent | null = null

  const emit = (event: UpdateEvent): void => {
    if (isReplayableUpdateEvent(event)) {
      lastEvent = event
    }
    getWindow()?.webContents.send('update:event', event)
  }

  const updater = createUpdater(emit, loc)

  // mac 自研替换脚本在 app 退出后才运行,失败无处上报 —— 它把原因写进错误文件,
  // 这里在启动时消费并转为可回放的 error 事件(仅 mac 产物,别在其他平台去读删临时目录同名文件)
  if (process.platform === 'darwin') {
    const lastInstallError = consumeMacUpdateError()
    if (lastInstallError) {
      emit({
        status: 'error',
        message: mt('updater.prevInstallFailed', loc(), { detail: lastInstallError })
      })
    }
  }

  // 「重启并安装」先走正常 app.quit(),由未保存草稿守卫决定保存/放弃/取消;
  // 全部窗口真正关闭(will-quit,不会被 beforeunload 再拦下)后才执行安装。
  // will-quit 里先 preventDefault 挂起退出,等 install() 完成(mac 异步写脚本并 spawn 替换脚本):
  // 只有真正装好/拉起(install 返回非 false)才 app.quit() 放行;回退手动下载或失败时复位状态并保活窗口,
  // 绝不把应用关掉却没装上。
  let installState: 'idle' | 'requested' | 'running' | 'done' = 'idle'

  app.on('will-quit', (event) => {
    if (installState !== 'requested') return
    event.preventDefault()
    installState = 'running'
    Promise.resolve()
      .then(() => updater.install())
      .then((started) => {
        if (started === false) {
          installState = 'idle'
          ensureWindow?.()
          // 没装上时必须让用户当场知道原因:mac 多半已发具体 error 并打开下载页,Linux 未发时这里补一条;
          // 原生弹窗不依赖新窗口 React 何时挂载完(避免只剩缓存 lastEvent 却看不到提示)
          if (lastEvent?.status !== 'error') {
            emit({ status: 'error', message: mt('updater.installNotCompleted', loc()) })
          }
          const detail = lastEvent?.status === 'error' ? lastEvent.message : mt('updater.installNotCompleted', loc())
          void dialog.showMessageBox({ type: 'error', title: 'Scriptman', message: detail }).catch(() => undefined)
          return
        }
        installState = 'done'
        app.quit()
      })
      .catch((err: unknown) => {
        console.error('[EasyOps] 退出时安装更新失败:', err)
        const message = err instanceof Error ? err.message : String(err)
        installState = 'idle'
        emit({ status: 'error', message })
        ensureWindow?.()
        void dialog.showMessageBox({ type: 'error', title: 'Scriptman', message }).catch(() => undefined)
      })
  })

  ipcMain.handle('update:check', async () => {
    await updater.check()
  })

  ipcMain.handle('update:download', async () => {
    await updater.download()
  })

  ipcMain.handle('update:install', () => {
    if (installState === 'running' || installState === 'done') return
    // Linux deb/rpm 走异步 pkexec:保持窗口显示「安装中」直到子进程退出,装完再正常 app.quit() 拉起新实例,
    // 不走 will-quit 挂起退出(旧路径配 spawnSync 会把主线程卡死)。AppImage / Windows / mac 沿用 will-quit 流程。
    if (process.platform === 'linux' && !process.env.APPIMAGE) {
      installState = 'running'
      void Promise.resolve()
        .then(() => updater.install())
        .then((started) => {
          if (started === false) {
            installState = 'idle'
            return
          }
          installState = 'done'
          app.quit()
        })
        .catch((err: unknown) => {
          installState = 'idle'
          emit({ status: 'error', message: err instanceof Error ? err.message : String(err) })
        })
      return
    }
    installState = 'requested'
    app.quit()
  })

  ipcMain.handle('update:cancelInstall', () => {
    // running 表示安装子进程仍在跑,不能假称取消;requested/done 是尚未执行或装完待退出,可复位
    if (installState !== 'requested' && installState !== 'done') return
    installState = 'idle'
    // 通知界面退出「安装中」状态;否则取消退出后设置页会一直转圈、禁用按钮像假死
    emit({ status: 'idle' })
  })

  ipcMain.handle('update:lastEvent', (): UpdateEvent | null => lastEvent)

  return {
    updater,
    checkOnLaunch: () => {
      void updater.check().catch((err: unknown) => {
        emit({ status: 'error', message: err instanceof Error ? err.message : String(err) })
      })
    }
  }
}
