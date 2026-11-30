/**
 * 渲染层内部的自定义事件名。
 * 跨组件通信(不受 store 管辖的一次性动作)统一走这里,别在组件里裸写字符串 ——
 * 拼错不会报错,只会表现为「点了没反应」。
 */

/** 请求展开网页面板。终端卡片的「复制上下文问 AI」复制完顺手把面板拉出来 */
export const WEB_PANEL_OPEN_EVENT = 'easyops:webpanel-open'
