import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Linux 更新由我们同步换文件后用 systemd-run 起独立 unit 拉起,不让 electron-updater 自己 spawn(同 cgroup 会被清场)。
// 本轮修复(2026-12-25):改用公开的 install(false, false) 同步拿布尔结果;
// 同名覆盖不发 appimage-filename-updated 时用 process.env.APPIMAGE,deb/rpm 用 app.getPath('exe') 拉起。

const calls: string[] = []
const installMock = vi.fn()
const quitAndInstallMock = vi.fn(() => {
  calls.push('quitAndInstall')
})
const checkForUpdatesMock = vi.fn(async () => undefined)
const releaseSingleInstanceLock = vi.fn(() => {
  calls.push('releaseSingleInstanceLock')
})

type Handler = (...args: any[]) => void
const handlers = new Map<string, Handler[]>()
const emit = (name: string, ...args: unknown[]): void => {
  for (const fn of handlers.get(name) ?? []) fn(...args)
}

const execFileSync = vi.fn()
const spawnChildren: Array<{ handlers: Map<string, (...args: any[]) => void> }> = []
const spawn = vi.fn(() => {
  const handlers = new Map<string, (...args: any[]) => void>()
  const child = {
    on(event: string, fn: (...args: any[]) => void) {
      handlers.set(event, fn)
      return child
    },
    unref: () => undefined
  }
  spawnChildren.push({ handlers })
  return child
})

vi.mock('node:child_process', () => ({
  execFileSync: (...args: any[]) => (execFileSync as (...a: any[]) => unknown)(...args),
  spawn: (...args: any[]) => (spawn as (...a: any[]) => unknown)(...args)
}))

// 让 systemd-run 探测在所有宿主 OS 上都为 true(execFileSync 已 mock,不会真执行)
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    existsSync: (p: string) =>
      p === '/usr/bin/systemd-run' || p === '/tmp/test-update.deb' ? true : actual.existsSync(p)
  }
})

const appOnceListeners: Array<{ event: string; fn: () => void }> = []
const emitAppWillQuit = (): void => {
  const toRun = appOnceListeners.filter((l) => l.event === 'will-quit')
  for (let i = appOnceListeners.length - 1; i >= 0; i--) {
    if (appOnceListeners[i].event === 'will-quit') appOnceListeners.splice(i, 1)
  }
  for (const l of toRun) l.fn()
}

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => '/opt/EasyOps/easyops',
    once: (event: string, fn: () => void) => {
      appOnceListeners.push({ event, fn })
    },
    releaseSingleInstanceLock: (...args: any[]) =>
      (releaseSingleInstanceLock as (...a: any[]) => unknown)(...args)
  }
}))

vi.mock('electron-updater', () => {
  const autoUpdater = {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    autoRunAppAfterInstall: true,
    on: (name: string, fn: Handler) => {
      handlers.set(name, [...(handlers.get(name) ?? []), fn])
    },
    off: (name: string, fn: Handler) => {
      handlers.set(name, (handlers.get(name) ?? []).filter((h) => h !== fn))
    },
    checkForUpdates: () => checkForUpdatesMock(),
    downloadUpdate: async () => undefined,
    install: (...args: any[]) => installMock(...args),
    quitAndInstall: () => quitAndInstallMock()
  }
  return { default: { autoUpdater }, autoUpdater }
})

import { autoUpdater } from 'electron-updater'
import { createWinLinuxUpdater } from '../../src/main/updater/win-linux'

const updater = autoUpdater as unknown as { autoInstallOnAppQuit: boolean }
const ORIGINAL_PLATFORM = process.platform
const ORIGINAL_APPIMAGE = process.env.APPIMAGE
const ORIGINAL_DBUS = process.env.DBUS_SESSION_BUS_ADDRESS

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  process.env.APPIMAGE = '/home/arthur/Desktop/EasyOps-0.9.14-x86_64.AppImage'
  process.env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/run/user/1000/bus'

  calls.length = 0
  handlers.clear()
  quitAndInstallMock.mockClear()
  checkForUpdatesMock.mockClear()
  releaseSingleInstanceLock.mockClear()
  spawn.mockClear()
  execFileSync.mockClear()
  spawnChildren.length = 0
  appOnceListeners.length = 0
  ;(autoUpdater as unknown as { downloadedUpdateHelper: unknown }).downloadedUpdateHelper = null
  installMock.mockReset()
  installMock.mockImplementation(() => {
    calls.push('install')
    emit('appimage-filename-updated', '/home/arthur/Desktop/EasyOps-0.9.15-x86_64.AppImage')
    return true
  })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: ORIGINAL_PLATFORM, configurable: true })
  if (ORIGINAL_APPIMAGE === undefined) delete process.env.APPIMAGE
  else process.env.APPIMAGE = ORIGINAL_APPIMAGE
  if (ORIGINAL_DBUS === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS
  else process.env.DBUS_SESSION_BUS_ADDRESS = ORIGINAL_DBUS
  delete process.env.FLATPAK_ID
})

