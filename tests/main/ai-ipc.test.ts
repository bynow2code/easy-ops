import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// 主进程 IPC 依赖 electron:把 handler 表与 webContents 注册表换成可控替身。
// 容器在工厂内部创建再导出 —— 直接引用测试文件顶层的 const 会撞 TDZ(工厂被提升到文件顶部)
vi.mock('electron', () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  const targets = new Map<number, unknown>()
  return {
    __handlers: handlers,
    __targets: targets,
    ipcMain: {
      handle: (channel: string, fn: (...args: any[]) => any) => {
        handlers.set(channel, fn)
      }
    },
    webContents: { fromId: (id: number) => targets.get(id) }
  }
})

import * as electronMock from 'electron'
import { registerAiIpc } from '../../src/main/ipc/ai'

const mock = electronMock as unknown as {
  __handlers: Map<string, (...args: any[]) => any>
  __targets: Map<number, unknown>
}

interface FakeDebugger {
  isAttached: ReturnType<typeof vi.fn>
  attach: ReturnType<typeof vi.fn>
  detach: ReturnType<typeof vi.fn>
  sendCommand: ReturnType<typeof vi.fn>
}

interface FakeTarget {
  getType: () => string
  isDestroyed: () => boolean
  debugger: FakeDebugger
}

function makeTarget(type = 'webview', destroyed = false): FakeTarget {
  return {
    getType: () => type,
    isDestroyed: () => destroyed,
    debugger: {
      isAttached: vi.fn(() => false),
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(async () => ({}))
    }
  }
}

function invoke(payload: unknown): Promise<{ ok: boolean; reason?: string }> {
  return mock.__handlers.get('ai:insertText')!(null, payload)
}

beforeEach(() => {
  mock.__handlers.clear()
  mock.__targets.clear()
  // 两条降级路径都会打 console.error,这里静音,免得预期内的日志把测试输出刷满
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  registerAiIpc()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ai:insertText', () => {
  it('payload 不合法时拒绝', async () => {
    expect(await invoke(null)).toEqual({ ok: false, reason: 'invalid-target' })
    expect(await invoke({ webContentsId: '1', text: 'x' })).toEqual({ ok: false, reason: 'invalid-target' })
    expect(await invoke({ webContentsId: 1 })).toEqual({ ok: false, reason: 'invalid-target' })
  })

  it('目标页不存在或已销毁时返回 not-found', async () => {
    expect(await invoke({ webContentsId: 7, text: 'x' })).toEqual({ ok: false, reason: 'not-found' })
    mock.__targets.set(8, makeTarget('webview', true))
    expect(await invoke({ webContentsId: 8, text: 'x' })).toEqual({ ok: false, reason: 'not-found' })
  })

  it('只接受 webview:同一个通道不能用来往主窗口注入内容', async () => {
    const target = makeTarget('window')
    mock.__targets.set(7, target)

    expect(await invoke({ webContentsId: 7, text: 'x' })).toEqual({ ok: false, reason: 'invalid-target' })
    expect(target.debugger.attach).not.toHaveBeenCalled()
  })

  it('正常路径:attach → Input.insertText → detach', async () => {
    const target = makeTarget()
    mock.__targets.set(7, target)

    expect(await invoke({ webContentsId: 7, text: 'hello' })).toEqual({ ok: true })
    expect(target.debugger.attach).toHaveBeenCalledWith('1.3')
    expect(target.debugger.sendCommand).toHaveBeenCalledWith('Input.insertText', { text: 'hello' })
    // 必须解挂,否则用户之后按 F12 会报「另一个调试器已附加」
    expect(target.debugger.detach).toHaveBeenCalledTimes(1)
  })

  it('别人已经挂着调试器时不动它', async () => {
    const target = makeTarget()
    target.debugger.isAttached.mockReturnValue(true)
    mock.__targets.set(7, target)

    expect(await invoke({ webContentsId: 7, text: 'x' })).toEqual({ ok: true })
    expect(target.debugger.attach).not.toHaveBeenCalled()
    expect(target.debugger.detach).not.toHaveBeenCalled()
  })

  it('附加失败(通常是与 DevTools 冲突)时返回 attach-failed,不尝试插入', async () => {
    const target = makeTarget()
    target.debugger.attach.mockImplementation(() => {
      throw new Error('Another debugger is already attached')
    })
    mock.__targets.set(7, target)

    expect(await invoke({ webContentsId: 7, text: 'x' })).toEqual({ ok: false, reason: 'attach-failed' })
    expect(target.debugger.sendCommand).not.toHaveBeenCalled()
  })

  it('插入失败时也要解挂,避免把调试器一直挂在页面', async () => {
    const target = makeTarget()
    target.debugger.sendCommand.mockRejectedValue(new Error('Target closed'))
    mock.__targets.set(7, target)

    expect(await invoke({ webContentsId: 7, text: 'x' })).toEqual({ ok: false, reason: 'insert-failed' })
    expect(target.debugger.detach).toHaveBeenCalledTimes(1)
  })
})
