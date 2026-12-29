import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  const listeners = new Map<string, (...args: any[]) => any>()
  return {
    __handlers: handlers,
    __listeners: listeners,
    app: {
      getVersion: () => '0.10.6',
      isPackaged: false,
      quit: vi.fn(),
      on: vi.fn()
    },
    ipcMain: {
      handle: (channel: string, fn: (...args: any[]) => any) => handlers.set(channel, fn),
      on: (channel: string, fn: (...args: any[]) => any) => listeners.set(channel, fn)
    },
    shell: { openExternal: vi.fn(async () => undefined) },
    clipboard: { writeText: vi.fn() }
  }
})

vi.mock('../../src/main/updater', () => ({
  createUpdater: () => ({ check: async () => undefined, download: async () => undefined, install: () => true })
}))

import * as electronMock from 'electron'
import { registerIpc } from '../../src/main/ipc'

const mock = electronMock as unknown as {
  __handlers: Map<string, (...args: any[]) => any>
  __listeners: Map<string, (...args: any[]) => any>
  shell: { openExternal: ReturnType<typeof vi.fn> }
  clipboard: { writeText: ReturnType<typeof vi.fn> }
}

beforeEach(() => {
  mock.__handlers.clear()
  mock.__listeners.clear()
  mock.shell.openExternal.mockClear()
  mock.clipboard.writeText.mockClear()
  registerIpc({
    scripts: {} as never,
    settings: { get: () => ({ language: 'zh' }) } as never,
    getWindow: () => null,
    repoUrl: 'https://github.com/bynow2code/scriptman'
  })
})

describe('app:openExternal 安全边界', () => {
  it('只放行 http(s),拒绝 file:/javascript:/data: 与非字符串输入', async () => {
    const open = mock.__handlers.get('app:openExternal')!
    await open(null, { url: 'https://example.com/a' })
    await open(null, { url: 'HTTP://example.com/b' })
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/plain,hi', 123, undefined]) {
      await open(null, { url: bad })
    }
    expect(mock.shell.openExternal).toHaveBeenCalledTimes(2)
    expect(mock.shell.openExternal).toHaveBeenCalledWith('https://example.com/a')
    expect(mock.shell.openExternal).toHaveBeenCalledWith('HTTP://example.com/b')
  })
})

describe('clipboard:writeText(沙箱 preload 走 IPC 写剪贴板)', () => {
  it('写入字符串文本,忽略非字符串输入', () => {
    const write = mock.__listeners.get('clipboard:writeText')
    expect(write).toBeDefined()
    write!(null, 'echo copied')
    expect(mock.clipboard.writeText).toHaveBeenCalledWith('echo copied')
    write!(null, { evil: true })
    expect(mock.clipboard.writeText).toHaveBeenCalledTimes(1)
  })
})
