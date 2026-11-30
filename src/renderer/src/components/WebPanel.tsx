import { useEffect, useRef, useState } from 'react'
import { App, Button, Dropdown, Typography } from 'antd'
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
import { WEB_PANEL_OPEN_EVENT, type WebPanelOpenDetail } from '../utils/appEvents'
import { fillAfterLoad } from '../utils/fillComposer'
import { useTerminalStore } from '../store/useTerminalStore'

/** 头部条高度:折叠态就是这一条,数值同时决定"收起到多高" */
const HEADER_HEIGHT = 38

/** webview 元素上实际会用到的原生方法:React 自带的 HTMLWebViewElement 里不全 */
type WebviewElement = HTMLElement & {
  reload?: () => void
  getURL?: () => string
  isLoading?: () => boolean
  executeJavaScript?: (code: string) => Promise<unknown>
}

/**
 * 把文本填进当前页面的输入框 —— 完全在页面上下文里完成(见 utils/fillComposer.ts)。
 * 不走 CDP、不需要窗口焦点:用户点的是终端卡片上的按钮,焦点通常还在主窗口,
 * 依赖 webContents 焦点的方案(Input.insertText / 模拟粘贴键)在这种场景下不生效。
 *
 * 首次展开时页面往往还在加载,所以这里等 webview 的 `did-finish-load`(完全加载完,
 * 而不是 dom-ready)再注入 —— 一次,不重试:反复写会在页面还在渲染时抢写,
 * 既可能写错框、也可能覆盖用户刚敲下的字。
 */
async function fillComposer(
  element: WebviewElement,
  text: string,
  shouldAbort?: () => boolean
): Promise<boolean> {
  if (!element.executeJavaScript) return false

  const result = await fillAfterLoad(element, text, { shouldAbort })
  if (!result.ok) {
    // 降级是预期路径,不弹窗;留一条日志,方便下次区分「加载超时」「没找到输入框」与「被拒绝」
    console.warn('[EasyOps] 自动填入未生效:', result.reason, result.tag ?? '')
    return false
  }
  return true
}

/**
 * allowpopups 必须作为字符串进 DOM。
 * @types/react 把它声明成 boolean,但 React DOM 把它当自定义属性,传 true 会在控制台告警
 * 且属性根本落不到元素上(webview 于是不认这个开关)。断言成类型需要的 boolean、
 * 实际塞字符串 —— Electron 只检查属性是否存在。
 */
