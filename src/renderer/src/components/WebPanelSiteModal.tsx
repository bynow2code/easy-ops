import { useEffect, useState } from 'react'
import { App, Button, Empty, Input, Modal, Popconfirm, Space, Typography } from 'antd'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons'
import {
  WEB_PANEL_SITE_NAME_MAX,
  WEB_PANEL_SITES_MAX,
  createWebPanelSiteId,
  defaultWebPanelSites,
  normalizeWebPanelSites,
  normalizeWebPanelUrl,
  type WebPanelSite
} from '../../../shared/webPanel'

export interface WebPanelSiteModalProps {
  open: boolean
  sites: WebPanelSite[]
  onChange: (next: WebPanelSite[]) => void
  onClose: () => void
}

/**
 * 站点管理:增、删、改 URL。
 * 预设站点与自定义站点走同一条链路 —— 预设只是「首次启动的默认值」,
 * 某个用不上就该能删掉,所以不设不可编辑的内置项。
 */
export function WebPanelSiteModal({ open, sites, onChange, onClose }: WebPanelSiteModalProps): JSX.Element {
  const { message } = App.useApp()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')

  function resetForm(): void {
    setEditingId(null)
    setName('')
    setUrl('')
  }

  // 每次打开都回到「新增」态:上次没提交的输入不该跨会话残留
  useEffect(() => {
    if (open) resetForm()
  }, [open])

  const startEdit = (site: WebPanelSite): void => {
    setEditingId(site.id)
    setName(site.name)
    setUrl(site.url)
  }

  const handleSubmit = (): void => {
    const normalizedUrl = normalizeWebPanelUrl(url)
    if (!normalizedUrl) {
      message.error('请输入合法的 http(s) 地址')
      return
    }
    // 同一地址加两次只会得到两个共用登录态的站点,没有任何意义
    const duplicated = sites.some((site) => site.id !== editingId && site.url === normalizedUrl)
    if (duplicated) {
      message.warning('该地址已在列表中')
      return
    }

    const trimmedName = Array.from(name.trim()).slice(0, WEB_PANEL_SITE_NAME_MAX).join('')
    // 名称留空不拦:用户多半只关心地址,用域名兜底比逼他起名更顺
    const fallbackName = ((): string => {
      try {
        return new URL(normalizedUrl).hostname
      } catch {
        return '新站点'
      }
    })()

    if (editingId) {
      onChange(
        normalizeWebPanelSites(
          sites.map((site) =>
            site.id === editingId ? { ...site, name: trimmedName || site.name, url: normalizedUrl } : site
          )
        )
      )
    } else {
      if (sites.length >= WEB_PANEL_SITES_MAX) {
        message.warning(`最多 ${WEB_PANEL_SITES_MAX} 个站点`)
        return
      }
      onChange(
        normalizeWebPanelSites([
          ...sites,
          { id: createWebPanelSiteId(), name: trimmedName || fallbackName, url: normalizedUrl }
        ])
      )
    }
    resetForm()
  }

  const handleRemove = (site: WebPanelSite): void => {
    onChange(normalizeWebPanelSites(sites.filter((item) => item.id !== site.id)))
    // 正在编辑的项被删掉时表单要一起复位,否则「保存」会指向一个已不存在的 id
    if (editingId === site.id) resetForm()
  }

  const handleRestorePresets = (): void => {
    onChange(normalizeWebPanelSites(defaultWebPanelSites()))
    resetForm()
  }

  return (
    <Modal open={open} title="网页面板站点" onCancel={onClose} footer={null} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          style={{
            maxHeight: 260,
            overflow: 'auto',
            border: '1px solid var(--app-hairline)',
            borderRadius: 'var(--app-radius-lg)'
          }}
        >
          {sites.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={<span style={{ fontSize: 12 }}>还没有站点,在下面添加</span>}
              style={{ margin: '18px 0' }}
            />
          ) : (
            sites.map((site) => (
              <div
                key={site.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '7px 10px',
                  borderBottom: '1px solid var(--app-hairline)'
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Typography.Text style={{ fontSize: 13 }} ellipsis title={site.name}>
                    {site.name}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ fontSize: 11, display: 'block' }}
                    ellipsis
                    title={site.url}
                  >
                    {site.url}
                  </Typography.Text>
                </div>
                <Button
                  type="text"
                  size="small"
                  aria-label={`编辑站点 ${site.name}`}
                  icon={<EditOutlined />}
                  onClick={() => startEdit(site)}
                />
                <Popconfirm
                  title="删除这个站点?"
                  description="只删除入口,浏览器数据与登录态留在本机"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => handleRemove(site)}
                >
                  <Button type="text" size="small" danger aria-label={`删除站点 ${site.name}`} icon={<DeleteOutlined />} />
                </Popconfirm>
              </div>
            ))
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Input
            size="small"
            placeholder="站点名称(可留空,默认取域名)"
            maxLength={WEB_PANEL_SITE_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            size="small"
            placeholder="https://chat.deepseek.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onPressEnter={handleSubmit}
          />
          <Space size={8}>
            <Button type="primary" size="small" onClick={handleSubmit}>
              {editingId ? '保存' : '添加'}
            </Button>
            {editingId ? (
              <Button size="small" onClick={resetForm}>
                取消编辑
              </Button>
            ) : null}
            <Button size="small" type="link" onClick={handleRestorePresets}>
              恢复预设站点
            </Button>
          </Space>
        </div>
      </div>
    </Modal>
  )
}
