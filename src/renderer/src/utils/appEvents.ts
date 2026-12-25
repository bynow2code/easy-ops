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

/**
 * 导入配置整体改写主进程设置后广播:各自缓存了设置内存态的组件(网页面板、分栏比例)据此重新拉取,
 * 否则它们的旧本地 state 会在下一次交互时把刚导入的值覆盖回旧值。
 */
export const SETTINGS_CHANGED_EVENT = 'easyops:settings-changed'
