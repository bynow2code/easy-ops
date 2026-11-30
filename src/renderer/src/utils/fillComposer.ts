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

/** 找输入框的候选链:标签 → 角色,最后按可见面积取最大的那个(聊天输入框通常是页面上最大的可编辑区) */
export function buildFillScript(text: string): string {
  const literal = JSON.stringify(text)
  return `(() => {
  const TEXT = ${literal};
  const selectors = [
    'textarea',
    // contenteditable 有三种写法:"true"、""(空串也是可编辑)、"plaintext-only"。
    // 只匹配 ="true" 会漏掉后两种,所以用「有该属性且不为 false」
    '[contenteditable]:not([contenteditable="false"])',
    '[role="textbox"]',
    'input[type="text"]'
  ];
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

  if (found.length === 0) return JSON.stringify({ ok: false, reason: 'not-found' });

  found.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });

  const element = found[0];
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
