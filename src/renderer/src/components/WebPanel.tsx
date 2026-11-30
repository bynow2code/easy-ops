import { useEffect, useRef, useState } from 'react'
import { Button, Dropdown, Typography } from 'antd'
import type { MenuProps } from 'antd'
import {
  CaretDownOutlined,
  CaretUpOutlined,
  GlobalOutlined,
  MoreOutlined
} from '@ant-design/icons'
import { clampSplitRatio } from '../../../shared/types'
import {
  DEFAULT_WEB_PANEL_RATIO,
  defaultWebPanelSites,
  normalizeWebPanelSites,
  resolveWebPanelSite,
  webPanelPartition,
  type WebPanelSite
} from '../../../shared/webPanel'
import { Splitter } from './Splitter'
import { WebPanelSiteModal } from './WebPanelSiteModal'
import type { WebviewElement } from '../types/webview'

/** 头部条高度:折叠态就是这一条,数值同时决定"收起到多高" */
const HEADER_HEIGHT = 38

/**
 * 终端列下沿的网页面板。
 *
 * 用 <webview> 而不是 iframe:webview 是独立 webContents,不受 X-Frame-Options /
 * CSP frame-ancestors 约束,能嵌的站点多得多;登录态靠 persist 分区按站点隔离。
 *
 * 面板自己管开合与高度(连同上方的分割条一起返回),父组件只负责把它摆在终端下方
 * —— 布局比例是这块 UI 的私事,没必要让 App.tsx 再维护一套读写。
 */
