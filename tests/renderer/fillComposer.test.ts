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

  it('脚本是异步 IIFE:内部要等输入框出现,executeJavaScript 会等到 Promise resolve', () => {
    const script = buildFillScript('x').trim()
    expect(script.startsWith('(async () =>')).toBe(true)
  })

  it('用 MutationObserver 等输入框出现,而不是在外层反复注入', () => {
    const script = buildFillScript('x')
    expect(script).toContain('MutationObserver')
    expect(script).toContain('waitForComposer')
    // 等待必须有上限,不能把 executeJavaScript 挂死
    expect(script).toContain('WAIT_MS')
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

describe('fillAfterLoad:页面可执行脚本后注入一次', () => {
  it('页面已可执行(getURL 非空)时直接注入,不做多余等待', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const result = await fillAfterLoad(makeTarget({ executeJavaScript }), 'hello')

    expect(result.ok).toBe(true)
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('刚挂载(getURL 还是空串)时先等 dom-ready,不能直接注入', async () => {
    // 回归用例:真机上第一次点「问 AI」没反应,根因就是刚挂载的 webview
    // isLoading() 返回 false(还没开始加载),旧实现据此直接注入到空白页
    let url = ''
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const target = makeTarget({ getURL: () => url, isLoading: () => false, executeJavaScript })

    const pending = fillAfterLoad(target, 'hello', { loadTimeoutMs: 1000 })
    expect(executeJavaScript).not.toHaveBeenCalled()

    url = 'https://chat.deepseek.com/'
    target.emit('dom-ready')

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('getURL 一直抛错(尚未 attach)时认输,不注入', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const result = await fillAfterLoad(
      makeTarget({
        getURL: () => {
          throw new Error('WebView must be attached')
        },
        executeJavaScript
      }),
      'x',
      { loadTimeoutMs: 15 }
    )

    expect(result.reason).toBe('load-timeout')
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('找不到输入框时只试一次,绝不重试', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: false, reason: 'not-found' }))

    const result = await fillAfterLoad(makeTarget({ executeJavaScript }), 'x')

    expect(result.reason).toBe('not-found')
    // 重试会在页面还在渲染时抢写、可能覆盖用户输入,所以这里必须是 1 次
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('等超时但页面其实已可执行(事件漏接)时,仍注入这一次', async () => {
    let url = ''
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true, strategy: 'native-setter' }))
    const target = makeTarget({ getURL: () => url, executeJavaScript })

    const pending = fillAfterLoad(target, 'x', { loadTimeoutMs: 30 })
    setTimeout(() => {
      url = 'https://chat.deepseek.com/'
    }, 10)

    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(executeJavaScript).toHaveBeenCalledTimes(1)
  })

  it('新一轮请求会掐掉还在等待的旧请求', async () => {
    const executeJavaScript = vi.fn(async () => JSON.stringify({ ok: true }))
    const target = makeTarget({ getURL: () => '', executeJavaScript })

    let aborted = false
    const pending = fillAfterLoad(target, 'x', {
      loadTimeoutMs: 500,
      shouldAbort: () => aborted
    })

    aborted = true
    target.emit('dom-ready')

    await expect(pending).resolves.toMatchObject({ reason: 'aborted' })
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('没有 executeJavaScript 时直接失败,不抛错', async () => {
    const result = await fillAfterLoad(makeTarget({ executeJavaScript: undefined }), 'x')
    expect(result.reason).toBe('no-target')
  })
})

describe('页面内并发注入互斥(在 jsdom 里真跑注入脚本)', () => {
  it('第二次注入会立刻取消第一次仍在 MutationObserver 里等待的旧脚本,旧文本绝不后写入覆盖新文本', async () => {
    document.body.innerHTML = ''
    const originalGetRect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ width: 300, height: 40, top: 0, left: 0, bottom: 40, right: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
    try {
      const runScript = (text: string): Promise<unknown> =>
        new Function(`return ${buildFillScript(text, 5000)}`)() as Promise<unknown>

      // 第一次:页面还没有输入框,P1 的 observer 挂起等待
      const p1 = runScript('first-text')
      // 给页面画出输入框,随后立刻发第二次注入(在 P1 的 MutationObserver 回调跑之前取消它)
      const area = document.createElement('textarea')
      document.body.appendChild(area)
      const p2 = runScript('second-text')

      const [r1, r2] = await Promise.all([p1, p2])
      expect(parseFillResult(r1).ok).toBe(false)
      expect(parseFillResult(r1).reason).toBe('aborted')
      expect(parseFillResult(r2).ok).toBe(true)
      expect(area.value).toBe('second-text')
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetRect
      document.body.innerHTML = ''
      delete (window as unknown as { __easyopsCancelFill?: unknown }).__easyopsCancelFill
    }
  })
})
