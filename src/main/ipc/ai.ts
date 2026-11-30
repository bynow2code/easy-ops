import { ipcMain, webContents } from 'electron'

/**
 * 往网页面板的输入框里插入文本 —— 走 Chrome DevTools Protocol 的 Input.insertText。
 *
 * 为什么不用「改 DOM」或「模拟 Ctrl+V」:
 * - 改 DOM:各家的输入框基本都是 contenteditable + React 受控,直接赋 textContent
 *   不会触发框架状态更新,发送时拿到的还是旧内容(还得靠原生 setter、派发 input 等 hack)。
 * - 模拟粘贴键:要污染系统剪贴板,而且按键走的是宿主窗口的焦点链,页面没抢到焦点就丢键。
 * - Input.insertText 是浏览器协议级的文本输入,和真人输入走同一条路径,框架自然感知,
 *   也不碰剪贴板。代价是必须先由页面内脚本聚焦输入框(见 FOCUS_COMPOSER_SCRIPT)。
 */
export interface InsertTextPayload {
  webContentsId: number
  text: string
}

export interface InsertTextResult {
  ok: boolean
  reason?: 'invalid-target' | 'not-found' | 'attach-failed' | 'insert-failed'
}

export function registerAiIpc(): void {
  ipcMain.handle('ai:insertText', async (_event, payload: InsertTextPayload): Promise<InsertTextResult> => {
    if (!payload || typeof payload.webContentsId !== 'number' || typeof payload.text !== 'string') {
      return { ok: false, reason: 'invalid-target' }
    }

    const target = webContents.fromId(payload.webContentsId)
    if (!target || target.isDestroyed()) return { ok: false, reason: 'not-found' }
    // 只认 webview:同一个通道不能被用来往主窗口或任意其它页面注入内容
    if (target.getType() !== 'webview') return { ok: false, reason: 'invalid-target' }

    /**
     * 用完立刻 detach。
     * 一个 webContents 上只能挂一个调试器:常驻 attach 会让用户按 F12 报
     * 「另一个调试器已附加」;而如果用户已经自己打开了 DevTools,这里 attach 会失败,
     * 那就如实返回,由渲染层降级到「复制到剪贴板」。
     */
    const attachedHere = !target.debugger.isAttached()
    try {
      if (attachedHere) target.debugger.attach('1.3')
    } catch (err) {
      console.error('[EasyOps] 附加调试协议失败,无法自动填入:', err)
      return { ok: false, reason: 'attach-failed' }
    }

    try {
      await target.debugger.sendCommand('Input.insertText', { text: payload.text })
      return { ok: true }
    } catch (err) {
      console.error('[EasyOps] 插入文本失败:', err)
      return { ok: false, reason: 'insert-failed' }
    } finally {
      // 只解自己挂的那条:别人(DevTools)持有的会话不能动
      if (attachedHere) {
        try {
          target.debugger.detach()
        } catch {
          // detach 失败不影响本次结果,下一次插入会重新判断 isAttached
        }
      }
    }
  })
}
