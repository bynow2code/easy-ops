import type { DetailedHTMLProps, HTMLAttributes } from 'react'

/**
 * Electron 的 <webview> 不在 React 的固有元素表里,补一份最小声明。
 * 只声明面板真正用到的属性:preload / webpreferences 这类能力不该出现在这里,
 * 少写一条就等于少一个误用口子(主进程侧还有 will-attach-webview 兜底)。
 */
declare global {
  namespace JSX {
    interface IntrinsicElements {
      webview: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string
        /** persist: 前缀 = 登录态落盘,重启后仍在。必须排在 src 之前设置 */
        partition?: string
      }
    }
  }
}

/** webview 元素上实际会用到的原生方法(React 类型里没有) */
export interface WebviewElement extends HTMLElement {
  reload?: () => void
  getURL?: () => string
}

export {}
