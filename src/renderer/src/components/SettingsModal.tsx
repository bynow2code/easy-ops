import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { App, Button, Input, List, Modal, Segmented, Space, Switch, Tag, Typography } from 'antd'
import { DeleteOutlined, ExportOutlined, FolderOpenOutlined, ImportOutlined, ReloadOutlined } from '@ant-design/icons'
import type { ShellInfo } from '../../../shared/types'
import type { LanguagePreference } from '../../../shared/locale'
import { UpdatePanel } from './UpdatePanel'
import { useTheme } from '../theme/provider'
import { useAppStore } from '../store/useAppStore'
import { buildCustomShell } from '../settings/shellOverride'
import { toUserMessage } from '../utils/toUserMessage'
import { SETTINGS_CHANGED_EVENT } from '../utils/appEvents'
import { applyLanguage, useI18nStore, useT } from '../i18n'

interface AppInfo {
  version: string
  repo: string
  platform: string
}

/** 分节:替代原来靠 Divider 平铺的一长条,给设置面板建立层次 */
function Section({
  title,
  extra,
  children
}: {
  title: string
  extra?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section className="app-section">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10
        }}
      >
        <span className="app-section-title">{title}</span>
        {extra}
      </div>
      {children}
    </section>
  )
}

/** 左标签右内容的一行 */
function Row({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 24 }}>
      <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', flex: '0 0 auto' }}>{label}</span>
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  )
}

const accentTagStyle = {
  marginInlineEnd: 0,
  background: 'var(--app-accent-soft)',
  color: 'var(--app-accent-text)',
  border: 'none'
} as const

/**
 * 判断两次检测结果是否完全一致。不能直接 JSON.stringify 整个数组比:
 * 那样对数组顺序与对象键序都敏感(前者在「合并自定义 shell」等来源下不保证稳定);
 * 以 id 为稳定键排序后逐项比较,消除这两个隐式契约。
 */
