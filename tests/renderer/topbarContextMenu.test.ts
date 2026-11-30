import { describe, expect, it, vi } from 'vitest'
import type { MouseEvent } from 'react'
import { blockTopbarContextMenu } from '../../src/renderer/src/App'

/**
 * 自绘顶栏是窗口拖拽区:Windows 右键这里会弹系统窗口菜单
 * (最小化/最大化/移动/关闭…),那不是应用的右键菜单,需要拦掉。
 */
describe('blockTopbarContextMenu:顶栏不弹系统窗口菜单', () => {
  it('阻止默认右键行为', () => {
    const preventDefault = vi.fn()
    blockTopbarContextMenu({ preventDefault } as unknown as MouseEvent)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })
})
