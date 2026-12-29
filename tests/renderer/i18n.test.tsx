import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { installJsdomShims } from './jsdomShims'
import App from '../../src/renderer/src/App'
import { SettingsModal } from '../../src/renderer/src/components/SettingsModal'
import { ThemeProvider } from '../../src/renderer/src/theme/provider'
import {
  LOCALE_CACHE_KEY,
  applyLanguage,
  hydrateLocaleFromCache,
  syncLanguageFromSettings,
  tNow,
  useI18nStore
} from '../../src/renderer/src/i18n'
import { DEFAULT_SETTINGS } from '../../src/main/store/settings'
import { SETTINGS_CHANGED_EVENT } from '../../src/renderer/src/utils/appEvents'
import type { Settings } from '../../src/shared/types'

const HAN = /[一-鿿]/

function fullSettings(over: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    theme: 'light',
    webPanelSites: [{ id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' }],
    webPanelSiteId: 'deepseek',
    webPanelOpen: false,
    ...over
  }
}

function installMockApi(settings: Settings, localeTag: string) {
  let current: Settings = { ...settings }
  const api = {
    app: {
      info: vi.fn(async () => ({
        version: '0.10.3',
        repo: 'https://github.com/bynow2code/scriptman',
        platform: 'linux',
        packaged: true,
        locale: localeTag
      })),
      openExternal: vi.fn(async () => undefined),
      quit: vi.fn(async () => undefined)
    },
    settings: {
      get: vi.fn(async () => current),
      update: vi.fn(async (patch: Partial<Settings>) => {
        current = { ...current, ...patch }
        return current
      })
    },
    groups: { list: vi.fn(async () => []) },
    scripts: { list: vi.fn(async () => []) },
    shell: {
      detect: vi.fn(async () => [
        { id: 'bash', name: 'bash', path: '/bin/bash', args: ['-i'], source: 'detected' }
      ])
    },
    update: {
      onEvent: vi.fn(() => () => undefined),
      lastEvent: vi.fn(async () => null),
      check: vi.fn(async () => undefined),
      download: vi.fn(async () => undefined),
      install: vi.fn(async () => undefined),
      cancelInstall: vi.fn(async () => undefined)
    },
    pty: {
      onData: vi.fn(() => () => undefined),
      onExit: vi.fn(() => () => undefined)
    }
  }
  ;(window as unknown as { api: typeof api }).api = api
  return api
}

beforeEach(() => {
  installJsdomShims()
  window.localStorage.clear()
  document.documentElement.lang = 'en'
  useI18nStore.setState({ language: 'auto', systemLocale: undefined, locale: 'en' })
})

afterEach(() => {
  cleanup()
  useI18nStore.setState({ language: 'auto', systemLocale: undefined, locale: 'en' })
  window.localStorage.clear()
})

describe('渲染层语言状态与同步', () => {
  it('applyLanguage 立即切换 tNow 与缓存,带插值,且默认英文', () => {
    expect(tNow('common.settings')).toBe('Settings')
    expect(document.documentElement.lang).toBe('en')
    applyLanguage('zh', 'en-US')
    expect(tNow('common.settings')).toBe('设置')
    expect(document.documentElement.lang).toBe('zh-CN')
    applyLanguage('en', 'zh-CN')
    expect(tNow('common.settings')).toBe('Settings')
    expect(tNow('script.deleteConfirm', { name: 'deploy' })).toBe('Delete "deploy"? This action cannot be undone.')
    expect(window.localStorage.getItem(LOCALE_CACHE_KEY)).toBe('en')

    applyLanguage('auto', 'C')
    expect(useI18nStore.getState().locale).toBe('en')
    applyLanguage('auto', 'zh_CN.UTF-8')
    expect(useI18nStore.getState().locale).toBe('zh')
  })

  it('syncLanguageFromSettings 按 settings.language 与 info.locale 解析;部分 mock 不翻语言', async () => {
    installMockApi(fullSettings({ language: 'auto' }), 'C.UTF-8')
    await syncLanguageFromSettings()
    expect(useI18nStore.getState().locale).toBe('en')

    installMockApi(fullSettings({ language: 'auto' }), 'zh_CN.UTF-8')
    await syncLanguageFromSettings()
    expect(useI18nStore.getState().locale).toBe('zh')

    // 强制 en 覆盖中文系统
    installMockApi(fullSettings({ language: 'en' }), 'zh-CN')
    await syncLanguageFromSettings()
    expect(useI18nStore.getState().locale).toBe('en')

    // 模拟旧测试桩:settings 无 language,app.info 无 locale → 保持当前 store 的语言设置
    const api = installMockApi(fullSettings({ language: 'zh' }), '')
    api.app.info.mockResolvedValueOnce({ version: '1', repo: '', platform: 'linux', packaged: false } as never)
    api.settings.get.mockResolvedValueOnce({ theme: 'light' } as never)
    useI18nStore.setState({ language: 'zh', systemLocale: undefined, locale: 'zh' })
    await syncLanguageFromSettings()
    expect(useI18nStore.getState().locale).toBe('zh')
  })
})

describe('AppImageHub C locale 首屏验证', () => {
  it('系统 locale 为 C.UTF-8 且 language=auto 时,首屏可见文本与 aria/placeholder/title 全部无中文', async () => {
    installMockApi(fullSettings({ language: 'auto' }), 'C.UTF-8')
    render(<App />)

    await screen.findByText('Settings')
    expect(screen.getByPlaceholderText('Search scripts')).toBeTruthy()
    expect(screen.getByText('Select a script to edit its content here')).toBeTruthy()
    expect(screen.getByText('No running terminals. Click Run on a script in the top-left panel.')).toBeTruthy()
    expect(screen.getByText(/No scripts yet\. Create a group/)).toBeTruthy()
    expect(screen.getByLabelText('New Group')).toBeTruthy()
    expect(screen.getByLabelText('Close window')).toBeTruthy()

    // 正文无汉字
    expect(HAN.test(document.body.textContent ?? '')).toBe(false)
    // 所有可访问性名称与提示属性也无汉字
    const attrs = ['aria-label', 'placeholder', 'title']
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const attr of attrs) {
        const v = el.getAttribute(attr)
        if (v) expect(HAN.test(v), `unexpected Han in ${attr}="${v}"`).toBe(false)
      }
    }
  })

  it('中文 locale(zh_CN.UTF-8)且 language=auto 时,首屏仍为中文界面', async () => {
    installMockApi(fullSettings({ language: 'auto' }), 'zh_CN.UTF-8')
    render(<App />)

    await screen.findByText('设置')
    expect(screen.getByPlaceholderText('搜索脚本')).toBeTruthy()
    expect(screen.getByText('选择脚本后,在这里直接编辑它的内容')).toBeTruthy()
  })
})

