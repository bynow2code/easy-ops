/**
 * 把文本填进网页面板的输入框 —— 全部在页面上下文里完成,不走 CDP、不需要窗口焦点。
 *
 * 为什么不用 `Input.insertText`:它要求目标 webContents 拿到焦点,而用户点的是
 * 终端卡片上的按钮,webview 在另一个区域,焦点很可能还在主窗口上;真机上表现为
 * 「页面没反应」。而且每次插入都要 attach/detach 调试器,和 DevTools 互斥。
 *
 * 页面内注入按输入框种类分三条路,成功率从高到低:
 * ① textarea / input —— 原生 setter 覆盖 value 再派发 input 事件,
 *    React 的受控组件会收到 onChange(直接赋 .value 则不会,这是最常见的坑);
 * ② contenteditable —— 全选后 execCommand('insertText'),会触发 beforeinput/input,
 *    富文本编辑器(ProseMirror 之类)都监听这两个事件;
 * ③ 仍然不行就派发一次合成 paste 事件,带 DataTransfer,给只认粘贴的编辑器兜底。
 *
 * 全程覆盖语义:每次都替换输入框原有内容,连点两次不会叠成两份。
 */

export interface FillResult {
  ok: boolean
  strategy?: 'native-setter' | 'execCommand' | 'paste-event'
  tag?: string
  reason?: string
}

/**
 * 找输入框并注入的脚本(在页面上下文执行)。
 *
 * 脚本内部会**等输入框出现**再写入:`did-finish-load` 只代表资源加载完,React 往往
 * 还要再过几十到几百毫秒才把输入框画出来,那一刻直接注入必然落空(真机表现就是
 * 「页面明明加载完了,但没填进去」)。用 MutationObserver 被动观察 DOM,不反复写、
 * 不抢写,元素一出现就注入一次。
 *
 * 候选链:标签 → 角色,最后按可见面积取最大的那个(聊天输入框通常是页面上最大的可编辑区)。
 */
export function buildFillScript(text: string, waitTimeoutMs = 10000): string {
  const literal = JSON.stringify(text)
  return `(async () => {
  const TEXT = ${literal};
  const WAIT_MS = ${waitTimeoutMs};
  // 页面内互斥:新一轮注入一开始就掐掉上一轮仍在 MutationObserver 里等输入框的旧脚本,
  // 否则外层 token 只能拦「尚未注入」的请求,已注入的旧脚本还会在新文本之后写入覆盖
  let cancelled = false;
  if (typeof window.__easyopsCancelFill === 'function') {
    try { window.__easyopsCancelFill(); } catch (_) {}
  }
  window.__easyopsCancelFill = null;
  const selectors = [
    'textarea',
    // contenteditable 有三种写法:"true"、""(空串也是可编辑)、"plaintext-only"。
    // 只匹配 ="true" 会漏掉后两种,所以用「有该属性且不为 false」
    '[contenteditable]:not([contenteditable="false"])',
    '[role="textbox"]',
    'input[type="text"]'
  ];
  const findComposer = () => {
    const found = [];
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (element.disabled === true || element.readOnly === true) continue;
        if (element.getAttribute('aria-disabled') === 'true') continue;
        const rect = element.getBoundingClientRect();
        // 页面上常藏着若干 0 尺寸的输入框,只认真正看得见且够大的
        if (rect.width < 60 || rect.height < 16) continue;
        found.push(element);
      }
    }
    if (found.length === 0) return null;
    found.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return found[0];
  };

  const waitForComposer = () =>
    new Promise((resolve) => {
      const existing = findComposer();
      if (existing) {
        resolve(existing);
        return;
      }
      let settled = false;
      let timer;
      const finish = (value, isCancel) => {
        if (settled) return;
        settled = true;
        if (isCancel) cancelled = true;
        observer.disconnect();
        clearTimeout(timer);
        if (window.__easyopsCancelFill === cancel) window.__easyopsCancelFill = null;
        resolve(value);
      };
      const cancel = () => finish(null, true);
      const observer = new MutationObserver(() => {
        const element = findComposer();
        if (!element || settled) return;
        finish(element, false);
      });
      timer = setTimeout(() => finish(null, false), WAIT_MS);
      window.__easyopsCancelFill = cancel;
      observer.observe(document.documentElement, { childList: true, subtree: true });
    });

  const element = await waitForComposer();
  if (cancelled) return JSON.stringify({ ok: false, reason: 'aborted' });
  if (!element) return JSON.stringify({ ok: false, reason: 'not-found' });

  const tag = element.tagName.toLowerCase();

  try {
    if (tag === 'textarea' || tag === 'input') {
      const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      element.focus();
      setter.call(element, TEXT);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify({ ok: true, strategy: 'native-setter', tag });
    }

    element.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    // 不 collapse:选中全部,后面插入就能整段替换(与 textarea 的覆盖语义对齐)
    range.selectNodeContents(element);
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    if (document.execCommand('insertText', false, TEXT)) {
      return JSON.stringify({ ok: true, strategy: 'execCommand', tag });
    }

    const data = new DataTransfer();
    data.setData('text/plain', TEXT);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    );
    return JSON.stringify({ ok: true, strategy: 'paste-event', tag });
  } catch (error) {
    return JSON.stringify({ ok: false, reason: String(error) });
  }
})()`
}

