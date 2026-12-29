import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from 'antd'
import { installJsdomShims } from './jsdomShims'
import { WebPanel } from '../../src/renderer/src/components/WebPanel'
import { SETTINGS_CHANGED_EVENT, WEB_PANEL_OPEN_EVENT } from '../../src/renderer/src/utils/appEvents'
import { defaultWebPanelSites } from '../../src/shared/webPanel'
import { useTerminalStore } from '../../src/renderer/src/store/useTerminalStore'
import type { Settings } from '../../src/shared/types'

interface ApiMock {
  settings: { get: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
  app: { openExternal: ReturnType<typeof vi.fn> }
}

function makeSettings(over: Partial<Settings> = {}): Settings {
  return {
    theme: 'system',
    language: 'auto',
    shellId: null,
    customShells: [],
    checkUpdateOnLaunch: true,
    mainSplitRatio: 50,
    detailSplitRatio: 60,
    collapsedGroupIds: [],
    webPanelSites: defaultWebPanelSites(),
    webPanelSiteId: 'deepseek',
    webPanelOpen: false,
    webPanelRatio: 45,
    ...over
  }
}

function setupApi(settings: Settings): ApiMock {
  const api: ApiMock = {
    settings: {
      get: vi.fn(async () => settings),
      update: vi.fn(async (patch: Partial<Settings>) => ({ ...settings, ...patch }))
    },
    app: { openExternal: vi.fn(async () => undefined) }
  }
  ;(window as unknown as { api: ApiMock }).api = api
  return api
}

function renderPanel(): void {
  render(
    <App>
      <WebPanel />
    </App>
  )
}

function webviewEl(): Element | null {
  return document.querySelector('webview')
}

beforeEach(() => {
  cleanup()
  installJsdomShims()
  // 面板的定位取决于终端是否最大化,跨用例必须复位
  useTerminalStore.setState({ sessions: [], activeRunId: null, maximizedRunId: null })
  // 降级路径会打 console.warn(预期内),静音以免测试输出被刷屏
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('网页面板', () => {
  it('收起时只渲染头部,不创建 webview', async () => {
    setupApi(makeSettings())
    renderPanel()

    expect(await screen.findByText('DeepSeek')).toBeTruthy()
    expect(webviewEl()).toBeNull()
    expect(screen.getByLabelText('展开网页面板')).toBeTruthy()
  })

  it('展开后按当前站点加载,并使用该站点独立的持久化分区', async () => {
    setupApi(makeSettings())
    renderPanel()

    fireEvent.click(await screen.findByLabelText('展开网页面板'))

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    expect(webviewEl()?.getAttribute('src')).toBe('https://chat.deepseek.com/')
    expect(webviewEl()?.getAttribute('partition')).toBe('persist:scriptman-web-deepseek')
  })

  it('折叠只隐藏不卸载 —— 重新展开不会重新加载页面、丢上下文', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    fireEvent.click(screen.getByLabelText('收起网页面板'))

    // 规格反转(2026-11-30):折叠不再卸载 webview。jsdom 没有布局,
    // 只能断言到「元素还在、靠祖先容器的 display:none 隐藏」这一层
    const webview = webviewEl() as HTMLElement | null
    expect(webview).not.toBeNull()
    expect(webview?.parentElement?.style.display).toBe('none')
  })

  it('收到展开事件(复制上下文问 AI)时自动展开', async () => {
    setupApi(makeSettings())
    renderPanel()

    expect(await screen.findByText('DeepSeek')).toBeTruthy()
    // 从未展开过:不该在启动时白拉一个渲染进程
    expect(webviewEl()).toBeNull()

    act(() => {
      window.dispatchEvent(new CustomEvent(WEB_PANEL_OPEN_EVENT))
    })

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    expect(webviewEl()?.getAttribute('src')).toBe('https://chat.deepseek.com/')
  })

  it('切换站点后加载新地址,并把选择落盘', async () => {
    const api = setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    fireEvent.click(screen.getByText('DeepSeek'))

    const doubao = await screen.findByRole('menuitem', { name: 'Doubao' })
    fireEvent.click(doubao)

    await waitFor(() => expect(webviewEl()?.getAttribute('src')).toBe('https://www.doubao.com/chat/'))
    expect(webviewEl()?.getAttribute('partition')).toBe('persist:scriptman-web-doubao')
    expect(api.settings.update).toHaveBeenCalledWith({ webPanelSiteId: 'doubao' })
  })

  it('站点管理里添加地址后,站点列表写盘并出现在下拉中', async () => {
    const api = setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    fireEvent.click(screen.getByLabelText('网页面板更多操作'))

    fireEvent.click(await screen.findByRole('menuitem', { name: '管理站点…' }))

    const urlInput = await screen.findByPlaceholderText('https://chat.deepseek.com')
    fireEvent.change(urlInput, { target: { value: 'jenkins.internal:8080' } })
    fireEvent.click(screen.getByRole('button', { name: /添\s*加/ }))

    await waitFor(() => expect(api.settings.update).toHaveBeenCalled())
    const patch = api.settings.update.mock.calls.at(-1)?.[0] as { webPanelSites: { url: string }[] }
    expect(patch.webPanelSites.some((site) => site.url === 'https://jenkins.internal:8080/')).toBe(true)
  })

  it('没有任何站点时给出空态引导', async () => {
    setupApi(makeSettings({ webPanelSites: [], webPanelSiteId: '', webPanelOpen: true }))
    renderPanel()

    expect(await screen.findByText('还没有站点,添加一个网页就能在这里打开')).toBeTruthy()
    expect(screen.getByRole('button', { name: /添加站点/ })).toBeTruthy()
    expect(webviewEl()).toBeNull()
  })

  it('终端最大化时面板仍是普通布局,不脱离内容框去做悬浮层', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()
    await waitFor(() => expect(webviewEl()).not.toBeNull())

    // 全屏的是右列容器(见 terminalColumnStyle),面板本身始终是它底部的普通一块
    expect(screen.getByTestId('web-panel').style.position).toBe('')

    act(() => {
      useTerminalStore.setState({ maximizedRunId: 'r1' })
    })

    const panel = screen.getByTestId('web-panel')
    expect(panel.style.position).toBe('')
    expect(panel.style.bottom).toBe('')
    expect(panel.style.zIndex).toBe('')
    expect(panel.style.flex).toContain('0 0')
  })

  it('进入终端最大化时面板自动收起,退出后再展开仍保留页面', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()
    await waitFor(() => expect(webviewEl()).not.toBeNull())
    expect(screen.getByLabelText('收起网页面板')).toBeTruthy()

    act(() => {
      useTerminalStore.setState({ maximizedRunId: 'r1' })
    })

    // 最大化是专注看输出的场景:AI 条收起成一条头部,但 webview 不卸载
    expect(screen.getByLabelText('展开网页面板')).toBeTruthy()
    expect(webviewEl()).not.toBeNull()

    act(() => {
      useTerminalStore.setState({ maximizedRunId: null })
    })
    // 退出最大化不自动展开:是否展开交给用户
    expect(screen.getByLabelText('展开网页面板')).toBeTruthy()
  })

  it('已经在最大化时点问 AI 仍能展开面板', async () => {
    setupApi(makeSettings({ webPanelOpen: false }))
    renderPanel()
    await waitFor(() => expect(screen.getByLabelText('展开网页面板')).toBeTruthy())

    act(() => {
      useTerminalStore.setState({ maximizedRunId: 'r1' })
    })

    act(() => {
      window.dispatchEvent(new CustomEvent(WEB_PANEL_OPEN_EVENT, { detail: { text: 'hello' } }))
    })

    await waitFor(() => expect(screen.getByLabelText('收起网页面板')).toBeTruthy())
  })

  it('事件带文本时,把注入脚本送进页面上下文(不依赖窗口焦点)', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()
    await waitFor(() => expect(webviewEl()).not.toBeNull())

    // jsdom 造不出真的 webview:补上三个原生方法。getURL 必须给非空值,
    // 它是「页面已就绪」的判据之一(空串表示还没开始加载)
    const element = webviewEl() as unknown as {
      executeJavaScript: ReturnType<typeof vi.fn>
      isLoading: ReturnType<typeof vi.fn>
      getURL: ReturnType<typeof vi.fn>
    }
    element.isLoading = vi.fn(() => false)
    element.getURL = vi.fn(() => 'https://chat.deepseek.com/')
    element.executeJavaScript = vi.fn(async () =>
      JSON.stringify({ ok: true, strategy: 'native-setter', tag: 'textarea' })
    )

    act(() => {
      window.dispatchEvent(new CustomEvent(WEB_PANEL_OPEN_EVENT, { detail: { text: 'hello' } }))
    })

    await waitFor(() => expect(element.executeJavaScript).toHaveBeenCalledTimes(1))
    // 文本以 JSON 字面量嵌在脚本里,确保换行/引号不会被拼坏
    expect(element.executeJavaScript.mock.calls[0][0]).toContain('"hello"')
  })