it('Flatpak 内禁用 electron-updater:check 提示 flatpak install --or-update,不请求更新清单', async () => {
  process.env.FLATPAK_ID = 'com.scriptman.app'
  const events: Array<{ status: string; message?: string }> = []
  await createWinLinuxUpdater((e) => events.push(e), () => 'zh').check()
  expect(checkForUpdatesMock).not.toHaveBeenCalled()
  expect(events).toHaveLength(1)
  expect(events[0].status).toBe('error')
  expect(events[0].message).toContain('flatpak install --or-update')
})

describe('Linux 更新安装与重启', () => {
  it('不在正常关窗时静默安装更新(autoInstallOnAppQuit=false)', () => {
    createWinLinuxUpdater(() => undefined)
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('只换文件不自己拉起:install(false, false),不调用会自拉起的 quitAndInstall,成功返回 true', () => {
    expect(createWinLinuxUpdater(() => undefined).install()).toBe(true)
    expect(installMock).toHaveBeenCalledWith(false, false)
    expect(quitAndInstallMock).not.toHaveBeenCalled()
  })

  it('Windows 分支调用 quitAndInstall 并返回 true(允许 will-quit 放行退出)', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    expect(createWinLinuxUpdater(() => undefined).install()).toBe(true)
    expect(quitAndInstallMock).toHaveBeenCalledTimes(1)
    expect(installMock).not.toHaveBeenCalled()
  })

  it('先释放单实例锁再换文件,换文件后同步调 systemd-run 拉起新版本路径', () => {
    createWinLinuxUpdater(() => undefined).install()
    // 安装成功后才放锁(紧挨拉起之前),安装期间保持持锁防第二个实例启动
    expect(calls).toEqual(['install', 'releaseSingleInstanceLock'])

    expect(execFileSync).toHaveBeenCalledTimes(1)
    expect(spawn).not.toHaveBeenCalled()
    const [command, args] = execFileSync.mock.calls[0] as unknown as [string, string[]]
    expect(command).toBe('systemd-run')
    expect(args).toContain('--user')
    expect(args).toContain('--collect')
    expect(args).toContain('--no-block')
    expect(args[args.length - 1]).toBe('/home/arthur/Desktop/EasyOps-0.9.15-x86_64.AppImage')
  })

  // 规格反转(2026-12-25):旧测试把「不发 appimage-filename-updated」当「安装失败」。
  // 实际 AppImageUpdater 同名原地覆盖(文件名不含 x.y.z,如 EasyOps.AppImage)时不发该事件却装成功并退出。
  it('同名原地覆盖不发改名事件时:用 process.env.APPIMAGE 原路径拉起,不装完不重开', () => {
    process.env.APPIMAGE = '/home/arthur/Desktop/EasyOps.AppImage'
    installMock.mockImplementationOnce(() => true) // 不发 appimage-filename-updated

    createWinLinuxUpdater(() => undefined).install()

    expect(execFileSync).toHaveBeenCalledTimes(1)
    const [, args] = execFileSync.mock.calls[0] as unknown as [string, string[]]
    expect(args[args.length - 1]).toBe('/home/arthur/Desktop/EasyOps.AppImage')
  })

  it('deb 安装走异步 pkexec:子进程退出前不拉起不退出,成功后再拉起新版本路径', async () => {
    delete process.env.APPIMAGE
    ;(autoUpdater as unknown as { downloadedUpdateHelper: unknown }).downloadedUpdateHelper = { file: '/tmp/test-update.deb' }
    const events: Array<{ status: string; message?: string }> = []

    const pending = createWinLinuxUpdater((e) => events.push(e)).install()
    expect(events).toContainEqual({ status: 'installing' })
    expect(installMock).not.toHaveBeenCalled() // 不能走 electron-updater 的 spawnSync install
    expect(execFileSync).not.toHaveBeenCalled()

    const [cmd, args] = spawn.mock.calls[0] as unknown as [string, string[]]
    expect(cmd).toBe('pkexec')
    expect(args[2]).toContain('dpkg -i "$1"')
    expect(args.at(-1)).toBe('/tmp/test-update.deb')

    spawnChildren[0].handlers.get('close')!(0)
    await expect(pending).resolves.toBe(true)
    // close(0) 只返回可退出,尚未触发 will-quit 前不放锁也不拉起(用户可能随后取消草稿退出)
    expect(execFileSync).not.toHaveBeenCalled()
    expect(releaseSingleInstanceLock).not.toHaveBeenCalled()

    emitAppWillQuit()
    expect(execFileSync).toHaveBeenCalledTimes(1)
    const [, relaunchArgs] = execFileSync.mock.calls[0] as unknown as [string, string[]]
    expect(relaunchArgs.at(-1)).toBe('/opt/EasyOps/easyops')
    expect(releaseSingleInstanceLock).toHaveBeenCalled()
  })

  it('deb 安装失败或取消密码框(非 0 退出码)时不拉起新版本,发出 error 并返回 false', async () => {
    delete process.env.APPIMAGE
    for (const code of [1, 126]) {
      spawn.mockClear()
      execFileSync.mockClear()
      spawnChildren.length = 0
      const events: Array<{ status: string; message?: string }> = []
      ;(autoUpdater as unknown as { downloadedUpdateHelper: unknown }).downloadedUpdateHelper = { file: '/tmp/test-update.deb' }
      const pending = createWinLinuxUpdater((e) => events.push(e)).install()
      spawnChildren[0].handlers.get('close')!(code)
      await expect(pending).resolves.toBe(false)
      expect(events.some((e) => e.status === 'error')).toBe(true)
      expect(execFileSync).not.toHaveBeenCalled()
      expect(releaseSingleInstanceLock).not.toHaveBeenCalled()
    }
  })

  it('pkexec 启动 error 事件后 resolve(false),重复 close 不重复发错误也不重复拉起', async () => {
    delete process.env.APPIMAGE
    ;(autoUpdater as unknown as { downloadedUpdateHelper: unknown }).downloadedUpdateHelper = { file: '/tmp/test-update.deb' }
    const events: Array<{ status: string; message?: string }> = []
    const pending = createWinLinuxUpdater((e) => events.push(e)).install()
    spawnChildren[0].handlers.get('error')!(new Error('pkexec not found'))
    spawnChildren[0].handlers.get('close')!(1)
    await expect(pending).resolves.toBe(false)
    expect(events.filter((e) => e.status === 'error')).toHaveLength(1)
    expect(execFileSync).not.toHaveBeenCalled()
  })

  it('已下载安装包文件不存在时直接返回 false 并发错误,不启动 pkexec', async () => {
    delete process.env.APPIMAGE
    ;(autoUpdater as unknown as { downloadedUpdateHelper: unknown }).downloadedUpdateHelper = { file: '/nonexistent/pkg.deb' }
    const events: Array<{ status: string; message?: string }> = []
    await expect(createWinLinuxUpdater((e) => events.push(e)).install()).resolves.toBe(false)
    expect(spawn).not.toHaveBeenCalled()
    expect(events[0].status).toBe('error')
  })

  it('安装失败(install 返回 false)时什么都不拉起,install() 返回 false 且发出 error 事件(不留下旧的 downloaded 误导用户)', () => {
    installMock.mockImplementationOnce(() => false)
    const events: Array<{ status: string; message?: string }> = []
    expect(createWinLinuxUpdater((e) => events.push(e)).install()).toBe(false)

    expect(events.some((e) => e.status === 'error')).toBe(true)
    expect(execFileSync).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(releaseSingleInstanceLock).not.toHaveBeenCalled()
  })

  it('systemd-run 失败时退回普通 detached 启动', () => {
    execFileSync.mockImplementationOnce(() => {
      throw new Error('Failed to connect to bus')
    })
    createWinLinuxUpdater(() => undefined).install()

    expect(spawn).toHaveBeenCalledTimes(1)
    const [command, , options] = spawn.mock.calls[0] as unknown as [string, string[], { detached: boolean }]
    expect(command).toBe('/home/arthur/Desktop/EasyOps-0.9.15-x86_64.AppImage')
    expect(options.detached).toBe(true)
  })
})
