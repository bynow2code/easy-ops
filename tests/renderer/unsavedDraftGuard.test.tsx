import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App as AntdApp } from 'antd'
import type { Script } from '../../src/shared/types'
import { installJsdomShims } from './jsdomShims'
import { UnsavedDraftGuard } from '../../src/renderer/src/components/UnsavedDraftGuard'
import { useAppStore } from '../../src/renderer/src/store/useAppStore'

function makeScript(id: string, content: string): Script {
  return {
    id,
    name: `脚本-${id}`,
    content,
    groupId: null,
    shellId: 'bash',
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

const s1 = makeScript('s1', 'echo s1')
const s2 = makeScript('s2', 'echo s2')

const appQuit = vi.fn(async () => {})
const cancelInstall = vi.fn(async () => {})
const scriptsUpdate = vi.fn(async () => s1)
let packaged = true

beforeEach(() => {
  installJsdomShims()
  appQuit.mockClear()
  cancelInstall.mockClear()
  scriptsUpdate.mockReset()
  scriptsUpdate.mockImplementation(async () => s1)
  packaged = true

  ;(window as unknown as { api: unknown }).api = {
    app: {
      info: vi.fn(async () => ({ version: '0.9.3', repo: '', platform: 'darwin', packaged })),
      quit: appQuit
    },
    update: { cancelInstall },
    scripts: { update: scriptsUpdate }
  }
})

afterEach(() => {
  cleanup()
})

const isModalClosed = (): boolean => {
  const wrap = document.querySelector('.ant-modal-wrap') as HTMLElement | null
  return wrap === null || wrap.style.display === 'none'
}

/** 派发一次可取消的 beforeunload,返回它是否被守卫拦截(preventDefault) */
const fireBeforeUnload = async (): Promise<boolean> => {
  await waitFor(() => expect(window.api.app.info).toHaveBeenCalled())
  const ev = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(ev)
  return ev.defaultPrevented
}

function renderGuard(drafts: Record<string, string>): void {
  useAppStore.setState({
    scripts: [s1, s2],
    groups: [],
    contentDrafts: drafts
  })
  render(
    <AntdApp>
      <UnsavedDraftGuard />
    </AntdApp>
  )
}

describe('UnsavedDraftGuard 退出守卫', () => {
  it('无草稿或 dev 模式下不拦截退出、不弹窗', async () => {
    renderGuard({})
    expect(await fireBeforeUnload()).toBe(false)

    packaged = false
    useAppStore.setState({ contentDrafts: { s1: 'echo changed' } })
    cleanup()
    renderGuard({ s1: 'echo changed' })
    expect(await fireBeforeUnload()).toBe(false)
  })

  it('按 Esc 与点「取消」都是取消退出:草稿保留、不退出、弹窗收起', async () => {
    renderGuard({ s1: 'echo changed' })
    expect(await fireBeforeUnload()).toBe(true)
    expect(await screen.findByText(/1 个脚本的改动还没保存/)).toBeTruthy()

    // jsdom 里 rc-dialog 判定 Esc 看 keyCode=27
    fireEvent.keyDown(screen.getByText(/1 个脚本的改动还没保存/), { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(isModalClosed()).toBe(true))
    expect(useAppStore.getState().contentDrafts).toEqual({ s1: 'echo changed' })
    expect(appQuit).not.toHaveBeenCalled()
    expect(cancelInstall).toHaveBeenCalledTimes(1)

    // 再次尝试退出后改点「取消」按钮(两字按钮 antd 自动插空格)
    expect(await fireBeforeUnload()).toBe(true)
    fireEvent.click(await screen.findByRole('button', { name: /取\s*消/ }))
    await waitFor(() => expect(isModalClosed()).toBe(true))
    expect(useAppStore.getState().contentDrafts).toEqual({ s1: 'echo changed' })
    expect(appQuit).not.toHaveBeenCalled()
    expect(cancelInstall).toHaveBeenCalledTimes(2)
  })

  it('「保存并退出」保存草稿、清草稿并调用 app:quit 真正退出(而非仅关窗),后续退出不再被拦', async () => {
    renderGuard({ s1: 'echo changed' })
    expect(await fireBeforeUnload()).toBe(true)

    fireEvent.click(await screen.findByRole('button', { name: '保存并退出' }))

    await waitFor(() => expect(appQuit).toHaveBeenCalledTimes(1))
    expect(scriptsUpdate).toHaveBeenCalledWith('s1', { content: 'echo changed' })
    expect(useAppStore.getState().contentDrafts).toEqual({})

    // 模拟 app.quit() 触发的下一次 beforeunload:放行标记已生效,不得二次拦截
    const ev = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  it('「放弃并退出」不保存,清草稿后调用 app:quit', async () => {
    renderGuard({ s1: 'echo changed' })
    expect(await fireBeforeUnload()).toBe(true)

    fireEvent.click(await screen.findByRole('button', { name: '放弃并退出' }))

    await waitFor(() => expect(appQuit).toHaveBeenCalledTimes(1))
    expect(scriptsUpdate).not.toHaveBeenCalled()
    expect(useAppStore.getState().contentDrafts).toEqual({})
  })

  it('保存失败时不退出、草稿与弹窗都保留,绝不带着未落盘内容退出', async () => {
    scriptsUpdate.mockRejectedValueOnce(new Error('磁盘已满'))
    renderGuard({ s1: 'echo changed' })
    expect(await fireBeforeUnload()).toBe(true)

    fireEvent.click(await screen.findByRole('button', { name: '保存并退出' }))

    await waitFor(() => expect(screen.getByText(/保存失败:磁盘已满/)).toBeTruthy())
    expect(appQuit).not.toHaveBeenCalled()
    expect(useAppStore.getState().contentDrafts).toEqual({ s1: 'echo changed' })
    expect(isModalClosed()).toBe(false)
  })
})
