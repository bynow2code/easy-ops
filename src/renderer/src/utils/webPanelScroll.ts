/**
 * 网页面板里的「页面滚不动」自愈脚本。
 *
 * 现成的 AI 站点(DeepSeek / 豆包这类 SPA)普遍把 `html`、`body` 设成
 * `overflow: hidden`,靠内部的 flex 列表容器自己滚。面板被拖到很矮时,
 * 输入框(会被注入的长提示词撑高)把列表挤成 0 高度,整页就卡死 ——
 * 内容明明超出却没有任何可滚区域,表现为「看着有内容、就是滑不动」。
 *
 * 实测(最小 Electron 页复现):这类页面注入 `overflow-y: auto` 到根元素后,
 * 滚轮立刻生效且布局不崩。所以这里做一次**有条件的放开**:
 *   根元素确实 overflow:hidden,且内容确实溢出 —— 才注入;
 *   正常站点(根元素本来就可滚、或内容不溢出)完全不动。
 *
 * SPA 的内容往往晚于加载才渲染出来,所以除了立即尝试,还挂一次
 * MutationObserver 观察后续变化;一旦放开成功就断开,不长期驻留。
 */
export function buildScrollUnlockScript(): string {
  return `(() => {
  const STYLE_ID = 'easyops-scroll-unlock'
  const locked = (el) => el && getComputedStyle(el).overflowY === 'hidden'
  const overflows = (el) => el && el.scrollHeight > el.clientHeight + 4

  const apply = () => {
    const de = document.documentElement
    const body = document.body
    if (!body) return false
    // 只在「被锁死 + 确实溢出」时动手:否则会破坏站点原本的全屏布局
    if (!(locked(de) || locked(body))) return false
    if (!(overflows(de) || overflows(body))) return false
    if (document.getElementById(STYLE_ID)) return true
    const style = document.createElement('style')
    style.id = STYLE_ID
    // 只放开纵向,横向仍裁掉,避免出现意料外的横向滚动条
    style.textContent = 'html,body{overflow-y:auto !important;overflow-x:hidden !important}'
    ;(document.head || de).appendChild(style)
    return true
  }

  if (apply()) return 'unlocked'

  let observer = null
  const stop = () => {
    if (observer) {
      observer.disconnect()
      observer = null
    }
  }
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => {
      if (apply()) stop()
    })
    observer.observe(document.documentElement, { childList: true, subtree: true })
    // 不长期观察:页面稳定后还在动的情况极少,15s 足够覆盖首屏渲染
    setTimeout(stop, 15000)
  }
  return 'watching'
})()`
}