function sameShells(a: ShellInfo[], b: ShellInfo[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort((x, y) => x.id.localeCompare(y.id))
  const sortedB = [...b].sort((x, y) => x.id.localeCompare(y.id))
  return sortedA.every((s, i) => JSON.stringify(s) === JSON.stringify(sortedB[i]))
}

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  const { message, modal } = App.useApp()
  // 主题切换只在顶栏;这里保留 setMode 是因为导入配置后要把新的主题同步过来
  const { setMode } = useTheme()
  const t = useT()
  const language = useI18nStore((s) => s.language)
  const reloadScripts = useAppStore((s) => s.reload)
  const clearAllContentDrafts = useAppStore((s) => s.clearAllContentDrafts)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [shells, setShells] = useState<ShellInfo[]>([])
  const [selectedShellId, setSelectedShellId] = useState<string | null>(null)
  const [checkOnLaunch, setCheckOnLaunch] = useState(true)
  const [customPath, setCustomPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [detecting, setDetecting] = useState(false)

  const refreshShells = useCallback(async () => {
    const list = await window.api.shell.detect()
    setShells(list)
    return list
  }, [])

  // 导入会整份覆盖脚本/分组/设置,加载逻辑必须可复用,否则界面会停在导入前的状态
  const loadAll = useCallback(async () => {
    const [appInfo, settings, list] = await Promise.all([
      window.api.app.info(),
      window.api.settings.get(),
      refreshShells()
    ])
    setInfo(appInfo)
    setSelectedShellId(settings.shellId ?? list[0]?.id ?? null)
    setCheckOnLaunch(settings.checkUpdateOnLaunch)
  }, [refreshShells])

  useEffect(() => {
    if (!open) return
    void (async () => {
      try {
        await loadAll()
      } catch (err) {
        message.error(toUserMessage(err))
      }
    })()
  }, [open, loadAll, message])

  // 导入改写的是磁盘与主进程设置:全局 store 的 reload 只刷新侧边栏,
  // 本面板的本地 state(主题/开关/覆盖列表)必须重新拉一次才会跟上
  const syncAfterImport = useCallback(async () => {
    try {
      await reloadScripts()
      // 先广播刷新各组件缓存的设置(网页面板/分栏/折叠):不能等下面慢速的 shell.detect 跑完才发,
      // 否则窗口期内旧内存值会被防抖写回覆盖导入结果
      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
      const settings = await window.api.settings.get()
      setMode(settings.theme)
      await loadAll()
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }, [reloadScripts, loadAll, setMode, message])

  const handleLanguageChange = async (next: LanguagePreference): Promise<void> => {
    try {
      const saved = await window.api.settings.update({ language: next })
      applyLanguage(saved.language, useI18nStore.getState().systemLocale)
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  const handleOpenRepo = async (): Promise<void> => {
    if (!info) return
    try {
      await window.api.app.openExternal(info.repo)
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  // 重新检测:实测全程只要 ~96ms,「看起来没反应」的根因是完成后列表若没变化连 DOM
  // 都不会动。loading 负责点击瞬间的状态可见,完成后只在「结果无变化」时补一条提示 ——
  // 有变化时列表自己会多/少一行,比一条笼统的「检测到 N 个」更贴合用户意图
  const handleRefreshShells = async (): Promise<void> => {
    setDetecting(true)
    try {
      const list = await refreshShells()
      if (sameShells(list, shells)) {
        message.info(t('settings.noNewShell'))
      }
    } catch (err) {
      message.error(toUserMessage(err))
    } finally {
      setDetecting(false)
    }
  }

  // 添加并校验:优先用显式传入的路径(浏览选完直接进这里),否则用输入框里手填的
  const handleAddCustom = async (picked?: string): Promise<void> => {
    // busy 防抖:没有「添加」按钮的 loading 阻断了,回车/连点浏览期间不允许并发校验
    if (busy) return
    const target = (picked ?? customPath).trim()
    if (!target) {
      message.warning(t('settings.shellPathRequired'))
      return
    }
    const entry = buildCustomShell(target)
    if (shells.some((s) => s.id === entry.id)) {
      message.warning(t('settings.shellAlreadyAdded'))
      return
    }
    setBusy(true)
    try {
      const result = await window.api.shell.validate(target)
      if (!result.valid) {
        message.error(t('settings.shellPathInvalid', { reason: result.reason ?? t('settings.unknownReason') }))
        return
      }
      const settings = await window.api.settings.get()
      const next = [...settings.customShells.filter((s) => s.id !== entry.id), entry]
      await window.api.settings.update({ customShells: next })
      await refreshShells()
      setCustomPath('')
      message.success(t('settings.customShellAdded'))
    } catch (err) {
      message.error(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  // 浏览:文件对话框确认后即添加并校验,不再有单独的「添加」按钮
  const handlePickPath = async (): Promise<void> => {
    try {
      const picked = await window.api.shell.browse()
      if (!picked) return
      // 先回显,校验失败时用户能看到刚才选的是什么
      setCustomPath(picked)
      await handleAddCustom(picked)
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  const handleRemoveCustom = async (id: string): Promise<void> => {
    // 与添加共用 busy 门:customShells 是 get→拼数组→update 的读改写,busy 期间并发删会互相覆盖
    if (busy) return
    setBusy(true)
    try {
      const settings = await window.api.settings.get()
      await window.api.settings.update({ customShells: settings.customShells.filter((s) => s.id !== id) })
      const list = await refreshShells()
      if (selectedShellId === id) {
        const updated = await window.api.settings.update({ shellId: null })
        setSelectedShellId(updated.shellId ?? list[0]?.id ?? null)
      }
    } catch (err) {
      message.error(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSelectShell = async (id: string): Promise<void> => {
    try {
      const saved = await window.api.settings.update({ shellId: id })
      setSelectedShellId(saved.shellId)
      message.success(t('settings.defaultShellSwitched'))
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  const handleToggleCheckOnLaunch = async (checked: boolean): Promise<void> => {
    try {
      const saved = await window.api.settings.update({ checkUpdateOnLaunch: checked })
      setCheckOnLaunch(saved.checkUpdateOnLaunch)
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  const handleExport = async (): Promise<void> => {
    try {
      const result = await window.api.config.export()
      if (!result.canceled) message.success(t('settings.exportedTo', { path: result.path ?? '' }))
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  const reportStats = (stats?: { imported: number; groups: number; warnings: string[] }): void => {
    if (!stats) return
    if (stats.warnings.length > 0) {
      modal.info({
        title: t('settings.importDoneWarnTitle'),
        content: (
          <div>
            <p>
              {t('settings.importStatsSentence', { imported: stats.imported, groups: stats.groups })}
            </p>
            <ul>
              {stats.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )
      })
    } else {
      message.success(t('settings.importDoneToast', { imported: stats.imported, groups: stats.groups }))
    }
  }

  const handleImport = async (): Promise<void> => {
    const applied = await new Promise<boolean>((resolve) => {
      modal.confirm({
        centered: true,
        title: t('settings.importConfig'),
        content: t('settings.importOverwriteContent'),
        okText: t('settings.importOverwriteOk'),
        okButtonProps: { danger: true },
        cancelText: t('common.cancel'),
        onOk: () => resolve(true),
        onCancel: () => resolve(false)
      })
    })
    if (!applied) return
    try {
      const result = await window.api.config.import()
      if (!result.canceled) {
        // 导入按脚本 id 整体覆盖,旧草稿若不清掉会被误判为「未保存改动」,
        // Cmd+S 或退出保存就会拿导入前的内容静默覆盖刚导入的脚本 —— 必须整体作废
        clearAllContentDrafts()
        reportStats(result.stats)
        // 只在真正导入成功时同步并广播:取消或半途失败时数据未完整替换,不能触发全局重拉/事件
        await syncAfterImport()
      }
    } catch (err) {
      message.error(toUserMessage(err))
    }
  }

  return (
    <Modal
      open={open}
      centered
      onCancel={onClose}
      footer={null}
      width={720}
      title={t('settings.title')}
      // body 限高 + 纵向滚动:Shell 列表长度无上限(检测到的 + 自定义的),内容一多
      // 弹窗会被撑出窗口高度且底部够不着;预算 = 顶部留白 100 + 标题栏 ~57 + body 上下 padding 48,再留余量
      styles={{ body: { maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' } }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Section title={t('settings.general')}>
          <Row label={t('settings.language')}>
            <Segmented
              size="small"
              value={language}
              onChange={(value) => void handleLanguageChange(value as LanguagePreference)}
              options={[
                { label: t('settings.langAuto'), value: 'auto' },
                { label: '中文', value: 'zh' },
                { label: 'English', value: 'en' }
              ]}
            />
          </Row>
        </Section>

        <Section title={t('settings.about')}>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Row label={t('settings.version')}>
              <Typography.Text style={{ fontSize: 13 }}>v{info?.version ?? '—'}</Typography.Text>
            </Row>
            <Row label={t('settings.gitRepo')}>
              <Typography.Link style={{ fontSize: 13 }} onClick={() => void handleOpenRepo()}>
                {info?.repo ?? '—'}
              </Typography.Link>
            </Row>
          </Space>
        </Section>

        <Section title={t('settings.update')}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Row label={t('settings.checkUpdateOnLaunch')}>
              <Switch size="small" checked={checkOnLaunch} onChange={handleToggleCheckOnLaunch} />
            </Row>
            <UpdatePanel />
          </Space>
        </Section>

        <Section title={t('settings.config')}>
          <Space wrap size={8}>
            <Button icon={<ExportOutlined />} onClick={() => void handleExport()}>
              {t('settings.exportConfig')}
            </Button>
            <Button icon={<ImportOutlined />} onClick={() => void handleImport()}>
              {t('settings.importConfig')}
            </Button>
          </Space>
        </Section>

        <Section
          title="Shell"
          extra={
            <Button size="small" type="text" icon={<ReloadOutlined />} loading={detecting} onClick={() => void handleRefreshShells()}>
              {t('settings.redetect')}
            </Button>
          }
        >
          <List
            size="small"
            className="app-list-flat"
            dataSource={shells}
            renderItem={(shell) => (
              <List.Item
                actions={[
                  selectedShellId === shell.id ? (
                    <Tag key="active" style={accentTagStyle}>
                      {t('settings.inUse')}
                    </Tag>
                  ) : (
                    <Button key="use" size="small" onClick={() => void handleSelectShell(shell.id)}>
                      {t('common.use')}
                    </Button>
                  ),
                  shell.source === 'custom' ? (
                    <Button
                      key="remove"
                      size="small"
                      danger
                      disabled={busy}
                      icon={<DeleteOutlined />}
                      onClick={() => void handleRemoveCustom(shell.id)}
                    />
                  ) : null
                ].filter(Boolean)}
              >
                <List.Item.Meta
                  title={
                    <Space size={6}>
                      <span style={{ fontSize: 13 }}>{shell.name}</span>
                      <Tag style={{ marginInlineEnd: 0 }}>{shell.source === 'custom' ? t('settings.tagCustom') : t('settings.tagDetected')}</Tag>
                    </Space>
                  }
                  description={
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {shell.path}
                      {shell.version ? ` · ${shell.version}` : ''}
                    </Typography.Text>
                  }
                />
              </List.Item>
            )}
          />

          <Space.Compact style={{ width: '100%', marginTop: 10 }}>
            <Input
              value={customPath}
              placeholder={t('settings.customShellPlaceholder')}
              onChange={(e) => setCustomPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddCustom()
              }}
            />
            <Button icon={<FolderOpenOutlined />} loading={busy} onClick={() => void handlePickPath()}>
              {t('common.browse')}
            </Button>
          </Space.Compact>
        </Section>
      </div>
    </Modal>
  )
}
