import { describe, expect, it, vi } from 'vitest'
import {
  buildFillScript,
  fillWithRetry,
  parseFillResult,
  type FillTarget
} from '../../src/renderer/src/utils/fillComposer'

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

interface FakeTarget extends FillTarget {
  emit: (type: string) => void
}

function makeTarget(overrides: Partial<FillTarget> = {}): FakeTarget {
  const listeners = new Map<string, () => void>()
  return {
    isLoading: () => false,
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, listener)
    },
    removeEventListener: (type: string) => {
      listeners.delete(type)
    },
    executeJavaScript: async () => JSON.stringify({ ok: true, strategy: 'native-setter' }),
    emit: (type: string) => listeners.get(type)?.(),
    ...overrides
  }
}

describe('fillWithRetry:首次展开时页面还没加载完', () => {
  it('页面已经加载完时直接注入,不做多余等待', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const result = await fillWithRetry(makeTarget({ executeJavaScript }), 'hello')

    expect(result.ok).toBe(true)
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('加载中时等 dom-ready 再注入,而不是直接放弃', async () => {
    let loading = true
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'execCommand' }))
    const target = makeTarget({ isLoading: () => loading, executeJavaScript })

    const pending = fillWithRetry(target, 'hello', { loadTimeoutMs: 1000 })
    expect(executeJavaScript).not.toHaveBeenCalled()

    loading = false
    target.emit('dom-ready')

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('一直加载不完就认输(load-timeout),不无限等', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const result = await fillWithRetry(makeTarget({ isLoading: () => true, executeJavaScript }), 'x', {
      loadTimeoutMs: 15
    })

    expect(result.reason).toBe('load-timeout')
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('加载完但输入框还没渲染出来时,对 not-found 重试', async () => {
    const executeJavaScript = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify({ ok: false, reason: 'not-found' }))
      .mockResolvedValueOnce(JSON.stringify({ ok: true, strategy: 'native-setter' }))

    const result = await fillWithRetry(makeTarget({ executeJavaScript }), 'x', {
      attempts: 3,
      sleep: async () => undefined
    })

    expect(result.ok).toBe(true)
    expect(executeJavaScript).toHaveBeenCalledTimes(2)
  })

  it('一直找不到就按 attempts 次停手', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: false, reason: 'not-found' }))

    const result = await fillWithRetry(makeTarget({ executeJavaScript }), 'x', {
      attempts: 3,
      sleep: async () => undefined
    })

    expect(result.reason).toBe('not-found')
    expect(executeJavaScript).toHaveBeenCalledTimes(3)
  })

  it('非 not-found 的失败不重试(编辑器拒绝、返回值异常,再试也一样)', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: false, reason: 'bad-response' }))

    const result = await fillWithRetry(makeTarget({ executeJavaScript }), 'x', {
      attempts: 5,
      sleep: async () => undefined
    })

    expect(result.reason).toBe('bad-response')
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('新一轮请求会掐掉还在等待的旧请求', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const target = makeTarget({ isLoading: () => true, executeJavaScript })

    let aborted = false
    const pending = fillWithRetry(target, 'x', {
      loadTimeoutMs: 500,
      shouldAbort: () => aborted
    })

    aborted = true
    target.emit('dom-ready')

    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('没有 executeJavaScript 时直接失败,不抛错', async () => {
    const result = await fillWithRetry(makeTarget({ executeJavaScript: undefined }), 'x')
    expect(result.reason).toBe('no-target')
  })
})
