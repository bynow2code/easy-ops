import { useCallback, useEffect, useRef } from 'react'
import type { EditorView } from '@codemirror/view'
import { App } from 'antd'
import type { Script } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { isDraftDirty } from '../utils/drafts'
import { ScriptEditor } from './ScriptEditor'
import { toUserMessage } from '../utils/toUserMessage'
import { useT } from '../i18n'

/**
 * 内容面板:选中脚本的内容在这里**真正编辑**并显式保存(Cmd/Ctrl+S)。
 *
 * 职责划分(有意为之):面板只管内容,名称/分组/Shell 在弹窗里改 ——
 * 这样内容永远只有一个编辑入口,不存在「两处改同一份」的歧义。
 * 没保存的改动按脚本 id 存在 store 里,切走再切回来不丢。
 */
export function ContentPanel({ script }: { script: Script }): JSX.Element {
  const { message } = App.useApp()
  const t = useT()
  const draft = useAppStore((s) => s.contentDrafts[script.id])
  const setContentDraft = useAppStore((s) => s.setContentDraft)
  const saveScriptContent = useAppStore((s) => s.saveScriptContent)
  const contentFocusRequest = useAppStore((s) => s.contentFocusRequest)
  const clearContentFocus = useAppStore((s) => s.clearContentFocus)

  const viewRef = useRef<EditorView | null>(null)
  const value = draft ?? script.content
  const dirty = isDraftDirty(script, draft)

  const save = useCallback(async (): Promise<void> => {
    if (!dirty) return
    try {
      // 保存语义收口在 store 的 saveScriptContent:IPC 往返期间继续输入的内容
      // 作为未保存增量保留(页签关闭确认弹窗的「保存更改」走同一个入口)
      await saveScriptContent(script.id)
      message.success(t('content.saved'))
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }, [dirty, script.id, saveScriptContent, message, t])

  // 新建脚本后让光标直接进编辑器,接着写内容。
  // 不能只 focus 一次:创建走的是弹窗,弹窗关闭时它内部获得焦点的输入框被移除,
  // 浏览器会把焦点重置到 body(这发生在 focusTriggerAfterClose 管不到的层面)。
  // 所以每帧重试,直到焦点真的稳定落在编辑器里(上限 2 秒,防止异常情况无限循环)。
  useEffect(() => {
    if (contentFocusRequest !== script.id) return
    const start = performance.now()
    let raf = 0
    const tryFocus = (): void => {
      const view = viewRef.current
      if (view) {
        view.focus()
        if (view.hasFocus) {
          clearContentFocus()
          return
        }
      }
      if (performance.now() - start > 2000) {
        clearContentFocus()
        return
      }
      raf = requestAnimationFrame(tryFocus)
    }
    tryFocus()
    return () => cancelAnimationFrame(raf)
  }, [contentFocusRequest, script.id, clearContentFocus])

  // Cmd/Ctrl+S = 保存(仅在有未保存改动时接管)
  useEffect(() => {
    if (!dirty) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dirty, save])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* 未保存状态由页签上的橙点承担(编辑区不再放「未保存」chip 与「保存」按钮),
          保存入口只剩 Cmd/Ctrl+S;草稿语义不变:切走再切回不丢,
          关页签(TabCloseGuard 确认框)与退出应用(UnsavedDraftGuard)仍有保存拦截 */}
      <div style={{ flex: 1, minHeight: 0 }}>
        <ScriptEditor
          value={value}
          onChange={(next) => setContentDraft(script.id, next)}
          height="100%"
          onReady={(view) => {
            viewRef.current = view
          }}
        />
      </div>
    </div>
  )
}