/** executeJavaScript 的返回值可能是字符串(快路径)也可能是对象,统一成结构化结果 */
export function parseFillResult(raw: unknown): FillResult {
  if (typeof raw === 'string') {
    try {
      return parseFillResult(JSON.parse(raw))
    } catch {
      return { ok: false, reason: 'bad-response' }
    }
  }
  if (raw && typeof raw === 'object') {
    const value = raw as Partial<FillResult>
    return {
      ok: value.ok === true,
      strategy: value.strategy,
      tag: value.tag,
      reason: value.reason ?? (value.ok === true ? undefined : 'rejected')
    }
  }
  return { ok: false, reason: 'empty-response' }
}

/**
 * 注入目标的最小接口。真实对象是 <webview>,测试里用替身。
 * 三个方法都是可选的:jsdom 造不出真的 webview,缺哪个就走对应的降级分支。
 */
export interface FillTarget {
  isLoading?: () => boolean
  /** 当前页面地址。刚挂载的 webview 还会返回空串,是「还没开始加载」的唯一可靠信号 */
  getURL?: () => string
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
  executeJavaScript?: (code: string) => Promise<unknown>
}

export interface FillOptions {
  /** 等页面加载完成的上限:首次展开时 webview 是刚挂载的,页面可能还在路上 */
  loadTimeoutMs?: number
  /** 每次等待前检查一次:用户又点了一次时,旧的那轮要立刻让位 */
  shouldAbort?: () => boolean
}

/**
 * 能不能在页面里执行脚本。
 *
 * 只看 `getURL()`:抛错说明 webview 还没 attach,空串说明还没开始导航。
 * **刻意不看 `isLoading()`** —— 页面还在加载也能执行脚本,而脚本内部自己会等输入框
 * 出现,没必要等资源全部加载完(那反而会卡在 SPA 的二次渲染上)。
 */
function canExecute(target: FillTarget): boolean {
  try {
    return (target.getURL?.() ?? '').length > 0
  } catch {
    return false
  }
}

/**
 * 等页面可以执行脚本。
 *
 * 用 `dom-ready`(DOM 就绪),比 did-finish-load 早 —— 之后交给脚本内部的
 * MutationObserver 等输入框,所以不需要等图片字体之类全部加载完。
 * 超时即认输,调用方安静降级。
 */
async function waitUntilExecutable(target: FillTarget, timeoutMs: number): Promise<boolean> {
  if (canExecute(target)) return true
  if (!target.addEventListener) return true

  return new Promise<boolean>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      target.removeEventListener?.('dom-ready', onReady)
      resolve(value)
    }
    function onReady(): void {
      finish(true)
    }

    timer = setTimeout(() => finish(false), timeoutMs)
    target.addEventListener?.('dom-ready', onReady)
    // 事件可能正好在「就绪检查」与「挂监听」之间触发,补一次检查兜住这个窗口
    if (canExecute(target)) finish(true)
  })
}

/**
 * 等页面加载完,然后**只注入一次**。
 *
 * 不做重试:反复注入会在页面还在渲染时抢写,既可能写进错误的框、也可能覆盖用户
 * 刚敲下的字。加载完仍找不到输入框(未登录、改版)就安静降级 —— 文本在剪贴板里。
 */
export async function fillAfterLoad(
  target: FillTarget,
  text: string,
  options: FillOptions = {}
): Promise<FillResult> {
  const { loadTimeoutMs = 10000, shouldAbort } = options

  if (!target.executeJavaScript) return { ok: false, reason: 'no-target' }

  const executable = await waitUntilExecutable(target, loadTimeoutMs)
  // 超时但页面其实已可执行(事件漏接):仍然注入这一次,不算重试
  if (!executable && !canExecute(target)) return { ok: false, reason: 'load-timeout' }
  if (shouldAbort?.()) return { ok: false, reason: 'aborted' }

  try {
    return parseFillResult(await target.executeJavaScript(buildFillScript(text)))
  } catch (error) {
    // webview 在等待期间被卸载(切站点/关面板重建)会走到这里
    return { ok: false, reason: String(error) }
  }
}