  it('加载完仍找不到输入框时只注入一次,然后安静降级', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()
    await waitFor(() => expect(webviewEl()).not.toBeNull())

    const element = webviewEl() as unknown as {
      executeJavaScript: ReturnType<typeof vi.fn>
      isLoading: ReturnType<typeof vi.fn>
      getURL: ReturnType<typeof vi.fn>
    }
    element.isLoading = vi.fn(() => false)
    element.getURL = vi.fn(() => 'https://chat.deepseek.com/')
    element.executeJavaScript = vi.fn(async () => JSON.stringify({ ok: false, reason: 'not-found' }))

    act(() => {
      window.dispatchEvent(new CustomEvent(WEB_PANEL_OPEN_EVENT, { detail: { text: 'x' } }))
    })

    await waitFor(() => expect(element.executeJavaScript).toHaveBeenCalledTimes(1))
    // 关键:不重试。反复写会在页面渲染中抢写,也可能覆盖用户刚敲下的内容
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(element.executeJavaScript).toHaveBeenCalledTimes(1)
    expect(screen.getByText('DeepSeek')).toBeTruthy()
  })
})

describe('导入配置后的设置同步', () => {
  it('收到 SETTINGS_CHANGED_EVENT 后重拉站点与比例,后续交互不拿旧值覆盖导入结果', async () => {
    const api = setupApi(
      makeSettings({
        webPanelSites: [{ id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' }],
        webPanelSiteId: 'deepseek',
        webPanelOpen: true,
        webPanelRatio: 45
      })
    )
    renderPanel()
    await screen.findByText('DeepSeek')

    // 模拟「导入配置」改写了主进程设置:换成新站点 id 并把高度比例改为 60
    api.settings.get.mockResolvedValue(
      makeSettings({
        webPanelSites: [{ id: 'internal', name: '内网工具', url: 'https://ai.internal.example.com/' }],
        webPanelSiteId: 'internal',
        webPanelOpen: true,
        webPanelRatio: 60
      })
    )
    act(() => {
      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
    })

    await screen.findByText('内网工具')

    // 之后收起面板触发防抖落盘:带上的应是导入后的 ratio=60,且不会把旧站点数组写回去
    fireEvent.click(screen.getByLabelText('收起网页面板'))
    await waitFor(() =>
      expect(api.settings.update).toHaveBeenCalledWith({ webPanelOpen: false, webPanelRatio: 60 })
    )
    for (const call of api.settings.update.mock.calls) {
      expect(call[0]).not.toHaveProperty('webPanelSites')
    }
  })
})
