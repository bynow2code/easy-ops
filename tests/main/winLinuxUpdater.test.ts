import { beforeEach, describe, expect, it, vi } from 'vitest'

// 根因(2026-10-30 实测定性):electron-updater 在**自己退出前** spawn 新 AppImage,
// 新进程继承同一个 systemd unit 的 cgroup;应用一退,unit inactive → KillMode=control-group
// 清场,把新实例一起 SIGKILL。setsid(detached)只换 session,换不了 cgroup。
// 所以 Linux 上必须:① 不让它 spawn(只换文件)② 由我们用 systemd-run 起独立 unit 拉起新版本。

const calls: string[] = []
const quitAndInstall = vi.fn(() => {
  calls.push('quitAndInstall')
  // 真实实现里这一步会同步发 appimage-filename-updated
  emit('appimage-filename-updated', '/home/arthur/Desktop/EasyOps-0.9.15-x86_64.AppImage')
})
const releaseSingleInstanceLock = vi.fn(() => {
  calls.push('releaseSingleInstanceLock')
})

type Handler = (...args: any[]) => void
const handlers = new Map<string, Handler[]>()
const emit = (name: string, ...args: unknown[]): void => {
  for (const fn of handlers.get(name) ?? []) fn(...args)
}

// 拉起新版本必须**同步**发出:spawn 出去的 systemd-run 也在我们自己的 cgroup 里,
// 可能没把请求交给 systemd 就被清场杀掉
const execFileSync = vi.fn()
const spawn = vi.fn(() => ({ on: () => undefined, unref: () => undefined }))

vi.mock('node:child_process', () => ({
  // vi.mock 的工厂会被提升到文件顶部执行,此刻外层 const 还处在 TDZ。
  // 直接写 { execFileSync, spawn } 会抛「Cannot access before initialization」,
  // 包一层箭头函数把读取推迟到真正被调用时(断言仍落在原来的 vi.fn 上)
  execFileSync: (...args: any[]) => (execFileSync as (...a: any[]) => unknown)(...args),
  spawn: (...args: any[]) => (spawn as (...a: any[]) => unknown)(...args)
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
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
    checkForUpdates: async () => undefined,
    downloadUpdate: async () => undefined,
    // 同上:工厂提升期 quitAndInstall 尚未初始化,必须延迟到调用时再读
    quitAndInstall: () => quitAndInstall()
  }
  return { default: { autoUpdater }, autoUpdater }
})

import { autoUpdater } from 'electron-updater'
import { createWinLinuxUpdater } from '../../src/main/updater/win-linux'

const updater = autoUpdater as unknown as { autoRunAppAfterInstall: boolean }

beforeEach(() => {
  calls.length = 0
  handlers.clear()
  quitAndInstall.mockClear()
  releaseSingleInstanceLock.mockClear()
  spawn.mockClear()
  execFileSync.mockClear()
})

describe('Linux 更新安装与重启', () => {
  it('不让 electron-updater 自己拉起(否则新实例与我们同 cgroup,退出时被一起收走)', () => {
    createWinLinuxUpdater(() => undefined).install()
    expect(updater.autoRunAppAfterInstall).toBe(false)
  })

  it('先释放单实例锁,再 quitAndInstall', () => {
    createWinLinuxUpdater(() => undefined).install()
    expect(calls).toEqual(['releaseSingleInstanceLock', 'quitAndInstall'])
  })

  it('装完后同步调 systemd-run 起独立 unit(不能 spawn——它也在同一 cgroup 里)', () => {
    createWinLinuxUpdater(() => undefined).install()

    // 本机有 systemd-run 且有会话总线 → 应该走脱离 cgroup 的那条路
    expect(execFileSync).toHaveBeenCalledTimes(1)
    expect(spawn).not.toHaveBeenCalled()

    const [command, args] = execFileSync.mock.calls[0] as unknown as [string, string[]]
    expect(command).toBe('systemd-run')
    expect(args.some((a) => a === '--user')).toBe(true)
    expect(args.some((a) => a === '--collect')).toBe(true)
    expect(args.some((a) => a === '--no-block')).toBe(true)
    expect(args.some((a) => a.startsWith('--unit=easyops-relaunch-'))).toBe(true)
    expect(args[args.length - 1]).toBe('/home/arthur/Desktop/EasyOps-0.9.15-x86_64.AppImage')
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

  it('没换成新文件(安装失败)时什么都不拉起 —— 否则会起第二个旧版本实例', () => {
    quitAndInstall.mockImplementationOnce(() => {
      calls.push('quitAndInstall')
      // 不发 appimage-filename-updated
    })
    createWinLinuxUpdater(() => undefined).install()
    expect(execFileSync).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })
})
