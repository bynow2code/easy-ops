/**
 * 在网页面板里找到并聚焦输入框。
 *
 * 这是整条「自动填入」链路上**唯一**依赖第三方页面结构的地方,所以:
 * - 候选链要宽(contenteditable → 带 placeholder 的 textarea → 任意 textarea);
 * - 判定要保守(不可见、禁用的一律跳过);
 * - 找不到就返回 false,调用方安静地退回「复制到剪贴板」,绝不在页面上乱点。
 *
 * 聚焦之后由主进程模拟一次真实粘贴键,文本才进得去 —— 见 ipc/ai.ts 的注释。
 */
export const FOCUS_COMPOSER_SCRIPT = `(() => {
  const candidates = ['div[contenteditable="true"]', 'textarea[placeholder]', 'textarea'];
  for (const selector of candidates) {
    const element = document.querySelector(selector);
    if (!element) continue;
    if (element.getClientRects().length === 0) continue;
    if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') continue;
    element.focus();
    if (element.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } else if (typeof element.setSelectionRange === 'function') {
      const end = element.value.length;
      element.setSelectionRange(end, end);
    }
    return true;
  }
  return false;
})()`
