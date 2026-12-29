import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateEvent } from '../../src/main/updater'

// 主进程模块依赖 electron 与真实网络,这里用可控桩替代。mock 工厂不引用顶层 import 标识符(避免提升 TDZ)。
vi.mock('electron', () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  const appState = {
    quitCalls: 0,
    listeners: new Map<string, Array<(e: { defaultPrevented: boolean; preventDefault: () => void }) => void>>(),
    emitApp(name: string) {
      const ev = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        }
      }
      for (const fn of appState.listeners.get(name) ?? []) fn(ev)
      return ev
    }
  }
  const dialogCalls: Array<{ type?: string; message?: string }> = []
  return {
    __handlers: handlers,
    __appState: appState,
    __dialogCalls: dialogCalls,
    dialog: {
      showMessageBox: async (opts: { type?: string; message?: string }) => {
        dialogCalls.push(opts)
        return { response: 0 }
      }
    },
    app: {
      quit: () => {
        appState.quitCalls += 1
      },
      on: (name: string, fn: (ev: unknown) => void) => {
        appState.listeners.set(name, [...(appState.listeners.get(name) ?? []), fn])
      }
    },
    ipcMain: {
      handle: (channel: string, fn: (...args: any[]) => any) => {
        handlers.set(channel, fn)
      }
    }
  }
})

vi.mock('../../src/main/updater/mac', () => {
  const macState = { consumeCalls: 0, nextError: null as string | null }
  return {
    __macState: macState,
    consumeMacUpdateError: () => {
      macState.consumeCalls += 1
      return macState.nextError
    }
  }
})

vi.mock('../../src/main/updater', () => {
  const state = {
    installCalls: 0,
    emitRef: null as null | ((event: UpdateEvent) => void),
    installImpl: null as null | (() => Promise<boolean | void>)
  }
  return {
    __updaterState: state,
    createUpdater: (emit: (event: UpdateEvent) => void) => {
      state.emitRef = emit
      return {
        check: async () => undefined,
        download: async () => undefined,
        install: () => {
          state.installCalls += 1
          if (state.installImpl) return state.installImpl()
          return Promise.resolve(true)
        }
      }
    }
  }
})

import * as electronMock from 'electron'
import * as updaterMock from '../../src/main/updater'
import * as macMock from '../../src/main/updater/mac'
import { isReplayableUpdateEvent, registerUpdaterIpc } from '../../src/main/ipc/updater'

const mock = electronMock as unknown as {
  __dialogCalls: Array<{ type?: string; message?: string }>
  __handlers: Map<string, (...args: any[]) => any>
  __appState: {
    quitCalls: number
    listeners: Map<string, Array<(e: { defaultPrevented: boolean; preventDefault: () => void }) => void>>
    emitApp: (name: string) => { defaultPrevented: boolean }
  }
}
const updaterState = (updaterMock as unknown as {
  __updaterState: {
    installCalls: number
    emitRef: ((e: UpdateEvent) => void) | null
    installImpl: (() => Promise<boolean | void>) | null
  }
}).__updaterState
const macState = (macMock as unknown as { __macState: { consumeCalls: number; nextError: string | null } }).__macState

let lastEvent: () => UpdateEvent | null
let ensureWindowCalls = 0

function emit(event: UpdateEvent): void {
  updaterState.emitRef!(event)
}

beforeEach(() => {
  mock.__handlers.clear()
  mock.__dialogCalls.length = 0
  mock.__appState.quitCalls = 0
  mock.__appState.listeners.clear()
  updaterState.installCalls = 0
  updaterState.emitRef = null
  updaterState.installImpl = null
  macState.consumeCalls = 0
  macState.nextError = null
  ensureWindowCalls = 0
  registerUpdaterIpc(() => null, undefined, () => { ensureWindowCalls += 1 })
  lastEvent = mock.__handlers.get('update:lastEvent') as () => UpdateEvent | null
})

describe('isReplayableUpdateEvent', () => {
  it('一次检查的结论(available / downloaded / error / not-available)可回放', () => {
    expect(isReplayableUpdateEvent({ status: 'available', version: '0.9.0' })).toBe(true)
    expect(isReplayableUpdateEvent({ status: 'downloaded', version: '0.9.0' })).toBe(true)
    expect(isReplayableUpdateEvent({ status: 'error', message: '检查失败' })).toBe(true)
    expect(isReplayableUpdateEvent({ status: 'not-available' })).toBe(true)
  })

  it('瞬态进度(checking / downloading)不缓存', () => {
    expect(isReplayableUpdateEvent({ status: 'checking' })).toBe(false)
    expect(isReplayableUpdateEvent({ status: 'downloading', percent: 42 })).toBe(false)
  })
})

describe('update:lastEvent', () => {
  it('挂载前没有任何事件时返回 null', () => {
    expect(lastEvent()).toBeNull()
  })

  it('瞬态进度不被缓存,面板打开后不会回放早已结束的「检查中/下载中」', () => {
    emit({ status: 'checking' })
    emit({ status: 'downloading', percent: 100 })
    expect(lastEvent()).toBeNull()
  })

  it('只保留最近一次可回放事件,不会被更早的结论覆盖', () => {
    emit({ status: 'not-available' })
    expect(lastEvent()).toEqual({ status: 'not-available' })

    emit({ status: 'available', version: '0.9.0' })
    expect(lastEvent()).toEqual({ status: 'available', version: '0.9.0' })

    emit({ status: 'downloading', percent: 10 })
    expect(lastEvent()).toEqual({ status: 'available', version: '0.9.0' })

    emit({ status: 'downloaded', version: '0.9.0' })
    expect(lastEvent()).toEqual({ status: 'downloaded', version: '0.9.0' })
  })

  it('启动时先检查再打开设置面板,仍能取回可回放的结论', () => {
    emit({ status: 'checking' })
    emit({ status: 'error', message: '获取最新版本失败:HTTP 403' })
    expect(lastEvent()).toEqual({ status: 'error', message: '获取最新版本失败:HTTP 403' })
  })
})

