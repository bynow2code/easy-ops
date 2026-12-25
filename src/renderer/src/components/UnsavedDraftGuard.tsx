import { useEffect, useRef, useState } from 'react'
import { App as AntdApp, Button, Modal, Space, Typography } from 'antd'
import { useAppStore } from '../store/useAppStore'
import { toUserMessage } from '../utils/toUserMessage'
import { useT } from '../i18n'

/** 取草稿存在且不等于已存内容的脚本(与页签橙点、TabCloseGuard 同口径) */
function dirtyDrafts(): { id: string; value: string }[] {
  const { contentDrafts, scripts } = useAppStore.getState()
  return Object.entries(contentDrafts)
    .filter(([id, value]) => {
      const script = scripts.find((s) => s.id === id)
      return script !== undefined && script.content !== value
    })
    .map(([id, value]) => ({ id, value }))
}

/**
 * 关窗拦截:有未保存的内容草稿时,给「保存并退出 / 放弃并退出 / 取消」三个明确选择。
 *
 * 只在打包版开启 —— dev 下 HMR 的整页刷新会频繁触发 beforeunload,不能被它烦到。
 * 确认退出后走 app:quit IPC 真正退出应用(而不是 window.close():macOS 上 window.close()
 * 只关窗口不退进程,会把后台更新替换脚本晾到超时),并用 allowUnload 放行随后的 beforeunload。
 */
export function UnsavedDraftGuard(): JSX.Element {
  const { message } = AntdApp.useApp()
  const t = useT()
  const contentDrafts = useAppStore((s) => s.contentDrafts)
  const scripts = useAppStore((s) => s.scripts)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const allowUnloadRef = useRef(false)

  // 订阅 contentDrafts/scripts 用于实时刷新弹窗里的草稿个数
  const count = Object.keys(contentDrafts).filter((id) => {
    const script = scripts.find((s) => s.id === id)
    return script !== undefined && contentDrafts[id] !== script.content
  }).length

  useEffect(() => {
    let enabled = false
    void window.api.app
      .info()
      .then((info) => {
        enabled = info.packaged
      })
      .catch(() => undefined)

    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (allowUnloadRef.current || !enabled || dirtyDrafts().length === 0) return
      e.preventDefault()
      e.returnValue = ''
      setOpen(true)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const doQuit = async (save: boolean): Promise<void> => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const drafts = dirtyDrafts()
      if (save) {
        // 顺序保存:失败即停,绝不退出丢剩余草稿
        for (const { id, value } of drafts) {
          await window.api.scripts.update(id, { content: value })
        }
      }
      for (const { id } of drafts) useAppStore.getState().clearContentDraft(id)
      allowUnloadRef.current = true
      await window.api.app.quit()
      setOpen(false)
    } catch (err) {
      allowUnloadRef.current = false
      // 弹窗与草稿都保留,用户可重试保存、改选放弃或直接取消退出
      message.error(`${save ? t('draftGuard.saveFailed') : t('draftGuard.actionFailed')}:${toUserMessage(err)}`)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const cancelQuit = (): void => {
    if (savingRef.current) return
    setOpen(false)
    // 若本次退出是由「重启并安装」发起的,一并撤销待安装标记,免得之后正常退出时又突然装更新
    void window.api.update.cancelInstall().catch(() => undefined)
  }

  return (
    <Modal
      open={open}
      width={440}
      centered
      title={t('draftGuard.title')}
      // Esc / X 走 onCancel = 取消本次退出;点遮罩不关,避免误触
      maskClosable={false}
      closable={!saving}
      onCancel={cancelQuit}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Button danger disabled={saving} onClick={() => void doQuit(false)}>
            {t('draftGuard.discardQuit')}
          </Button>
          <Space>
            <Button disabled={saving} onClick={cancelQuit}>
              {t('common.cancel')}
            </Button>
            <Button type="primary" loading={saving} onClick={() => void doQuit(true)}>
              {t('draftGuard.saveQuit')}
            </Button>
          </Space>
        </div>
      }
    >
      <Typography.Paragraph style={{ fontSize: 13, marginBottom: 0 }}>
        {t('draftGuard.body', { count })}
      </Typography.Paragraph>
    </Modal>
  )
}
