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
const spawn = vi.fn(() => ({ on: () => undefined, unref: () => undefined }))

vi.mock('node:child_process', () => ({
  execFileSync: (...args: any[]) => (execFileSync as (...a: any[]) => unknown)(...args),
  spawn: (...args: any[]) => (spawn as (...a: any[]) => unknown)(...args)
}))

// 让 systemd-run 探测在所有宿主 OS 上都为 true(execFileSync 已 mock,不会真执行)
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    existsSync: (p: string) => (p === '/usr/bin/systemd-run' ? true : actual.existsSync(p))
  }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => '/opt/EasyOps/easyops',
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

  it('deb/rpm 安装(无 APPIMAGE 环境变量):用当前二进制路径拉起,不再装完即退出', () => {
    delete process.env.APPIMAGE
    installMock.mockImplementationOnce(() => true)

    createWinLinuxUpdater(() => undefined).install()

    expect(execFileSync).toHaveBeenCalledTimes(1)
    const [, args] = execFileSync.mock.calls[0] as unknown as [string, string[]]
    expect(args[args.length - 1]).toBe('/opt/EasyOps/easyops')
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
