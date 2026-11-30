import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from 'antd'
import { installJsdomShims } from './jsdomShims'
import { WebPanel } from '../../src/renderer/src/components/WebPanel'
import { defaultWebPanelSites } from '../../src/shared/webPanel'
import type { Settings } from '../../src/shared/types'

interface ApiMock {
  settings: { get: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
  app: { openExternal: ReturnType<typeof vi.fn> }
}

function makeSettings(over: Partial<Settings> = {}): Settings {
  return {
    theme: 'system',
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
    expect(webviewEl()?.getAttribute('partition')).toBe('persist:easyops-web-deepseek')
  })

  it('再次点击折叠,webview 被卸载', async () => {
    setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    fireEvent.click(screen.getByLabelText('收起网页面板'))

    await waitFor(() => expect(webviewEl()).toBeNull())
  })

  it('切换站点后加载新地址,并把选择落盘', async () => {
    const api = setupApi(makeSettings({ webPanelOpen: true }))
    renderPanel()

    await waitFor(() => expect(webviewEl()).not.toBeNull())
    fireEvent.click(screen.getByText('DeepSeek'))

    const doubao = await screen.findByRole('menuitem', { name: '豆包' })
    fireEvent.click(doubao)

    await waitFor(() => expect(webviewEl()?.getAttribute('src')).toBe('https://www.doubao.com/chat/'))
    expect(webviewEl()?.getAttribute('partition')).toBe('persist:easyops-web-doubao')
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
})