describe('设置面板语言切换', () => {
  it('点击 English 立即切换界面并写盘 { language: "en" },再切回中文同样即时生效', async () => {
    const api = installMockApi(fullSettings({ language: 'auto' }), 'C.UTF-8')
    // 模拟当前初始是中文(用户在中文系统里手动点 English)
    useI18nStore.setState({ language: 'zh', systemLocale: 'zh_CN.UTF-8', locale: 'zh' })

    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <SettingsModal open={true} onClose={() => undefined} />
      </ThemeProvider>
    )

    await screen.findByText('设置')
    expect(screen.getByText('界面语言')).toBeTruthy()
    expect(screen.getByText('导出当前配置')).toBeTruthy()

    fireEvent.click(screen.getByText('English'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalledWith({ language: 'en' }))
    await screen.findByText('Settings')
    expect(screen.getByText('Language')).toBeTruthy()
    expect(screen.getByText('Export configuration')).toBeTruthy()
    expect(screen.getByText('Import configuration')).toBeTruthy()
    expect((await api.settings.get()).language).toBe('en')

    fireEvent.click(screen.getByText('中文'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalledWith({ language: 'zh' }))
    await screen.findByText('设置')
    expect(screen.getByText('界面语言')).toBeTruthy()
  })

  it('导入配置广播 SETTINGS_CHANGED_EVENT 后 App 会按新设置重算语言', async () => {
    const api = installMockApi(fullSettings({ language: 'zh' }), 'en-US')
    render(<App />)
    await screen.findByText('设置')

    act(() => {
      // 导入把 language 改为 en
      const current = fullSettings({ language: 'en' })
      api.settings.get.mockResolvedValue(current)
    })
    act(() => {
      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
    })

    await screen.findByText('Settings')
    expect(screen.getByPlaceholderText('Search scripts')).toBeTruthy()
  })
})

describe("默认 auto(中文系统中文、非中文英文兜底)", () => {
  it('新配置默认 language=auto:中文系统首屏中文,非中文/C 系统首屏英文且零汉字', async () => {
    expect(DEFAULT_SETTINGS.language).toBe('auto')

    installMockApi(fullSettings(), 'zh_CN.UTF-8')
    render(<App />)
    await screen.findByText('设置')
    expect(screen.getByPlaceholderText('搜索脚本')).toBeTruthy()
    cleanup()

    installMockApi(fullSettings(), 'C.UTF-8')
    render(<App />)
    await screen.findByText('Settings')
    expect(screen.getByPlaceholderText('Search scripts')).toBeTruthy()
    expect(HAN.test(document.body.textContent ?? '')).toBe(false)
  })

  it('language=auto 时中文系统显示中文、英文/未知系统显示英文', async () => {
    const api = installMockApi(fullSettings({ language: 'auto' }), 'zh_CN.UTF-8')
    render(<App />)
    await screen.findByText('设置')
    cleanup()

    // 切到 en_US 系统
    api.app.info.mockResolvedValue({ version: '1', repo: '', platform: 'linux', packaged: true, locale: 'en_US.UTF-8' })
    render(<App />)
    await screen.findByText('Settings')
  })

  it('代码补全提示 detail 跟随当前语言,也支持显式传 locale', async () => {
    const { completionsFor, buildShellKeywords } = await import('../../src/renderer/src/editor/shellKeywords')
    expect(completionsFor('cd')[0].detail).toBe('Change directory')
    expect(completionsFor('cd', 'zh')[0].detail).toBe('切换目录')
    expect(buildShellKeywords('en').every((k) => k.detail && !HAN.test(String(k.detail)))).toBe(true)

    applyLanguage('zh', 'zh-CN')
    expect(completionsFor('cd')[0].detail).toBe('切换目录')
    applyLanguage('en', 'zh-CN')
    expect(completionsFor('cd')[0].detail).toBe('Change directory')
  })

  it('语言本地缓存换用 scriptman-locale 键时仍能读到旧的 easyops-locale 缓存值', () => {
    window.localStorage.clear()
    window.localStorage.setItem('easyops-locale', 'zh')
    useI18nStore.setState({ locale: 'en' })
    hydrateLocaleFromCache()
    expect(useI18nStore.getState().locale).toBe('zh')
  })
})
