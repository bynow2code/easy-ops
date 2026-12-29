import { describe, expect, it, vi } from 'vitest'
import type { ShellInfo } from '../../src/shared/types'

vi.mock('electron', () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  return {
    __handlers: handlers,
    ipcMain: {
      handle: (channel: string, fn: (...args: any[]) => any) => {
        handlers.set(channel, fn)
      }
    }
  }
})

// persistence.ts 顶层的 electron-store 走 CJS require('electron'),会绕过 vi.mock('electron');本文件只用内存持久化
vi.mock('electron-store', () => ({ default: class {} }))

import * as electronMock from 'electron'
import { registerPtyIpc } from '../../src/main/ipc/pty'
import { createSettingsStore, DEFAULT_SETTINGS } from '../../src/main/store/settings'
import { createMemoryPersistence } from '../../src/main/store/persistence'
import type { PtyManager } from '../../src/main/pty/manager'

const handlers = (electronMock as unknown as { __handlers: Map<string, (...args: any[]) => any> }).__handlers

const bash: ShellInfo = { id: 'bash', name: 'bash', path: '/bin/bash', args: ['-i'], source: 'detected' }
const zsh: ShellInfo = { id: 'zsh', name: 'zsh', path: '/bin/zsh', args: ['-i'], source: 'detected' }

const startMock = vi.fn(async (input: { scriptName: string; content: string }) => ({
  runId: 'run-1',
  title: input.scriptName
}))

function setup(detect: ReturnType<typeof vi.fn>) {
  handlers.clear()
  startMock.mockClear()
  const manager = { start: startMock } as unknown as PtyManager
  const settings = createSettingsStore(createMemoryPersistence({ ...DEFAULT_SETTINGS }))
  settings.update({ language: 'zh' }) // 本文件断言中文 shell 错误提示
  registerPtyIpc(manager, settings, detect)
  return {
    settings,
    start: (shellId: string | null) =>
      handlers.get('pty:start')!(null, {
        scriptId: 's1',
        scriptName: 'demo',
        content: 'echo ok',
        shellId
      })
  }
}

describe('pty:start 的 shell 解析与探测缓存', () => {
  it('脚本指定自定义 shell 时直接解析,不触发系统 shell 探测', async () => {
    const detect = vi.fn(async () => [bash])
    const { settings, start } = setup(detect)
    settings.update({ customShells: [{ id: 'custom:/opt/mysh', name: 'mysh', path: '/opt/mysh' }] })

    await start('custom:/opt/mysh')

    expect(detect).not.toHaveBeenCalled()
    expect(startMock).toHaveBeenCalledWith(expect.objectContaining({ shell: { path: '/opt/mysh', args: ['-i'] } }))
  })

  it('30 秒缓存期内连续运行已缓存的系统 shell 只探测一次', async () => {
    const detect = vi.fn(async () => [bash, zsh])
    const { start } = setup(detect)

    await start('bash')
    await start('zsh')
    await start(null)

    expect(detect).toHaveBeenCalledTimes(1)
    expect(startMock).toHaveBeenCalledTimes(3)
  })

  it('缓存内找不到指定的新 shell 时强制重探一次再试,找到就正常启动', async () => {
    const detect = vi.fn().mockResolvedValueOnce([bash]).mockResolvedValueOnce([bash, zsh])
    const { start } = setup(detect)

    await start('bash') // 缓存 [bash]
    await start('zsh') // 缓存里没有 zsh → 清缓存重探 → 第二次 detect 返回 [bash, zsh] 成功

    expect(detect).toHaveBeenCalledTimes(2)
    expect(startMock).toHaveBeenLastCalledWith(expect.objectContaining({ shell: { path: '/bin/zsh', args: ['-i'] } }))
  })

  it('缓存重探后仍找不到不存在的 shell 时仍报错,不静默 fallback', async () => {
    const detect = vi.fn(async () => [bash])
    const { start } = setup(detect)

    await start('bash')
    await expect(start('no-such')).rejects.toThrow(/找不到脚本指定的 shell/)
    expect(detect).toHaveBeenCalledTimes(2) // 首次 + 强制刷新一次后仍无,不再重试第三次
  })

  it('脚本 shellId 为 null(跟随全局默认 shell)时,缓存里缺该默认 shell 也会清缓存重探一次', async () => {
    const detect = vi.fn().mockResolvedValueOnce([bash]).mockResolvedValueOnce([bash, zsh])
    const { settings, start } = setup(detect)
    settings.update({ shellId: 'zsh' })

    await start('bash') // 建立缓存 [bash]
    await start(null) // payload.shellId 为 null,但全局首选 zsh 不在缓存 → 必须重探而不是直接抛错

    expect(detect).toHaveBeenCalledTimes(2)
    expect(startMock).toHaveBeenLastCalledWith(expect.objectContaining({ shell: { path: '/bin/zsh', args: ['-i'] } }))
  })
})

describe('冷缓存不做无谓重探', () => {
  it('冷缓存下第一次真实探测就没找到 shell 时直接报错,detect 只调用一次', async () => {
    const detect = vi.fn(async () => [bash])
    const { start } = setup(detect)

    await expect(start('no-such')).rejects.toThrow(/找不到脚本指定的 shell/)
    expect(detect).toHaveBeenCalledTimes(1)
  })
})
