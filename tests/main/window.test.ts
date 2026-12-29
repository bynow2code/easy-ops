import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeWebContents {
  listeners: Map<string, (...args: unknown[]) => void>
  on: (event: string, fn: (...args: unknown[]) => void) => void
  setWindowOpenHandler: (fn: (args: { url: string }) => unknown) => void
  getURL: () => string
}

vi.mock('electron', () => {
  const instances: { options: Record<string, unknown>; wc: FakeWebContents }[] = []

  class FakeBrowserWindow {
    options: Record<string, unknown>
    webContents: FakeWebContents

    constructor(options: Record<string, unknown>) {
      this.options = options
      this.webContents = {
        listeners: new Map(),
        on: (event, fn) => {
          this.webContents.listeners.set(event, fn)
        },
        setWindowOpenHandler: () => undefined,
        getURL: () => 'file:///app/index.html'
      }
      instances.push({ options: this.options, wc: this.webContents })
    }

    once(): void {}
    loadURL(): void {}
    loadFile(): void {}
  }

  return {
    BrowserWindow: FakeBrowserWindow,
    shell: { openExternal: vi.fn(async () => undefined) },
    __instances: instances
  }
})

import * as electronMock from 'electron'
import { createMainWindow } from '../../src/main/window'

const instances = (electronMock as unknown as { __instances: { options: Record<string, unknown>; wc: FakeWebContents }[] })
  .__instances

beforeEach(() => {
  instances.length = 0
})

function attachWebview(webPreferences: Record<string, unknown>, src: string) {
  const fn = instances[0].wc.listeners.get('will-attach-webview')!
  const event = {
    prevented: false,
    preventDefault() {
      this.prevented = true
    }
  }
  fn(event, webPreferences, { src })
  return { prevented: event.prevented, webPreferences }
}

describe('createMainWindow 的 webview 安全闸门', () => {
  it('剥掉 preload、强制关闭 Node、开启隔离与沙箱,放行正常 https 地址', () => {
    createMainWindow()
    const prefs: Record<string, unknown> = {
      preload: '/tmp/evil-preload.js',
      nodeIntegration: true,
      nodeIntegrationInSubFrames: true,
      contextIsolation: false,
      sandbox: false
    }

    const { prevented, webPreferences } = attachWebview(prefs, 'https://chat.deepseek.com/')

    expect(prevented).toBe(false)
    expect('preload' in webPreferences).toBe(false)
    expect(webPreferences.nodeIntegration).toBe(false)
    expect(webPreferences.nodeIntegrationInSubFrames).toBe(false)
    expect(webPreferences.contextIsolation).toBe(true)
    expect(webPreferences.sandbox).toBe(true)
  })

  it('拦截 file://、javascript:、data: 等非 http(s) 来源(忽略大小写放行 http/https)', () => {
    createMainWindow()
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,<script>1</script>', '']) {
      expect(attachWebview({}, bad).prevented, `src=${bad} 必须被拦截`).toBe(true)
    }
    expect(attachWebview({}, 'HTTPS://example.com').prevented).toBe(false)
    expect(attachWebview({}, 'http://192.168.1.10:8080').prevented).toBe(false)
  })

  it('窗口标题使用新品牌名 Scriptman', () => {
    createMainWindow()
    expect(instances[0].options.title).toBe('Scriptman')
  })

  it('主窗口本身保持 contextIsolation 开、nodeIntegration 关,且开启 sandbox', () => {
    createMainWindow()
    const webPreferences = instances[0].options.webPreferences as Record<string, unknown>
    expect(webPreferences.contextIsolation).toBe(true)
    expect(webPreferences.nodeIntegration).toBe(false)
    expect(webPreferences.sandbox).toBe(true)
  })

  it('拦截跳转到外部 URL 的导航,放行当前页面自身 URL 的重载(不拦死 location.reload / dev HMR)', () => {
    createMainWindow()
    const fn = instances[0].wc.listeners.get('will-navigate')!
    expect(fn).toBeDefined()

    let externalPrevented = false
    fn({ preventDefault: () => { externalPrevented = true } }, 'https://evil.example.com/')
    expect(externalPrevented).toBe(true)

    let reloadPrevented = false
    fn({ preventDefault: () => { reloadPrevented = true } }, 'file:///app/index.html')
    expect(reloadPrevented).toBe(false)
  })
})
