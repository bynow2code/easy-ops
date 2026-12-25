import { useEffect, useRef, useState } from 'react'
import { App, Form, Input, Modal } from 'antd'
import { GROUP_NAME_MAX, validateGroupName } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { toUserMessage } from '../utils/toUserMessage'
import { useI18nStore, useT } from '../i18n'

export function GroupFormModal(): JSX.Element | null {
  const { message } = App.useApp()
  const t = useT()
  const locale = useI18nStore((s) => s.locale)
  const form = useAppStore((s) => s.form)
  const closeForm = useAppStore((s) => s.closeForm)
  const reload = useAppStore((s) => s.reload)
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // 重入保护用 ref 而不是只看 state:setSubmitting 触发的重渲染之前,连按回车/连点 OK
  // 读到的仍是旧值,并发跑两次 create 就会重复建分组
  const submittingRef = useRef(false)

  const isCreate = form.type === 'group-create'
  const isEdit = form.type === 'group-edit'
  const open = isCreate || isEdit

  useEffect(() => {
    if (isEdit) setName(form.group.name)
    else if (isCreate) setName('')
  }, [form, isCreate, isEdit])

  if (!open) return null

  const handleOk = async (): Promise<void> => {
    if (submittingRef.current) return
    const check = validateGroupName(name, locale)
    if (!check.ok) {
      message.error(check.message)
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      // 创建时透传 parentId(null = 顶层分组),子分组建到指定父级下
      if (isCreate && form.type === 'group-create') {
        await window.api.groups.create(name, form.parentId ?? null)
      } else await window.api.groups.update(form.group.id, name)
      await reload()
      closeForm()
    } catch (err) {
      message.error(toUserMessage(err))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      centered
      // 从「新建子分组」菜单进来(parentId 非空)时标题体现层级
      title={isCreate ? (form.type === 'group-create' && form.parentId ? t('group.newSubgroup') : t('group.newGroup')) : t('group.editTitle')}
      onOk={handleOk}
      onCancel={closeForm}
      confirmLoading={submitting}
      okText={t('common.save')}
      cancelText={t('common.cancel')}
      destroyOnHidden
    >
      <Form layout="vertical">
        <Form.Item
          label={t('group.nameLabel')}
          required
          help={t('form.nameLengthHelp', { max: GROUP_NAME_MAX, count: Array.from(name).length })}
          validateStatus={name.length > 0 && !validateGroupName(name, locale).ok ? 'error' : undefined}
        >
          <Input
            value={name}
            autoFocus
            maxLength={GROUP_NAME_MAX * 2}
            placeholder={t('group.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onPressEnter={handleOk}
          />
        </Form.Item>
      </Form>
    </Modal>
  )
}
