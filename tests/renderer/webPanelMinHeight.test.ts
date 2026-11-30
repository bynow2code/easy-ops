import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_PANEL_MIN_CONTENT_HEIGHT, DEFAULT_WEB_PANEL_RATIO } from '../../src/shared/webPanel'
import {
  WEB_PANEL_MIN_HEIGHT,
  webPanelRatioFromPixels
} from '../../src/renderer/src/components/WebPanel'

/**
 * 面板拖到最低时 AI 页面不能上下滚动:
 * 通用 25% 下限在矮窗口里只有一百多像素,扣掉头部后网页区几乎没了。
 * 修法是给内容区设像素下限,拖动换算先按像素夹。
 */
describe('webPanelRatioFromPixels:拖动下限按像素夹', () => {
  it('拖到很低时仍保证内容区够高', () => {
    // 父容器 600px,用户拖到只剩 100px —— 应被抬到像素下限
    const ratio = webPanelRatioFromPixels(100, 600)
    expect((ratio / 100) * 600).toBeGreaterThanOrEqual(WEB_PANEL_MIN_HEIGHT - 0.001)
  })

  it('窗口很矮时 25% 不够,像素下限仍生效', () => {
    // 640px 最小窗口:右列约 560px,25% 只有 140px,远低于 280px 下限
    const ratio = webPanelRatioFromPixels(560 * 0.25, 560)
    expect((ratio / 100) * 560).toBeGreaterThanOrEqual(WEB_PANEL_MIN_HEIGHT - 0.001)
  })

  it('正常高度拖动不被下限干扰', () => {
    const ratio = webPanelRatioFromPixels(450, 900)
    expect(ratio).toBeCloseTo(50, 5)
  })

  it('下限高于通用比例上限时,以像素下限为准(极矮容器)', () => {
    // 容器只有 300px,280px 下限 = 93%,超过通用 75% —— 优先保住内容区
    const ratio = webPanelRatioFromPixels(50, 300)
    expect((ratio / 100) * 300).toBeGreaterThanOrEqual(WEB_PANEL_MIN_HEIGHT - 0.001)
  })

  it('非法输入回落默认值', () => {
    expect(webPanelRatioFromPixels(Number.NaN, 600)).toBe(DEFAULT_WEB_PANEL_RATIO)
    expect(webPanelRatioFromPixels(300, 0)).toBe(DEFAULT_WEB_PANEL_RATIO)
  })
})

describe('面板几何:内容区与面板的高度下限一致', () => {
  it('面板下限 = 内容区下限 + 头部 38 + 上下边框 2', () => {
    expect(WEB_PANEL_MIN_HEIGHT).toBe(WEB_PANEL_MIN_CONTENT_HEIGHT + 38 + 2)
  })

  it('webview 用 inset 贴合容器,不用百分比高度', () => {
    // 父容器高度来自 flex + minHeight(非显式 height),height:100% 会退化成 auto,
    // webview 内部页面按更大的视口排版 → 内容被裁、没有滚动条、滚不动
    const src = readFileSync(
      resolve(__dirname, '../../src/renderer/src/components/WebPanel.tsx'),
      'utf8'
    )
    expect(src).toMatch(/position:\s*'absolute',\s*inset:\s*0/)
    // 不能再用 width/height 100% 那套
    expect(src).not.toContain("width: '100%', height: '100%', display: 'inline-flex'")
  })
})