export function WebPanel(): JSX.Element | null {
  const [loaded, setLoaded] = useState(false)
  const [sites, setSites] = useState<WebPanelSite[]>([])
  const [siteId, setSiteId] = useState('')
  const [open, setOpen] = useState(false)
  const [ratio, setRatio] = useState(DEFAULT_WEB_PANEL_RATIO)
  const [siteModalOpen, setSiteModalOpen] = useState(false)
  const [failed, setFailed] = useState(false)

  const rootRef = useRef<HTMLDivElement>(null)
  const webviewRef = useRef<WebviewElement>(null)
  // 已落盘的基线「open|ratio」:与 Workspace 的 lastWrittenRef 同款守卫,
  // 避免 loaded 翻 true 时把从未被用户动过的值幂等回写一次
  const lastWrittenRef = useRef<string | null>(null)

  useEffect(() => {
    window.api.settings
      .get()
      .then((settings) => {
        setSites(settings.webPanelSites)
        setSiteId(resolveWebPanelSite(settings.webPanelSites, settings.webPanelSiteId)?.id ?? '')
        setOpen(settings.webPanelOpen)
        setRatio(settings.webPanelRatio)
        lastWrittenRef.current = `${settings.webPanelOpen}|${settings.webPanelRatio}`
        setLoaded(true)
      })
      .catch((err) => {
        // 读失败按"面板收起 + 预设站点"降级,不阻塞终端区渲染(与 Workspace 同策略)
        console.error('[WebPanel] 面板设置读取失败,使用默认值:', err)
        setSites(defaultWebPanelSites())
        setSiteId('deepseek')
        lastWrittenRef.current = `false|${DEFAULT_WEB_PANEL_RATIO}`
        setLoaded(true)
      })
  }, [])

  // 开合与高度防抖 300ms 落盘:拖动过程中不必每帧写一次
  useEffect(() => {
    if (!loaded) return
    const snapshot = `${open}|${ratio}`
    if (snapshot === lastWrittenRef.current) return
    const timer = setTimeout(() => {
      window.api.settings
        .update({ webPanelOpen: open, webPanelRatio: ratio })
        .then(() => {
          lastWrittenRef.current = snapshot
        })
        .catch((err) => {
          console.error('[WebPanel] 面板布局写盘失败:', err)
        })
    }, 300)
    return () => clearTimeout(timer)
  }, [loaded, open, ratio])

  const site = resolveWebPanelSite(sites, siteId)

  // 加载失败覆盖层:webview 自带的错误页在无地址栏时就是一片空白,
  // 用户看不出是"加载中"还是"挂了",这里给一句人话 + 重试
  useEffect(() => {
    const el = webviewRef.current
    if (!el || !open || !site) return
    setFailed(false)

    const onFail = (event: Event): void => {
      const code = (event as Event & { errorCode?: number }).errorCode
      // -3 = ERR_ABORTED:用户自己在页面里跳转/取消,不是故障
      if (code === -3) return
      setFailed(true)
    }
    const onStart = (): void => setFailed(false)

    el.addEventListener('did-fail-load', onFail)
    el.addEventListener('did-start-loading', onStart)
    return () => {
      el.removeEventListener('did-fail-load', onFail)
      el.removeEventListener('did-start-loading', onStart)
    }
  }, [open, site?.id, site?.url])

  const applySites = (next: WebPanelSite[]): void => {
    const normalized = normalizeWebPanelSites(next)
    const resolved = resolveWebPanelSite(normalized, siteId)
    const nextId = resolved?.id ?? ''
    setSites(normalized)
    setSiteId(nextId)
    void window.api.settings.update({ webPanelSites: normalized, webPanelSiteId: nextId }).catch((err) => {
      console.error('[WebPanel] 站点配置写盘失败:', err)
    })
  }

  const handleSiteMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'manage') {
      setSiteModalOpen(true)
      return
    }
    setSiteId(key)
    void window.api.settings.update({ webPanelSiteId: key }).catch((err) => {
      console.error('[WebPanel] 站点选择写盘失败:', err)
    })
  }

  const reload = (): void => {
    // 失败态点「重试」时先清掉覆盖层,否则新页面加载完之前还是"加载失败"的样子
    setFailed(false)
    webviewRef.current?.reload?.()
  }

  const handleMoreMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'reload') {
      reload()
      return
    }
    if (key === 'external' && site) {
      void window.api.app.openExternal(site.url)
      return
    }
    if (key === 'manage') setSiteModalOpen(true)
  }

  /**
   * 面板压在终端下方:向上拖 = 面板变高。
   * 用父容器的可视高度换算 —— 面板自己的高度正被这次拖动改变,拿它当基准会自激。
   */
  const handleDrag = (clientY: number): void => {
    const parent = rootRef.current?.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    if (rect.height <= 0) return
    setRatio(clampSplitRatio(((rect.bottom - clientY) / rect.height) * 100, DEFAULT_WEB_PANEL_RATIO))
  }

  // 站点菜单:纯文字(与侧栏/终端卡片菜单同一约定,菜单项带图标会让文字与其余错开)
  const siteMenuItems: MenuProps['items'] = [
    ...sites.map((item) => ({ key: item.id, label: item.name })),
    ...(sites.length > 0 ? [{ type: 'divider' as const }] : []),
    { key: 'manage', label: '管理站点…' }
  ]

  const moreMenuItems: MenuProps['items'] = [
    { key: 'reload', label: '刷新页面', disabled: !site },
    { key: 'external', label: '在浏览器中打开', disabled: !site },
    { type: 'divider' },
    { key: 'manage', label: '管理站点…' }
  ]

  // 加载完成前不渲染:否则会先画出"没有站点"的空态,再跳到真实站点,肉眼可见地闪一下
  if (!loaded) return null

  return (
    <>
      {open ? (
        <Splitter
          orientation="horizontal"
          label="调整终端与网页面板的高度"
          onDrag={handleDrag}
          // Splitter 的 ArrowUp 传 -2(朝起点方向),而面板在下方:面板要跟着变大,故取反
          onNudge={(delta) => setRatio((r) => clampSplitRatio(r - delta, DEFAULT_WEB_PANEL_RATIO))}
          onReset={() => setRatio(DEFAULT_WEB_PANEL_RATIO)}
        />
      ) : null}

      <div
        ref={rootRef}
        style={{
          flex: open ? `0 0 ${ratio}%` : '0 0 auto',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          border: '1px solid var(--app-hairline-strong)',
          borderRadius: 'var(--app-radius-lg)',
          overflow: 'hidden',
          background: 'var(--color-bg-container)'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            height: HEADER_HEIGHT,
            flex: '0 0 auto',
            padding: '0 6px 0 10px',
            borderBottom: open ? '1px solid var(--app-hairline)' : 'none',
            background: 'var(--app-subtle-bg)'
          }}
        >
          <GlobalOutlined style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginRight: 2 }} />
          <Dropdown
            trigger={['click']}
            menu={{ items: siteMenuItems, selectedKeys: [siteId], onClick: handleSiteMenuClick }}
          >
            <Button type="text" size="small" style={{ fontSize: 12, maxWidth: 200, paddingInline: 6 }}>
              <span
                style={{
                  display: 'inline-block',
                  maxWidth: 168,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  verticalAlign: 'bottom'
                }}
              >
                {site?.name ?? '选择站点'}
              </span>
              <CaretDownOutlined style={{ fontSize: 10, marginLeft: 4 }} />
            </Button>
          </Dropdown>

          <span style={{ flex: 1 }} />

          <Dropdown trigger={['click']} menu={{ items: moreMenuItems, onClick: handleMoreMenuClick }}>
            <Button type="text" size="small" aria-label="网页面板更多操作" icon={<MoreOutlined />} />
          </Dropdown>
          <Button
            type="text"
            size="small"
            aria-label={open ? '收起网页面板' : '展开网页面板'}
            title={open ? '收起网页面板' : '展开网页面板'}
            icon={open ? <CaretDownOutlined /> : <CaretUpOutlined />}
            onClick={() => setOpen((prev) => !prev)}
          />
        </div>

        {open ? (
          site ? (
            <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
              {/* key 用站点 id:切换站点时重建 webview,不带着上一个站点的前进/后退历史。
                  partition 必须排在 src 前面 —— React 按 props 顺序设置属性,先设 src 的话
                  webview 会先用默认会话发起一次加载,再切到目标分区重来(白屏一下)。
                  allowpopups 只让新窗口请求发得出来(@types/react 已把它声明成 boolean),
                  真正的窗口由主进程 setWindowOpenHandler 拦下并转交系统浏览器,
                  不会在应用内堆出无地址栏的窗口 */}
              <webview
                ref={webviewRef}
                key={site.id}
                partition={webPanelPartition(site.id)}
                src={site.url}
                allowpopups={true}
                style={{ width: '100%', height: '100%', display: 'inline-flex' }}
              />
              {failed ? (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    background: 'var(--color-bg-container)'
                  }}
                >
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    页面加载失败,可能是网络或站点不可达
                  </Typography.Text>
                  <Button size="small" onClick={reload}>
                    重试
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10
              }}
            >
              <GlobalOutlined style={{ fontSize: 24, opacity: 0.35 }} />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                还没有站点,添加一个网页就能在这里打开
              </Typography.Text>
              <Button size="small" onClick={() => setSiteModalOpen(true)}>
                添加站点
              </Button>
            </div>
          )
        ) : null}
      </div>

      <WebPanelSiteModal
        open={siteModalOpen}
        sites={sites}
        onChange={applySites}
        onClose={() => setSiteModalOpen(false)}
      />
    </>
  )
}
