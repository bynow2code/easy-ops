import { app, clipboard, ipcMain, type BrowserWindow } from 'electron'
import type { Settings } from '../../shared/types'
import type { ScriptsStore } from '../store/scripts'
import type { SettingsStore } from '../store/settings'
import { registerGroupIpc } from './groups'
import { registerConfigIpc } from './config'
import { registerScriptIpc } from './scripts'
import { registerShellIpc } from './shell'
import { registerUpdaterIpc } from './updater'
import { registerWindowIpc } from './window'
import { resolveAppLocale, systemLocaleTag } from '../systemLocale'

export interface IpcContext {
  scripts: ScriptsStore
  settings: SettingsStore
  getWindow: () => BrowserWindow | null
  repoUrl: string
  /** 安装更新失败且原窗口已关闭时重建主窗口,避免用户面对无窗口状态 */
  ensureWindow?: () => void
}

export function registerIpc(ctx: IpcContext): { updaterHandle: ReturnType<typeof registerUpdaterIpc> } {
  registerScriptIpc(ctx.scripts)
  registerGroupIpc(ctx.scripts)
  registerShellIpc(ctx.getWindow, ctx.settings)
  registerConfigIpc({ getWindow: ctx.getWindow, scripts: ctx.scripts, settings: ctx.settings })
  registerWindowIpc(ctx.getWindow)

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    repo: ctx.repoUrl,
    platform: process.platform,
    // 渲染层用这个区分 dev / 打包:未保存草稿的关窗拦截只在打包版开启,
    // dev 下 HMR 的整页刷新会频繁触发 beforeunload,不能被它烦到
    packaged: app.isPackaged,
    // 供渲染层在 auto 模式下解析首帧语言(含 POSIX LC_*/LANG 提示,如 C locale → en)
    locale: systemLocaleTag(),
    resolvedLocale: resolveAppLocale(ctx.settings.get().language)
  }))

  // 退出守卫确认后真正退出应用:macOS 上 window.close() 只关窗,进程仍留在 Dock
  ipcMain.handle('app:quit', () => {
    app.quit()
  })

  ipcMain.handle('app:openExternal', async (_event, payload: { url: string }) => {
    const { shell } = await import('electron')
    if (typeof payload?.url === 'string' && /^https?:\/\//i.test(payload.url)) await shell.openExternal(payload.url)
  })

  // 沙箱 preload 不暴露 clipboard 模块,由主进程代写;只收字符串防止脏 IPC 参数
  ipcMain.on('clipboard:writeText', (_event, text: unknown) => {
    if (typeof text === 'string') clipboard.writeText(text)
  })

  ipcMain.handle('settings:get', () => ctx.settings.get())
  ipcMain.handle('settings:update', (_event, payload: { patch: Partial<Settings> }) => ctx.settings.update(payload.patch))

  const updaterHandle = registerUpdaterIpc(
    ctx.getWindow,
    () => resolveAppLocale(ctx.settings.get().language),
    ctx.ensureWindow
  )
  return { updaterHandle }
}
