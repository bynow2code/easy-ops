import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from 'antd'
import { installJsdomShims } from './jsdomShims'

import { SettingsModal } from '../../src/renderer/src/components/SettingsModal'
import { useAppStore } from '../../src/renderer/src/store/useAppStore'
import { ThemeProvider } from '../../src/renderer/src/theme/provider'
import { SETTINGS_CHANGED_EVENT } from '../../src/renderer/src/utils/appEvents'

beforeEach(() => {
  installJsdomShims()
  useAppStore.setState({ scripts: [], groups: [], selectedScriptId: null, form: { type: 'none' }, contentDrafts: {}, contentFocusRequest: null })
  ;(window as unknown as { api: unknown }).api = {
    app: { info: vi.fn(async () => ({ version: '0.8.0', repo: 'https://github.com/bynow2code/scriptman', platform: 'darwin' })), openExternal: vi.fn(async () => undefined) },
    settings: { get: vi.fn(async () => ({ theme: 'light', shellId: null, customShells: [], checkUpdateOnLaunch: true, mainSplitRatio: 50, detailSplitRatio: 60 })), update: vi.fn(async () => ({ theme: 'light', shellId: null, customShells: [], checkUpdateOnLaunch: true, mainSplitRatio: 50, detailSplitRatio: 60 })) },
    shell: { detect: vi.fn(async () => []), browse: vi.fn(async () => null), validate: vi.fn(async () => ({ valid: true })) },
    config: { export: vi.fn(async () => ({ canceled: true })), import: vi.fn(async () => ({ canceled: true })) },
    update: { onEvent: vi.fn(() => () => undefined), lastEvent: vi.fn(async () => null), check: vi.fn(async () => undefined), download: vi.fn(async () => undefined), install: vi.fn() }
  }
})

afterEach(() => {
  cleanup()
})

describe('设置弹窗', () => {
  it('内容区限高且可纵向滚动,内容再多也不会超出窗口高度', () => {
    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <SettingsModal open onClose={() => undefined} />
      </ThemeProvider>
    )

    const body = document.querySelector('.ant-modal-body') as HTMLElement | null
    expect(body).not.toBeNull()
    expect(body!.style.maxHeight).not.toBe('')
    expect(body!.style.overflowY).toBe('auto')
  })

  it('自定义 shell:浏览选择后直接添加并校验,没有单独的添加按钮', async () => {
    const api = (
      window as unknown as {
        api: {
          shell: { browse: ReturnType<typeof vi.fn>; validate: ReturnType<typeof vi.fn> }
          settings: { update: ReturnType<typeof vi.fn> }
        }
      }
    ).api
    api.shell.browse.mockResolvedValue('/opt/homebrew/bin/zsh')
    api.shell.validate.mockResolvedValue({ valid: true })

    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <SettingsModal open onClose={() => undefined} />
      </ThemeProvider>
    )

    // 「添加」按钮已移除,浏览是唯一入口
    expect(screen.queryByRole('button', { name: '添加' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /浏览/ }))

    await waitFor(() => expect(api.shell.validate).toHaveBeenCalledWith('/opt/homebrew/bin/zsh'))
    await waitFor(() =>
      expect(api.settings.update).toHaveBeenCalledWith(
        expect.objectContaining({
          customShells: [expect.objectContaining({ path: '/opt/homebrew/bin/zsh' })]
        })
      )
    )
  })
})

