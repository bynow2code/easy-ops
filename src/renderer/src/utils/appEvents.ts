/**
 * 渲染层内部的自定义事件。
 * 跨组件通信(不受 store 管辖的一次性动作)统一走这里,别在组件里裸写字符串 ——
 * 拼错不会报错,只会表现为「点了没反应」。
 */

export interface WebPanelOpenDetail {
  /**
   * 要自动填进网页面板输入框的文本。
   * 缺省 = 只把面板展开(旧行为),不做任何页面内操作。
   */
  text?: string
}

/** 请求展开网页面板,可顺带把一段文本填进当前站点的输入框 */
export const WEB_PANEL_OPEN_EVENT = 'easyops:webpanel-open'
