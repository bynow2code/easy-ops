import { resolve } from 'node:path'
import { BrowserWindow, shell } from 'electron'
import type { PtyManager } from './pty/manager'

export function createMainWindow(ptyManager?: PtyManager): BrowserWindow {
  const win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 1280,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    // 方案 B(macOS 统一工具栏):去掉原生标题栏,顶栏由渲染层自绘,
    // 窗口控件走 win:* IPC(macOS 上系统红绿灯仍自动叠在左上角,渲染层据此跳过自绘)
    titleBarStyle: 'hidden',
    title: 'Scriptman',
    webPreferences: {
      preload: resolve(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // preload 只用 contextBridge / ipcRenderer(剪贴板走主进程 IPC),可安全开启沙箱
      sandbox: true,
      // 网页面板用 <webview> 承载:它是独立 webContents(不受 X-Frame-Options / CSP
      // frame-ancestors 约束),比 iframe 能嵌的站点多得多。开启标签本身不授予任何能力,
      // 权限由下面 will-attach-webview 的闸门逐项收紧
      webviewTag: true
    }
  })

  /**
   * webview 的安全闸门。
   * 面板加载的是第三方页面,用户还能自定义 URL —— 绝不能让它碰到 Node:
   * 即使渲染层被注入 <webview preload="...">,这里也会把 preload 剥掉。
   * 只放行 http(s):file:// 能读本机任意文件,javascript:/data: 直接执行脚本。
   */
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.nodeIntegrationInSubFrames = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    if (!/^https?:\/\//i.test(params.src ?? '')) event.preventDefault()
  })

  win.once('ready-to-show', () => win.show())

  if (ptyManager) {
    // 渲染进程重载(dev Cmd+R / Page.reload,非原地导航)会丢失旧 UI,
    // 主进程会话随之变幽灵,这里统一清理;初始导航时无会话,disposeAll 天然无害
    win.webContents.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) void ptyManager.disposeAll()
    })
    // 渲染进程崩溃同样清理
    win.webContents.on('render-process-gone', () => {
      void ptyManager.disposeAll()
    })
  }

  // 拦截主窗口跳转到其他 URL 的顶层导航:loadFile/loadURL 不触发 will-navigate,
  // 放行当前页自身 URL 是为了不拦死 location.reload()(dev 下 Vite 全量 HMR 靠它重载);
  // 跳到任何外部地址都会阻止,远程页面拿不到带 window.api 的主窗口
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(resolve(__dirname, '../renderer/index.html'))
  }

  return win
}
