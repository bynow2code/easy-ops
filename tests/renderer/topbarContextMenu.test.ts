import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

/**
 * 拖拽区判定优先于 DOM 层级:最大化时顶栏已被右列盖住,但它的 drag 区仍在原位,
 * 会把「右键终端卡片头部」抢成「右键标题栏」→ 弹 Windows 系统菜单。
 */
describe('顶栏拖拽区:最大化时必须关掉', () => {
  // vitest 不处理 CSS,直接读源码断言(与 appTokens.test.ts 同一手法)
  const css = readFileSync(
    resolve(__dirname, '../../src/renderer/src/theme/theme.css'),
    'utf8'
  )

  it('有专门的 no-drag 规则,且只在 app-topbar-maximized 上生效', () => {
    expect(css).toMatch(/\.app-topbar\.app-topbar-maximized\s*\{[^}]*-webkit-app-region:\s*no-drag/)
    // 平时那条 drag 规则必须还在,否则窗口拖不动
    expect(css).toMatch(/\.app-topbar\s*\{[^}]*-webkit-app-region:\s*drag/)
  })

  it('App 在最大化时给顶栏挂上 class', () => {
    const app = readFileSync(resolve(__dirname, '../../src/renderer/src/App.tsx'), 'utf8')
    expect(app).toContain("maximized ? ' app-topbar-maximized' : ''")
  })
})
