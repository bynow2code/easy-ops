import { describe, expect, it } from 'vitest'
import { buildFillScript, parseFillResult } from '../../src/renderer/src/utils/fillComposer'

describe('buildFillScript', () => {
  it('文本以 JSON 字面量嵌入,引号与换行不会把脚本拼坏', () => {
    const text = 'a"b\nc\\d'
    const script = buildFillScript(text)
    expect(script).toContain(JSON.stringify(text))
  })

  it('候选链覆盖 textarea、contenteditable 与 role=textbox', () => {
    const script = buildFillScript('x')
    expect(script).toContain('textarea')
    // contenteditable 可能是 "true" / "" / "plaintext-only",不能只匹配 ="true"
    expect(script).toContain('contenteditable]:not([contenteditable="false"])')
    expect(script).toContain('[role="textbox"]')
  })

  it('三条注入策略都在脚本里,且按可靠性排序', () => {
    const script = buildFillScript('x')
    const setter = script.indexOf('native-setter')
    const execCommand = script.indexOf('execCommand')
    const paste = script.indexOf('paste-event')

    expect(setter).toBeGreaterThan(-1)
    expect(execCommand).toBeGreaterThan(setter)
    expect(paste).toBeGreaterThan(execCommand)
  })

  it('是覆盖而不是追加:选中全部内容后再插入', () => {
    const script = buildFillScript('x')
    expect(script).toContain('selectNodeContents')
    expect(script).not.toContain('range.collapse')
  })

  it('跳过不可见或禁用的输入框(页面上常藏着 0 尺寸输入框)', () => {
    const script = buildFillScript('x')
    expect(script).toContain('getBoundingClientRect')
    expect(script).toContain('disabled === true')
    expect(script).toContain('readOnly === true')
  })

  it('整段是立即执行表达式,executeJavaScript 能直接拿到 return 值', () => {
    expect(buildFillScript('x').trim().startsWith('(() =>')).toBe(true)
  })
})

describe('parseFillResult', () => {
  it('解析 JSON 字符串', () => {
    const result = parseFillResult(JSON.stringify({ ok: true, strategy: 'execCommand', tag: 'div' }))
    expect(result.ok).toBe(true)
    expect(result.strategy).toBe('execCommand')
    expect(result.tag).toBe('div')
  })

  it('也接受对象(executeJavaScript 直接序列化回来时)', () => {
    const result = parseFillResult({ ok: true, strategy: 'native-setter', tag: 'textarea' })
    expect(result.ok).toBe(true)
    expect(result.strategy).toBe('native-setter')
  })

  it('坏 JSON 视为失败,不抛错', () => {
    expect(parseFillResult('not json').ok).toBe(false)
  })

  it('空返回值视为失败', () => {
    expect(parseFillResult(null).ok).toBe(false)
    expect(parseFillResult(undefined).ok).toBe(false)
  })

  it('ok 不是严格 true 一律当失败', () => {
    expect(parseFillResult({ ok: 'yes' }).ok).toBe(false)
    expect(parseFillResult({ ok: 1 }).ok).toBe(false)
  })

  it('保留失败原因,便于下次定位', () => {
    expect(parseFillResult(JSON.stringify({ ok: false, reason: 'not-found' })).reason).toBe('not-found')
  })
})