const ALLOW_POPUPS = { allowpopups: 'true' } as unknown as { allowpopups?: boolean }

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
  const { message } = App.useApp()
  const [loaded, setLoaded] = useState(false)
  const [sites, setSites] = useState<WebPanelSite[]>([])
  const [siteId, setSiteId] = useState('')
  const [open, setOpen] = useState(false)
  const [ratio, setRatio] = useState(DEFAULT_WEB_PANEL_RATIO)
  const [siteModalOpen, setSiteModalOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  /**
   * 是否已经创建过 webview。
   * 折叠时只隐藏、不卸载 —— 否则每次展开都要重新加载页面,对话上下文全丢。
   * 但也不能一直挂载:默认收起的人不该在启动时白白拉起一个 Chromium 渲染进程。
   * 所以「首次展开」是唯一的分界点。
   */
  const [everOpened, setEverOpened] = useState(false)

  const rootRef = useRef<HTMLDivElement>(null)

  /**
   * 终端最大化时,终端区是 `position: fixed; inset: 0; z-index: 1000` 的全屏层,
   * 会把这块面板整个盖住。此时把面板改成同一层里的浮层(贴视口底部、z-index 更高),
   * 让用户最大化看输出时也能问 AI —— 而不是把最大化踢掉。
   */
  const maximizedRunId = useTerminalStore((s) => s.maximizedRunId)
  const floating = maximizedRunId !== null

  const webviewRef = useRef<WebviewElement>(null)
  // 每次「问 AI」递增:上一轮还在等 dom-ready 时,新一轮要能立刻把它掐掉,
  // 否则慢加载的旧请求会在新请求之后写入,把新文本盖回去
  const fillTokenRef = useRef(0)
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
        setEverOpened(settings.webPanelOpen)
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

  // 终端卡片「复制上下文问 AI」:带上文本时顺手填进输入框,不带就只展开(旧行为)。
  // 面板已经展开时 setOpen(true) 是空操作,不会打断当前页面
  useEffect(() => {
    const handleOpen = (event: Event): void => {
      setOpen(true)
      const text = (event as CustomEvent<WebPanelOpenDetail>).detail?.text
      if (!text) return

      // 等这一帧渲染完:首次展开时 webview 是刚挂载的,ref 要到渲染后才有值
      window.setTimeout(() => {
        const element = webviewRef.current
        if (!element) return
        const token = fillTokenRef.current + 1
        fillTokenRef.current = token
        fillComposer(element, text, () => fillTokenRef.current !== token)
          .then((ok) => {
            // 失败不额外提示,也不覆盖「已复制」那条:用户手里已经有内容了
            if (!ok) return
            message.success({
              content: '已填入对话框,检查后按 Enter 发送',
              key: 'ask-ai',
              duration: 2.4
            })
          })
          .catch((err) => {
            console.error('[WebPanel] 自动填入失败,回退到手动粘贴:', err)
          })
      }, 0)
    }

    window.addEventListener(WEB_PANEL_OPEN_EVENT, handleOpen)
    return () => window.removeEventListener(WEB_PANEL_OPEN_EVENT, handleOpen)
  }, [message])

  // 一旦展开过就不再卸载内容区(见 everOpened 注释)
  useEffect(() => {
    if (open) setEverOpened(true)
  }, [open])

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
      {/* 浮层模式下没有可拖拽的分隔条:面板贴底,高度由 ratio 决定 */}
      {open && !floating ? (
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
        data-testid="web-panel"
        style={
          floating
            ? {
                // 最大化时贴底浮层:与正常模式同一张卡片视觉(圆角 + 描边 + 投影),
                // 左右下各留 10px,否则底部两个圆角会露出终端背景、像被切了一刀
                position: 'fixed',
                left: 10,
                right: 10,
                bottom: 10,
                zIndex: 1001,
                height: open ? `${ratio}vh` : HEADER_HEIGHT,
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                border: '1px solid var(--app-hairline-strong)',
                borderRadius: 'var(--app-radius-lg)',
                boxShadow: '0 10px 28px rgba(0, 0, 0, 0.18)',
                overflow: 'hidden',
                background: 'var(--color-bg-container)'
              }
            : {
                flex: open ? `0 0 ${ratio}%` : '0 0 auto',
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                border: '1px solid var(--app-hairline-strong)',
                borderRadius: 'var(--app-radius-lg)',
                overflow: 'hidden',
                background: 'var(--color-bg-container)'
              }
        }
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

        {site && (open || everOpened) ? (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              position: 'relative',
              // 折叠只隐藏、不卸载:webview 常驻,重新展开不会重新加载页面、丢掉对话上下文
              display: open ? 'flex' : 'none'
            }}
          >
            {/* key 用站点 id:切换站点时重建 webview,不带着上一个站点的前进/后退历史。
                partition 必须排在 src 前面 —— React 按 props 顺序设置属性,先设 src 的话
                webview 会先用默认会话发起一次加载,再切到目标分区重来(白屏一下)。
                allowpopups 必须写成字符串(见 ALLOW_POPUPS),真正的窗口由主进程
                setWindowOpenHandler 拦下并转交系统浏览器,不会在应用内堆出窗口 */}
            <webview
              ref={webviewRef}
              key={site.id}
              partition={webPanelPartition(site.id)}
              src={site.url}
              {...ALLOW_POPUPS}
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
        ) : open ? (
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
