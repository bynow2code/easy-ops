import { app, BrowserWindow, dialog, shell } from 'electron'
import * as os from 'node:os'
import * as path from 'node:path'
import { resolveAppIcon } from './appIcon'
import { registerIpc } from './ipc'
import { registerPtyIpc } from './ipc/pty'
import { probePty } from './pty/probe'
import { createPtyManager } from './pty/manager'
import { shellEnv } from './pty/env'
import { spawnNodePty } from './pty/nodePtyAdapter'
import { cleanupStaleTempScripts, cleanupTempScript, writeTempScript } from './pty/runner'
import { createNodeShellProbe, detectShells } from './pty/shell'
import { createElectronStore } from './store/persistence'
import { migrateLegacyUserData } from './store/migrateUserData'
import { resolveAppLocale } from './systemLocale'
import { mt } from './i18n'
import { createScriptsStore, type ScriptsData } from './store/scripts'
import { createSettingsStore, DEFAULT_SETTINGS } from './store/settings'
import { createMainWindow } from './window'
import type { Settings } from '../shared/types'

const REPO_URL = 'https://github.com/bynow2code/scriptman'

let mainWindow: BrowserWindow | null = null
let ptyManagerRef: ReturnType<typeof createPtyManager> | null = null
let settingsStoreRef: ReturnType<typeof createSettingsStore> | null = null

// 品牌更名为 Scriptman:在单实例锁(SingletonLock 存于 userData)与 electron-store 初始化前,
// 静默把旧 easyops 数据目录(含设置/脚本/网页登录分区)迁移到 scriptman 目录
migrateLegacyUserData(app.getPath('appData'))
app.setPath('userData', path.join(app.getPath('appData'), 'scriptman'))

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  /**
   * 补上应用图标。判断依据集中在 resolveAppIcon(见 src/main/appIcon.ts):
   * 打包后的 Linux **也要设** —— AppImage 不会把 .desktop 装进系统,桌面环境拿不到
   * .desktop 的 Icon=,只能回落到窗口自己的 _NET_WM_ICON,不设就是 Electron 默认图标。
   */
  const applyAppIcon = (win: BrowserWindow): void => {
    const plan = resolveAppIcon({
      platform: process.platform,
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    if (!plan.apply) return
    if (process.platform === 'darwin') {
      // macOS 的 Dock 图标只能这样设;BrowserWindow.icon 在 macOS 无效
      if (app.dock) app.dock.setIcon(plan.path)
    } else {
      win.setIcon(plan.path)
    }
  }

  const spawnMainWindow = (): void => {
    const win = createMainWindow(ptyManagerRef ?? undefined)
    applyAppIcon(win)
    win.on('closed', () => {
      void ptyManagerRef?.disposeAll()
      mainWindow = null
    })
    mainWindow = win
  }

  app
    .whenReady()
    .then(async () => {
      // 生产环境按当前设置(含 auto 跟随系统 locale)决定主进程侧报错与原生弹窗语言;
      // 设置文件本身损坏时 settingsStore 尚未建好,回落系统 locale
      const mainLocale = (): ReturnType<typeof resolveAppLocale> =>
        resolveAppLocale(settingsStoreRef ? settingsStoreRef.get().language : undefined)
      const scriptsPersistence = createElectronStore<ScriptsData>(
        'scriptman-scripts',
        { scripts: [], groups: [] },
        'data',
        { getLocale: mainLocale }
      )
      const settingsPersistence = createElectronStore<Settings>('scriptman-settings', DEFAULT_SETTINGS, 'data', {
        getLocale: mainLocale
      })

      const settingsStore = createSettingsStore(settingsPersistence, { getLocale: mainLocale })
      settingsStoreRef = settingsStore
      const scriptsStore = createScriptsStore(scriptsPersistence, { getLocale: mainLocale })

      const { updaterHandle } = registerIpc({
        scripts: scriptsStore,
        settings: settingsStore,
        getWindow: () => mainWindow,
        repoUrl: REPO_URL,
        ensureWindow: () => {
          if (!mainWindow || mainWindow.isDestroyed()) spawnMainWindow()
        }
      })

      const tempDir = os.tmpdir()
      await cleanupStaleTempScripts(tempDir)

      const ptyManager = createPtyManager({
        spawn: spawnNodePty,
        tempDir,
        homeDir: app.getPath('home'),
        writeTempScript,
        cleanupTempScript,
        emit: (channel, payload) => {
          mainWindow?.webContents.send(channel, payload)
        },
        env: shellEnv(process.env as Record<string, string>),
        platform: process.platform,
        getLocale: mainLocale
      })
      ptyManagerRef = ptyManager

      registerPtyIpc(ptyManager, settingsStore, () => detectShells(createNodeShellProbe(), mainLocale()))

      spawnMainWindow()

      if (settingsStore.get().checkUpdateOnLaunch) {
        setTimeout(() => updaterHandle.checkOnLaunch(), 3000)
      }

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          spawnMainWindow()
        }
      })

      if (!app.isPackaged) {
        void probePty().then((probe) => {
          if (probe.ok) {
            console.log('[EasyOps] node-pty 可用,输出:', probe.output.trim())
          } else {
            console.error('[EasyOps] node-pty 不可用:', probe.error ?? `退出码 ${probe.exitCode}`)
          }
        })
      }
    })
    .catch((err: unknown) => {
      console.error('[EasyOps] 主进程启动失败:', err)
      // 启动失败必须报错并退出:否则进程会变成无窗口却持着单实例锁的僵尸,之后每次点图标都秒退
      dialog.showErrorBox(mt('app.startupFailed', resolveAppLocale(undefined)), err instanceof Error ? err.message : String(err))
      app.quit()
    })

  /**
   * 网页面板(webview)里的 target=_blank / window.open 一律交给系统浏览器。
   * 放任在应用内开新窗的话,用户会得到一堆没有地址栏、关不掉的窗口
   * —— 网页里的「隐私政策」「帮助中心」这类链接尤其容易触发。
   */
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })

  // 终端回收统一放 win.on('closed'):不能放 before-quit —— before-quit 早于渲染层 beforeunload,
  // 用户若在「未保存改动」确认框里取消退出,终端已被提前杀掉。

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