describe('update:install 延后到窗口真正关闭后执行', () => {
  it('点「重启并安装」只触发退出申请,安装动作本身不在此时执行', async () => {
    await mock.__handlers.get('update:install')!(null)
    expect(mock.__appState.quitCalls).toBe(1)
    expect(updaterState.installCalls).toBe(0)
  })

  it('被草稿弹窗取消退出时:渲染层撤销待安装,之后退出不会偷偷装更新', async () => {
    await mock.__handlers.get('update:install')!(null)
    // beforeunload 被拦截,app.quit 被取消(不触发 will-quit);用户点「取消」
    await mock.__handlers.get('update:cancelInstall')!(null)

    // 之后用户改主意自己正常退出窗口
    const ev = mock.__appState.emitApp('will-quit')
    await Promise.resolve()
    expect(ev.defaultPrevented).toBe(false)
    expect(updaterState.installCalls).toBe(0)
  })

  it('will-quit 挂起退出直到 install 完成(尤其 mac 异步 spawn 替换脚本后)再 app.quit 放行,且只装一次', async () => {
    let finishInstall!: () => void
    updaterState.installImpl = () => new Promise<boolean>((resolve) => { finishInstall = () => resolve(true) })

    await mock.__handlers.get('update:install')!(null)
    expect(mock.__appState.quitCalls).toBe(1)

    const firstWillQuit = mock.__appState.emitApp('will-quit')
    // 异步 install 未完成前:退出必须被拦下,不能继续退出让 mac 替换脚本没机会 spawn
    await new Promise((r) => setTimeout(r, 20))
    expect(firstWillQuit.defaultPrevented).toBe(true)
    expect(updaterState.installCalls).toBe(1)
    expect(mock.__appState.quitCalls).toBe(1)

    finishInstall()
    await vi.waitFor(() => expect(mock.__appState.quitCalls).toBe(2))

    // install 完成后再次进入 will-quit:不再 preventDefault,应用正常退出且不会二次安装
    const secondWillQuit = mock.__appState.emitApp('will-quit')
    expect(secondWillQuit.defaultPrevented).toBe(false)
    expect(updaterState.installCalls).toBe(1)
  })

  it('install() 返回 false(如 mac 回退手动下载或未真正 spawn)时不再二次退出,复位状态并保活窗口', async () => {
    updaterState.installImpl = async () => false

    await mock.__handlers.get('update:install')!(null)
    expect(mock.__appState.quitCalls).toBe(1)

    const ev = mock.__appState.emitApp('will-quit')
    expect(ev.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(ensureWindowCalls).toBe(1))
    // quitCalls 仍是最初触发退出的 1 次:没有因为 install 返回而强制 app.quit 把应用关掉
    expect(mock.__appState.quitCalls).toBe(1)
    // 用户必须能当场看到「没装上」的原因:缓存错误事件 + 原生弹窗提示(不依赖设置面板是否打开)
    expect(lastEvent()?.status).toBe('error')
    await vi.waitFor(() => expect(mock.__dialogCalls.length).toBeGreaterThan(0))

    // 状态复位为 idle:之后用户再次点「重启并安装」仍能重新走安装流程
    updaterState.installImpl = async () => true
    await mock.__handlers.get('update:install')!(null)
    expect(mock.__appState.quitCalls).toBe(2)
  })

  it('install() 抛错时不强退应用:复位状态、发出 error 事件并保活窗口', async () => {
    updaterState.installImpl = async () => { throw new Error('替换脚本写入失败') }

    await mock.__handlers.get('update:install')!(null)
    const ev = mock.__appState.emitApp('will-quit')
    expect(ev.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(ensureWindowCalls).toBe(1))
    expect(mock.__appState.quitCalls).toBe(1)
    expect(lastEvent()).toEqual({ status: 'error', message: '替换脚本写入失败' })
    await vi.waitFor(() => expect(mock.__dialogCalls.length).toBeGreaterThan(0))
    expect(mock.__dialogCalls.at(-1)?.message).toContain('替换脚本写入失败')
  })

  // 显式打桩 process.platform 再分别测两个分支:不能断言真实宿主平台非 darwin(否则 mac 本机 npm test 必红)
  it('平台分流打桩验证:非 darwin 不读 mac 错误日志,darwin 消费并转成可回放 error 事件', () => {
    const original = process.platform
    try {
      mock.__appState.listeners.clear()
      mock.__handlers.clear()
      macState.consumeCalls = 0
      macState.nextError = '替换新版本失败'

      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      registerUpdaterIpc(() => null)
      expect(macState.consumeCalls).toBe(0)
      expect(mock.__handlers.get('update:lastEvent')!(null)).toBeNull()

      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      registerUpdaterIpc(() => null)
      expect(macState.consumeCalls).toBe(1)
      expect(mock.__handlers.get('update:lastEvent')!(null)).toEqual({
        status: 'error',
        message: '上次自动更新未完成:替换新版本失败,请重新检查更新,仍失败时请手动下载安装'
      })
    } finally {
      Object.defineProperty(process, 'platform', { value: original, configurable: true })
    }
  })
})
