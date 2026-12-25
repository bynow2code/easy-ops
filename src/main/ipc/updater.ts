import { app, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { createUpdater, type Updater, type UpdateEvent } from '../updater'
import { consumeMacUpdateError } from '../updater/mac'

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

export function registerUpdaterIpc(getWindow: () => BrowserWindow | null): UpdaterIpcHandle {
  // 设置面板由 antd Modal 包裹,首次打开前 children 不渲染,启动时(3s 后)推送的事件会被丢弃,
  // 因此这里缓存最近一次可回放的事件,供渲染层挂载时主动来取。
  let lastEvent: UpdateEvent | null = null

  const emit = (event: UpdateEvent): void => {
    if (isReplayableUpdateEvent(event)) {
      lastEvent = event
    }
    getWindow()?.webContents.send('update:event', event)
  }

  const updater = createUpdater(emit)

  // mac 自研替换脚本在 app 退出后才运行,失败无处上报 —— 它把原因写进错误文件,
  // 这里在启动时消费并转为可回放的 error 事件(仅 mac 产物,别在其他平台去读删临时目录同名文件)
  if (process.platform === 'darwin') {
    const lastInstallError = consumeMacUpdateError()
    if (lastInstallError) {
      emit({
        status: 'error',
        message: `上次自动更新未完成:${lastInstallError},请重新检查更新,仍失败时请手动下载安装`
      })
    }
  }

  // 「重启并安装」先走正常 app.quit(),由未保存草稿守卫决定保存/放弃/取消;
  // 全部窗口真正关闭(will-quit,不会被 beforeunload 再拦下)后才执行安装。
  // will-quit 里先 preventDefault 挂起退出,等 install() 完成(mac 异步写脚本并 spawn 替换脚本)
  // 再调 app.quit() 放行真正退出;若失败或超时也保证退出,不会把应用卡在无窗口状态。
  let installState: 'idle' | 'requested' | 'running' | 'done' = 'idle'

  app.on('will-quit', (event) => {
    if (installState !== 'requested') return
    event.preventDefault()
    installState = 'running'
    Promise.resolve()
      .then(() => updater.install())
      .catch((err: unknown) => {
        console.error('[EasyOps] 退出时安装更新失败:', err)
      })
      .finally(() => {
        installState = 'done'
        app.quit()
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
    installState = 'requested'
    app.quit()
  })

  ipcMain.handle('update:cancelInstall', () => {
    if (installState === 'requested') installState = 'idle'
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
