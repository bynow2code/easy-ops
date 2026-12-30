import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App as AntdApp } from 'antd'

import { UpdatePanel, toUpdateState } from '../../src/renderer/src/components/UpdatePanel'

type Listener = (event: unknown) => void
let listener: Listener | null = null

beforeEach(() => {
  listener = null
  ;(window as unknown as { api: unknown }).api = {
    update: {
      check: vi.fn(async () => undefined),
      download: vi.fn(async () => undefined),
      install: vi.fn(async () => undefined),
      lastEvent: vi.fn(async () => ({ status: 'downloaded', version: '0.10.12' })),
      onEvent: vi.fn((fn: Listener) => {
        listener = fn
        return () => undefined
      })
    }
  }
})

afterEach(() => {
  cleanup()
})

describe('更新面板「安装中」状态', () => {
  it('toUpdateState 把 installing 映射为安装中状态', () => {
    expect(toUpdateState({ status: 'installing' })).toEqual({ kind: 'installing' })
  })

  it('点「重启并安装」后显示安装中提示并禁用检查按钮,收到 error 后退出安装中状态并显示错误', async () => {
    render(
      <AntdApp>
        <UpdatePanel />
      </AntdApp>
    )

    const restartBtn = await screen.findByText('重启并安装 v0.10.12')
    fireEvent.click(restartBtn)

    expect(await screen.findByText(/正在安装更新,请稍候/)).toBeTruthy()
    expect(screen.getByText('检查更新').closest('button')?.disabled).toBe(true)

    listener?.({ status: 'error', message: 'pkexec exited with code 126' })
    await waitFor(() => expect(screen.queryByText(/正在安装更新,请稍候/)).toBeNull())
    expect(screen.getByText('pkexec exited with code 126')).toBeTruthy()
  })
})

describe('取消退出时离开「安装中」状态(Windows/mac/AppImage 草稿取消场景)', () => {
  it('收到 idle 事件恢复面板按钮可用,不再卡在转圈', async () => {
    render(
      <AntdApp>
        <UpdatePanel />
      </AntdApp>
    )
    fireEvent.click(await screen.findByText('重启并安装 v0.10.12'))
    expect(await screen.findByText('正在安装更新,请稍候…')).toBeTruthy()

    listener?.({ status: 'idle' })
    await waitFor(() => expect(screen.queryByText('正在安装更新,请稍候…')).toBeNull())
    expect(screen.getByText('检查更新').closest('button')?.disabled).toBe(false)
  })
})
