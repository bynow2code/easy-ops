import { describe, expect, it } from 'vitest'
import { terminalColumnStyle } from '../../src/renderer/src/App'

/**
 * 终端最大化时的层级归属:铺满视口的必须是"终端 + 网页面板"的共同容器,
 * 不能是终端自己 —— 否则 AI 面板要么被盖住,要么被迫做成脱离内容框的悬浮卡片。
 */
describe('terminalColumnStyle:最大化时右列整体全屏', () => {
  it('最大化时容器铺满视口但四周留边距,终端与 AI 条嵌在里面', () => {
    const style = terminalColumnStyle(true)
    expect(style.position).toBe('fixed')
    // 四周留 10px:最大化窗口不贴视口边,内容嵌在框里
    expect(style.inset).toBe(10)
    expect(style.zIndex).toBe(1000)
    // 终端与面板共享这一层的 padding,两块卡片的左右边界才能对齐
    expect(style.padding).toBe(10)
    // 终端卡片与 AI 条之间留一条 4px 窄缝:分隔但不占视觉空间
    expect(style.gap).toBe(4)
    expect(style.flexDirection).toBe('column')
    // 容器自己不画描边:里面的卡片各有边框,三层框很乱
    expect(style.border).toBeUndefined()
  })

  it('平时只是 flex 子项,不脱离文档流', () => {
    const style = terminalColumnStyle(false)
    expect(style.position).toBeUndefined()
    expect(style.flex).toBe(1)
    expect(style.zIndex).toBeUndefined()
  })
})
