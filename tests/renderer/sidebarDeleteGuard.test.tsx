import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Group, Script } from '../../src/shared/types'
import { installJsdomShims } from './jsdomShims'

import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { useAppStore } from '../../src/renderer/src/store/useAppStore'
import { ThemeProvider } from '../../src/renderer/src/theme/provider'

const createdAt = '2026-01-01T00:00:00.000Z'
const mkScript = (id: string, name: string, groupId: string | null): Script => ({
  id,
  name,
  content: `echo ${id}`,
  groupId,
  shellId: 'bash',
  order: 0,
  createdAt,
  updatedAt: createdAt
})
const mkGroup = (id: string, name: string, parentId: string | null): Group => ({
  id,
  name,
  parentId,
  order: 0,
  createdAt
})

// g1(父目录,含 s2) → g2(子目录,含 s1);顶层 s3
const g1 = mkGroup('g1', '父目录', null)
const g2 = mkGroup('g2', '子目录', 'g1')
const s1 = mkScript('s1', '子脚本', 'g2')
const s2 = mkScript('s2', '父脚本', 'g1')
const s3 = mkScript('s3', '顶层', null)
const allScripts = [s1, s2, s3]
const allGroups = [g1, g2]

let api: {
  scripts: Record<string, ReturnType<typeof vi.fn>>
  groups: Record<string, ReturnType<typeof vi.fn>>
}

beforeEach(() => {
  installJsdomShims()
  api = {
    scripts: {
      list: vi.fn(async () => allScripts),
      update: vi.fn(),
      create: vi.fn(),
      remove: vi.fn(async () => undefined),
      duplicate: vi.fn(async () => ({ ...s3, id: 'copy' })),
      reorder: vi.fn()
    },
    groups: {
      list: vi.fn(async () => allGroups),
      remove: vi.fn(async () => undefined),
      move: vi.fn(),
      reorder: vi.fn()
    }
  }
  ;(window as unknown as { api: unknown }).api = {
    scripts: api.scripts,
    groups: api.groups,
    settings: { get: vi.fn(async () => ({ collapsedGroupIds: [] })), update: vi.fn(async () => ({})) },
    app: { info: vi.fn(async () => ({ version: '0.10.6', repo: '', platform: 'linux', packaged: true })) }
  }
  useAppStore.setState({
    scripts: allScripts,
    groups: allGroups,
    selectedScriptId: null,
    openTabs: [],
    contentDrafts: {},
    search: ''
  })
})

afterEach(() => {
  cleanup()
})

const scriptRow = (name: string): HTMLElement =>
  screen.getByText(name).closest('.app-row') as HTMLElement

async function flushMount(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
}

async function clickMenuText(label: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    const nodes = [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-title-content')]
      .filter((el) => el.textContent === label)
    if (nodes.length > 0) {
      fireEvent.click(nodes[0])
      return
    }
  }
  throw new Error(`菜单项未找到: ${label}`)
}

describe('删除脚本/分组时对未保存草稿的显式告警', () => {
  it('删除有未保存草稿的单个脚本:确认框明确提示未保存修改将丢失', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('子脚本')
    await flushMount()

    useAppStore.getState().setContentDraft('s1', 'echo unsaved-change')
    fireEvent.contextMenu(scriptRow('子脚本'))
    await clickMenuText('删除')

    const body = await screen.findByText(/确定删除「子脚本」/)
    expect(body.textContent).toContain('未保存')
  })

  it('删除干净脚本时不加多余的草稿告警,文案保持原样', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('顶层')
    await flushMount()

    fireEvent.contextMenu(scriptRow('顶层'))
    await clickMenuText('删除')

    const body = await screen.findByText(/确定删除「顶层」/)
    expect(body.textContent).toBe('确定删除「顶层」吗?此操作不可撤销。')
  })

  it('批量删除中含脏草稿脚本:确认框提示其中有未保存修改', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('子脚本')
    await flushMount()

    useAppStore.getState().setContentDraft('s3', 'echo dirty-top')
    fireEvent.click(scriptRow('子脚本'))
    fireEvent.click(scriptRow('顶层'), { ctrlKey: true })
    fireEvent.contextMenu(scriptRow('顶层'))
    await clickMenuText('删除 2 个脚本')

    const body = await screen.findByText(/确定删除 2 个脚本/)
    expect(body.textContent).toContain('未保存')
  })

  it('删除分组时,脏草稿在子分组的脚本里也会计入未保存告警', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('父目录')
    await flushMount()

    // s1 在子目录 g2 下,s1 有草稿 —— 删除父分组 g1 会级联删掉 g2 与 s1
    useAppStore.getState().setContentDraft('s1', 'echo unsaved-in-subgroup')
    const head = screen.getByText('父目录').closest('.app-group-head') as HTMLElement
    fireEvent.contextMenu(head)
    await clickMenuText('删除分组')

    const body = await screen.findByText(/删除分组『父目录』/)
    expect(body.textContent).toContain('未保存')
  })
})

describe('复制脚本使用当前草稿内容', () => {
  it('有未保存草稿时,副本内容传草稿而不是旧落盘内容', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('顶层')
    await flushMount()

    useAppStore.getState().setContentDraft('s3', 'echo draft-top')
    fireEvent.contextMenu(scriptRow('顶层'))
    await clickMenuText('复制')

    await waitFor(() => expect(api.scripts.duplicate).toHaveBeenCalledWith('s3', 'echo draft-top'))
  })

  it('无草稿时仍按单参数调用 duplicate(后端回落已存内容)', async () => {
    render(<ThemeProvider mode="light" onModeChange={() => undefined}><Sidebar /></ThemeProvider>)
    await screen.findByText('顶层')
    await flushMount()

    fireEvent.contextMenu(scriptRow('顶层'))
    await clickMenuText('复制')

    await waitFor(() => expect(api.scripts.duplicate).toHaveBeenCalledWith('s3'))
  })
})
