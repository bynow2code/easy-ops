import { describe, expect, it } from 'vitest'
import { buildScrollUnlockScript } from '../../src/renderer/src/utils/webPanelScroll'

/**
 * 实测结论:DeepSeek 这类 SPA 把 html/body 锁成 overflow:hidden,面板矮时
 * 内容溢出却滚不动。修法是注入 overflow-y:auto —— 但必须带条件,
 * 否则会破坏站点本来正常的全屏布局(比如固定定位的侧栏)。
 */
describe('buildScrollUnlockScript:有条件的放开根滚动', () => {
  const script = buildScrollUnlockScript()

  it('只在根元素 overflow:hidden 且内容确实溢出时才放开', () => {
    // 两个前置判断都必须存在,缺一个就会误伤正常站点
    expect(script).toContain("overflowY === 'hidden'")
    expect(script).toContain('scrollHeight > el.clientHeight + 4')
    expect(script).toContain("if (!(locked(de) || locked(body))) return false")
    expect(script).toContain("if (!(overflows(de) || overflows(body))) return false")
  })

  it('只放开纵向,横向继续裁掉(避免冒出横向滚动条)', () => {
    expect(script).toContain('overflow-y:auto !important')
    expect(script).toContain('overflow-x:hidden !important')
  })

  it('幂等:已有注入样式就不再重复插入', () => {
    expect(script).toContain("document.getElementById(STYLE_ID)")
  })

  it('SPA 晚渲染用 MutationObserver 兜住,且会自行断开', () => {
    expect(script).toContain('MutationObserver')
    expect(script).toContain('observer.disconnect()')
    // 不能无限观察
    expect(script).toContain('setTimeout(stop, 15000)')
  })

  it('整段是立即执行表达式,executeJavaScript 能直接拿返回值', () => {
    expect(script.trim().startsWith('(() =>')).toBe(true)
    expect(script.trim().endsWith(')()')).toBe(true)
  })
})