describe('导入配置后的草稿清理', () => {
  function renderModal(): void {
    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <App>
          <SettingsModal open onClose={() => undefined} />
        </App>
      </ThemeProvider>
    )
  }

  function mockScriptApis(): void {
    const api = (window as unknown as { api: Record<string, Record<string, ReturnType<typeof vi.fn>>> }).api
    api.scripts = { list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), reorder: vi.fn() }
    api.groups = { list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), move: vi.fn(), reorder: vi.fn() }
  }

  it('导入成功后清空全部内容草稿:旧草稿留着会被误判为未保存改动,保存时覆盖导入内容', async () => {
    mockScriptApis()
    const api = (window as unknown as { api: { config: { import: ReturnType<typeof vi.fn> } } }).api
    api.config.import.mockResolvedValue({ canceled: false, stats: { imported: 2, groups: 1, warnings: [] } })
    useAppStore.setState({ contentDrafts: { s1: 'echo old-draft', s2: 'echo other-draft' } })

    renderModal()

    // antd Button(icon + 文本)的可访问名不稳定,直接按文本定位、依赖冒泡点按钮
    fireEvent.click(screen.getByText('导入配置'))
    fireEvent.click(await screen.findByText('覆盖导入'))

    await waitFor(() => expect(useAppStore.getState().contentDrafts).toEqual({}))
  })

  it('导入报错或用户取消文件对话框时:不清草稿、也不触发全局导入后同步事件与列表重拉', async () => {
    mockScriptApis()
    const api = (window as unknown as { api: Record<string, Record<string, ReturnType<typeof vi.fn>>> }).api
    const scriptsList = api.scripts.list
    const onSettingsChanged = vi.fn()
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    try {
      // 1. 导入抛错(如设置写盘失败)
      api.config.import.mockRejectedValueOnce(new Error('settings disk full'))
      renderModal()
      fireEvent.click(screen.getByText('导入配置'))
      fireEvent.click(await screen.findByText('覆盖导入'))
      await waitFor(() => expect(api.config.import).toHaveBeenCalledTimes(1))
      await actFlush()
      expect(onSettingsChanged).not.toHaveBeenCalled()
      expect(scriptsList).not.toHaveBeenCalled()

      // 2. 用户取消文件选择器(canceled: true)
      api.config.import.mockResolvedValueOnce({ canceled: true })
      cleanup()
      renderModal()
      fireEvent.click(screen.getByText('导入配置'))
      fireEvent.click(await screen.findByText('覆盖导入'))
      await waitFor(() => expect(api.config.import).toHaveBeenCalledTimes(2))
      await actFlush()
      expect(onSettingsChanged).not.toHaveBeenCalled()
      expect(scriptsList).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    }
  })

  it('用户取消导入(文件对话框 canceled)时草稿原样保留', async () => {
    const api = (window as unknown as { api: Record<string, Record<string, ReturnType<typeof vi.fn>>> }).api
    // 列表里保留 s1:模拟真实场景(取消导入数据未变),reload 的 prune 不会清掉幸存脚本的草稿
    api.scripts = {
      list: vi.fn(async () => [{ id: 's1', name: 'a', content: 'echo stored', groupId: null, shellId: null, order: 0, createdAt: '', updatedAt: '' }]),
      create: vi.fn(), update: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), reorder: vi.fn()
    }
    api.groups = { list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), move: vi.fn(), reorder: vi.fn() }
    api.config.import.mockResolvedValue({ canceled: true })
    useAppStore.setState({ contentDrafts: { s1: 'echo old-draft' } })

    renderModal()

    fireEvent.click(screen.getByText('导入配置'))
    fireEvent.click(await screen.findByText('覆盖导入'))

    await waitFor(() => expect(api.config.import).toHaveBeenCalled())
    // 草稿必须还在:取消导入没有覆盖任何数据,清草稿反而丢用户输入
    expect(useAppStore.getState().contentDrafts).toEqual({ s1: 'echo old-draft' })
  })
})

async function actFlush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 60))
}

describe('自定义 shell 增删防并发保护', () => {
  it('添加自定义 shell 在途(busy)时:删除按钮处于禁用态,handler 的 busy 守卫同时拦住非禁用入口(输入框回车)', async () => {
    const customA = { id: 'custom:/opt/a', name: 'a', path: '/opt/a', args: ['-i'], source: 'custom' }
    const customB = { id: 'custom:/opt/b', name: 'b', path: '/opt/b', args: ['-i'], source: 'custom' }
    const api = (window as unknown as {
      api: {
        shell: { detect: ReturnType<typeof vi.fn>; browse: ReturnType<typeof vi.fn>; validate: ReturnType<typeof vi.fn> }
        settings: { get: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
      }
    }).api
    api.shell.detect.mockResolvedValue([customA, customB])
    const settingsGet = api.settings.get
    settingsGet.mockResolvedValue({ theme: 'light', shellId: null, customShells: [{ id: customB.id, name: 'b', path: customB.path }], checkUpdateOnLaunch: true })
    api.shell.browse.mockResolvedValue('/opt/c')
    // 让添加卡在 validate 上(此时 busy=true)
    let releaseValidate!: () => void
    api.shell.validate.mockImplementation(() => new Promise((resolve) => { releaseValidate = () => resolve({ valid: true }) }))

    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <SettingsModal open onClose={() => undefined} />
      </ThemeProvider>
    )
    // 等 shell 列表渲染出 customA/customB 的删除按钮
    await screen.findByText('/opt/b')
    api.settings.update.mockClear()

    fireEvent.click(screen.getByRole('button', { name: /浏览/ }))
    await waitFor(() => expect(api.shell.validate).toHaveBeenCalled())

    // 找到 customB 那一行里的删除按钮(带 danger 类)并尝试点击
    const rowB = screen.getByText('/opt/b').closest('.ant-list-item') as HTMLElement
    const removeBtn = rowB.querySelector('.ant-btn-dangerous') as HTMLButtonElement
    expect(removeBtn.disabled).toBe(true)
    fireEvent.click(removeBtn)
    await actFlush()

    expect(api.settings.update).not.toHaveBeenCalled()
    releaseValidate()
  })

  it('busy 期间按输入框回车(未禁用的入口)调用添加 handler,也会被 handler 内的 busy 守卫直接拦住', async () => {
    const api = (window as unknown as {
      api: {
        shell: { browse: ReturnType<typeof vi.fn>; validate: ReturnType<typeof vi.fn> }
      }
    }).api
    api.shell.browse.mockResolvedValue('/opt/a')
    let releaseValidate!: () => void
    api.shell.validate.mockImplementation(() => new Promise((resolve) => { releaseValidate = () => resolve({ valid: true }) }))

    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <SettingsModal open onClose={() => undefined} />
      </ThemeProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /浏览/ }))
    await waitFor(() => expect(api.shell.validate).toHaveBeenCalledTimes(1))
    api.shell.validate.mockClear()

    const customInput = ([...document.querySelectorAll('input')] as HTMLInputElement[]).find((el) =>
      el.closest('.ant-space-compact')
    )!
    fireEvent.keyDown(customInput, { key: 'Enter' })
    await actFlush()

    expect(api.shell.validate).not.toHaveBeenCalled()
    releaseValidate()
  })
})

