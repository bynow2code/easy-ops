import { describe, expect, it, vi } from 'vitest'
import {
  buildFillScript,
  fillAfterLoad,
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
    getURL: () => 'https://chat.deepseek.com/',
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

describe('fillAfterLoad:等页面完全加载后只注入一次', () => {
  it('页面已经加载完时直接注入,不做多余等待', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const result = await fillAfterLoad(makeTarget({ executeJavaScript }), 'hello')

    expect(result.ok).toBe(true)
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('加载中时等 did-finish-load 再注入(不是 dom-ready)', async () => {
    let loading = true
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'execCommand' }))
    const target = makeTarget({ isLoading: () => loading, executeJavaScript })

    const pending = fillAfterLoad(target, 'hello', { loadTimeoutMs: 1000 })
    expect(executeJavaScript).not.toHaveBeenCalled()

    loading = false
    target.emit('did-finish-load')

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('一直加载不完就认输(load-timeout),不注入', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const result = await fillAfterLoad(makeTarget({ isLoading: () => true, executeJavaScript }), 'x', {
      loadTimeoutMs: 15
    })

    expect(result.reason).toBe('load-timeout')
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('加载完仍找不到输入框时只试一次,绝不重试', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: false, reason: 'not-found' }))

    const result = await fillAfterLoad(makeTarget({ executeJavaScript }), 'x')

    expect(result.reason).toBe('not-found')
    // 重试会在页面还在渲染时抢写、可能覆盖用户输入,所以这里必须是 1 次
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('新一轮请求会掐掉还在等待的旧请求', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const target = makeTarget({ isLoading: () => true, executeJavaScript })

    let aborted = false
    const pending = fillAfterLoad(target, 'x', {
      loadTimeoutMs: 500,
      shouldAbort: () => aborted
    })

    aborted = true
    target.emit('did-finish-load')

    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('刚挂载时不能把 isLoading()===false 当成已加载完', async () => {
    // 回归用例:真机上第一次点「问 AI」没反应,根因就是刚挂载的 webview
    // isLoading() 返回 false(还没开始加载),旧实现据此直接注入到空白页
    let url = ''
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const target = makeTarget({
      getURL: () => url,
      isLoading: () => false,
      executeJavaScript
    })

    const pending = fillAfterLoad(target, 'hello', { loadTimeoutMs: 1000 })
    expect(executeJavaScript).not.toHaveBeenCalled()

    url = 'https://chat.deepseek.com/'
    target.emit('did-finish-load')

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('isLoading/getURL 抛错(尚未 attach)时继续等,而不是放行去注入', async () => {
    let attached = false
    const executeJavaScript = vi.fn(async () => {
      if (!attached) throw new Error('WebView must be attached')
      return JSON.stringify({ ok: true, strategy: 'native-setter' })
    })
    const target = makeTarget({
      getURL: () => {
        if (!attached) throw new Error('not attached')
        return 'https://chat.deepseek.com/'
      },
      isLoading: () => {
        if (!attached) throw new Error('not attached')
        return false
      },
      executeJavaScript
    })

    const pending = fillAfterLoad(target, 'x', { loadTimeoutMs: 1000 })
    expect(executeJavaScript).not.toHaveBeenCalled()

    attached = true
    target.emit('did-finish-load')

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('等超时但页面其实已就绪(事件漏接)时,仍注入这一次', async () => {
    let loading = true
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const target = makeTarget({ isLoading: () => loading, executeJavaScript })

    const pending = fillAfterLoad(target, 'x', { loadTimeoutMs: 30 })
    setTimeout(() => {
      loading = false
    }, 10)

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('没有 executeJavaScript 时直接失败,不抛错', async () => {
    const result = await fillAfterLoad(makeTarget({ executeJavaScript: undefined }), 'x')
    expect(result.reason).toBe('no-target')
  })
})