describe('导入后同步事件不等待慢速 shell 探测', () => {
  it('shell.detect 一直未完成时,导入成功后 SETTINGS_CHANGED_EVENT 也已经发出', async () => {
    const api = (window as unknown as {
      api: {
        config: { import: ReturnType<typeof vi.fn> }
        shell: { detect: ReturnType<typeof vi.fn> }
        scripts: Record<string, unknown>
        groups: Record<string, unknown>
      }
    }).api
    api.scripts = { list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), duplicate: vi.fn(), reorder: vi.fn() }
    api.groups = { list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), move: vi.fn(), reorder: vi.fn() }
    api.config.import.mockResolvedValue({ canceled: false, stats: { imported: 1, groups: 1, warnings: [] } })
    // 模拟慢速 shell 探测:一直不 resolve,本测试永不等待它
    api.shell.detect.mockReturnValue(new Promise(() => undefined))

    const listener = vi.fn()
    window.addEventListener(SETTINGS_CHANGED_EVENT, listener)
    try {
      render(
        <ThemeProvider mode="light" onModeChange={() => undefined}>
          <App>
            <SettingsModal open onClose={() => undefined} />
          </App>
        </ThemeProvider>
      )
      fireEvent.click(screen.getByText('导入配置'))
      fireEvent.click(await screen.findByText('覆盖导入'))

      // 事件必须在慢速 shell.detect 完成之前就发出
      await waitFor(() => expect(listener).toHaveBeenCalled(), { timeout: 1000 })
      expect(api.shell.detect).toHaveBeenCalled()
    } finally {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, listener)
    }
  })
})

describe('Shell 重新检测', () => {
  // 两个用例共同覆盖的判定:重新检测完成后,「结果无变化」必须有一条可见的提示,
  // 否则(实测检测只要 ~96ms、列表连 DOM diff 都不会动)按钮点起来就像坏的
  function renderModal(): void {
    render(
      <ThemeProvider mode="light" onModeChange={() => undefined}>
        <App>
          <SettingsModal open onClose={() => undefined} />
        </App>
      </ThemeProvider>
    )
  }

  const zshEntry = { id: 'zsh', name: 'zsh', path: '/bin/zsh', args: ['-i'], source: 'detected' }

  it('检测结果与当前列表一致时补一条「未发现新的 shell」', async () => {
    const api = (window as unknown as { api: { shell: { detect: ReturnType<typeof vi.fn> } } }).api
    api.shell.detect.mockResolvedValue([zshEntry])

    renderModal()

    // 初始加载用的就是同一份 detect 结果,等列表出现再点
    await screen.findByText('zsh')
    fireEvent.click(screen.getByRole('button', { name: /重新检测/ }))

    expect(await screen.findByText('未发现新的 shell')).toBeTruthy()
  })

  it('检测到新 shell 时列表直接更新,不弹「未发现新的 shell」', async () => {
    const api = (window as unknown as { api: { shell: { detect: ReturnType<typeof vi.fn> } } }).api
    api.shell.detect.mockResolvedValueOnce([])

    renderModal()

    // 初始加载(空列表)完成
    await waitFor(() => expect(api.shell.detect).toHaveBeenCalledTimes(1))

    api.shell.detect.mockResolvedValue([zshEntry])
    fireEvent.click(screen.getByRole('button', { name: /重新检测/ }))

    expect(await screen.findByText('zsh')).toBeTruthy()
    expect(screen.queryByText('未发现新的 shell')).toBeNull()
  })

  it('检测失败时给错误提示,而不是无声失败', async () => {
    const api = (window as unknown as { api: { shell: { detect: ReturnType<typeof vi.fn> } } }).api
    api.shell.detect.mockRejectedValue(new Error('探测超时'))

    renderModal()

    fireEvent.click(screen.getByRole('button', { name: /重新检测/ }))

    // toUserMessage 会剥掉 Error: 前缀,用户看到的应是干净的中文原因;
    // 初始 loadAll 的失败与点击后的失败各弹一条,文案相同,断言「出现过」即可
    const errors = await screen.findAllByText('探测超时')
    expect(errors.length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('未发现新的 shell')).toBeNull()
  })
})
