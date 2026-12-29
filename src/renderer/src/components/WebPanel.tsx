import { useEffect, useRef, useState } from 'react'
import { useDebouncedSettingWrite } from '../hooks/useDebouncedSettingWrite'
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
  WEB_PANEL_MIN_CONTENT_HEIGHT,
  defaultWebPanelSites,
  normalizeWebPanelSites,
  resolveWebPanelSite,
  webPanelPartition,
  type WebPanelSite
} from '../../../shared/webPanel'
import { Splitter } from './Splitter'
import { WebPanelSiteModal } from './WebPanelSiteModal'
import { SETTINGS_CHANGED_EVENT, WEB_PANEL_OPEN_EVENT, type WebPanelOpenDetail } from '../utils/appEvents'
import { fillAfterLoad } from '../utils/fillComposer'
import { useTerminalStore } from '../store/useTerminalStore'
import { useT } from '../i18n'

/** 头部条高度:折叠态就是这一条,数值同时决定"收起到多高" */
const HEADER_HEIGHT = 38

/** 面板展开时的像素下限 = 内容区最小高度 + 头部 + 上下边框 */
export const WEB_PANEL_MIN_HEIGHT = WEB_PANEL_MIN_CONTENT_HEIGHT + HEADER_HEIGHT + 2

/**
 * 把拖动得到的像素高度夹成比例:先保证不低于像素下限,再套通用比例区间。
 *
 * 通用 clampSplitRatio 的 25% 下限是按终端区定的 —— 矮窗口里 25% 只有一百多像素,
 * 扣掉 38px 头部后网页区没剩下多少,AI 站点的输入框几乎占满,看着就是「不能滚动」。
 * 这里改用像素夹,任何窗口高度下内容区都留得出可滚的空间。
 */
export function webPanelRatioFromPixels(
  pixels: number,
  containerHeight: number,
  fallback = DEFAULT_WEB_PANEL_RATIO
): number {
  if (!Number.isFinite(pixels) || !(containerHeight > 0)) return fallback
  const floored = Math.max(pixels, WEB_PANEL_MIN_HEIGHT)
  const minRatio = (WEB_PANEL_MIN_HEIGHT / containerHeight) * 100
  // 像素下限优先于通用 75% 上限:极矮容器里宁可面板占比超限,也要保住
  // 内容区能滚动 —— 否则用户看到的就是「页面卡住不能滑」
  return Math.max(clampSplitRatio((floored / containerHeight) * 100, fallback), minRatio)
}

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
  const t = useT()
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
   * 进入终端最大化时把面板收起:最大化是专注看输出的场景,展开的网页区是噪音。
   * 已经在最大化时点「问 AI」仍会展开(事件里 setOpen(true)),用完可自行收起。
   * 只在「非最大化 → 最大化」这一刻收起,不在最大化期间反复改 open。
   */
  const maximizedRunId = useTerminalStore((s) => s.maximizedRunId)
  const wasMaximizedRef = useRef(false)

  const webviewRef = useRef<WebviewElement>(null)
  // 每次「问 AI」递增:上一轮还在等 dom-ready 时,新一轮要能立刻把它掐掉,
  // 否则慢加载的旧请求会在新请求之后写入,把新文本盖回去
  const fillTokenRef = useRef(0)
  // 已落盘的基线「open|ratio」:与 Workspace 的 lastWrittenRef 同款守卫,
  // 避免 loaded 翻 true 时把从未被用户动过的值幂等回写一次
  const lastWrittenRef = useRef<string | null>(null)

  useEffect(() => {
    const load = (): void => {
      window.api.settings
        .get()
        .then((settings) => {
          setSites(settings.webPanelSites)
          setSiteId(resolveWebPanelSite(settings.webPanelSites, settings.webPanelSiteId)?.id ?? '')
          setOpen(settings.webPanelOpen)
          // everOpened 只增不减:导入后同步设置也不能把已挂载的 webview 卸载掉丢掉对话
          setEverOpened((prev) => prev || settings.webPanelOpen)
          setRatio(settings.webPanelRatio)
          lastWrittenRef.current = `${settings.webPanelOpen}|${settings.webPanelRatio}`
          setLoaded(true)
        })
        .catch((err) => {
          // 读失败按"面板收起 + 预设站点"降级,不阻塞终端区渲染(与 Workspace 同策略)
          console.error('[WebPanel] 面板设置读取失败,使用默认值:', err)
          if (lastWrittenRef.current === null) {
            setSites(defaultWebPanelSites())
            setSiteId('deepseek')
            lastWrittenRef.current = `false|${DEFAULT_WEB_PANEL_RATIO}`
            setLoaded(true)
          }
        })
    }
    load()
    // 导入配置后重拉站点与比例,并用读到的值推进 lastWrittenRef,避免防抖把旧值写回覆盖导入结果
    window.addEventListener(SETTINGS_CHANGED_EVENT, load)
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, load)
  }, [])

  // 终端卡片「复制上下文问 AI」:带上文本时顺手填进输入框,不带就只展开(旧行为)。
  // 面板已经展开时 setOpen(true) 是空操作,不会打断当前页面
  useEffect(() => {
    let pendingTimer: number | null = null
    const handleOpen = (event: Event): void => {
      setOpen(true)
      const text = (event as CustomEvent<WebPanelOpenDetail>).detail?.text
      if (!text) return

      // 等这一帧渲染完:首次展开时 webview 是刚挂载的,ref 要到渲染后才有值;连点时取消上一帧未执行的定时器
      if (pendingTimer !== null) window.clearTimeout(pendingTimer)
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null
        const element = webviewRef.current
        if (!element) return
        const token = fillTokenRef.current + 1
        fillTokenRef.current = token
        fillComposer(element, text, () => fillTokenRef.current !== token)
          .then((ok) => {
            // 失败不额外提示,也不覆盖「已复制」那条:用户手里已经有内容了
            if (!ok) return
            message.success({
              content: t('webpanel.filledToast'),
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
    return () => {
      window.removeEventListener(WEB_PANEL_OPEN_EVENT, handleOpen)
      if (pendingTimer !== null) window.clearTimeout(pendingTimer)
      fillTokenRef.current += 1
    }
  }, [message, t])

  // 进入最大化的那一刻收起面板。必须等设置读完(loaded)再判,否则会被
  // settings.get() 里的 setOpen(settings.webPanelOpen) 覆盖回去。
  useEffect(() => {
    if (!loaded) return
    const maximized = maximizedRunId !== null
    if (maximized && !wasMaximizedRef.current) setOpen(false)
    wasMaximizedRef.current = maximized
  }, [maximizedRunId, loaded])

  // 一旦展开过就不再卸载内容区(见 everOpened 注释)
  useEffect(() => {
    if (open) setEverOpened(true)
  }, [open])

  // 开合与高度防抖 300ms 落盘(共用 hook):拖动过程中不必每帧写一次
  useDebouncedSettingWrite(
    loaded,
    `${open}|${ratio}`,
    () => window.api.settings.update({ webPanelOpen: open, webPanelRatio: ratio }),
    lastWrittenRef,
    '[WebPanel] 面板布局写盘失败:'
  )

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
   * 换算时按像素下限夹,保证拖到最低时网页内容区仍够滚动。
   */
  const handleDrag = (clientY: number): void => {
    const parent = rootRef.current?.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    if (rect.height <= 0) return
    setRatio(webPanelRatioFromPixels(rect.bottom - clientY, rect.height))
  }

  // 站点菜单:纯文字(与侧栏/终端卡片菜单同一约定,菜单项带图标会让文字与其余错开)
  const siteMenuItems: MenuProps['items'] = [
    ...sites.map((item) => ({ key: item.id, label: item.name })),
    ...(sites.length > 0 ? [{ type: 'divider' as const }] : []),
    { key: 'manage', label: t('webpanel.manageSites') }
  ]

  const moreMenuItems: MenuProps['items'] = [
    { key: 'reload', label: t('webpanel.reloadPage'), disabled: !site },
    { key: 'external', label: t('webpanel.openExternal'), disabled: !site },
    { type: 'divider' },
    { key: 'manage', label: t('webpanel.manageSites') }
  ]

  // 加载完成前不渲染:否则会先画出"没有站点"的空态,再跳到真实站点,肉眼可见地闪一下
  if (!loaded) return null

  return (
    <>
      {open ? (
        <Splitter
          orientation="horizontal"
          label={t('webpanel.splitterLabel')}
          onDrag={handleDrag}
          // Splitter 的 ArrowUp 传 -2(朝起点方向),而面板在下方:面板要跟着变大,故取反。
          // 换算成像素再夹,与鼠标拖动共用同一个下限
          onNudge={(delta) => {
            const parent = rootRef.current?.parentElement
            const height = parent?.getBoundingClientRect().height ?? 0
            setRatio((r) =>
              height > 0
                ? webPanelRatioFromPixels(((r - delta) / 100) * height, height)
                : clampSplitRatio(r - delta, DEFAULT_WEB_PANEL_RATIO)
            )
          }}
          onReset={() => setRatio(DEFAULT_WEB_PANEL_RATIO)}
        />
      ) : null}

      <div
        ref={rootRef}
        data-testid="web-panel"
        style={{
          // 与终端卡片同属一个容器(最大化时容器整体铺满),因此始终是普通文档流:
          // 最大化时不能再自己 fixed 做浮层,否则与终端变成两张叠着的卡片
          flex: open ? `0 0 ${ratio}%` : '0 0 auto',
          display: 'flex',
          flexDirection: 'column',
          // 兜底:窗口 resize 或旧配置里 ratio 偏小时,展开态仍保住内容区的可滚高度
          minHeight: open ? WEB_PANEL_MIN_HEIGHT : 0,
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
                {site?.name ?? t('webpanel.selectSite')}
              </span>
              <CaretDownOutlined style={{ fontSize: 10, marginLeft: 4 }} />
            </Button>
          </Dropdown>

          <span style={{ flex: 1 }} />

          <Dropdown trigger={['click']} menu={{ items: moreMenuItems, onClick: handleMoreMenuClick }}>
            <Button type="text" size="small" aria-label={t('webpanel.moreAria')} icon={<MoreOutlined />} />
          </Dropdown>
          <Button
            type="text"
            size="small"
            aria-label={open ? t('webpanel.collapseAria') : t('webpanel.expandAria')}
            title={open ? t('webpanel.collapseAria') : t('webpanel.expandAria')}
            icon={open ? <CaretDownOutlined /> : <CaretUpOutlined />}
            onClick={() => setOpen((prev) => !prev)}
          />
        </div>

        {site && (open || everOpened) ? (
          <div
            style={{
              flex: 1,
              // 内容区自己的下限,与面板 minHeight 双保险:无论 ratio 怎么变,
              // 网页至少有 240px 可滚,AI 站点的消息列表不会被输入框挤没
              minHeight: WEB_PANEL_MIN_CONTENT_HEIGHT,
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
              // absolute + inset 而不是 width/height 100%:父容器高度来自 flex+minHeight,
              // 不是显式 height,百分比高度会退化成 auto —— webview 拿到默认高度后
              // 内部页面按更大的视口排版,内容超出容器却被 overflow:hidden 裁掉,
              // 表现为「面板能看见消息但滚不动、也没有滚动条」。inset:0 让 webview
              // 精确贴合容器,页面才知道真实视口高度、正常出滚动条
              style={{ position: 'absolute', inset: 0, display: 'inline-flex' }}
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
                  {t('webpanel.loadFailed')}
                </Typography.Text>
                <Button size="small" onClick={reload}>
                  {t('common.retry')}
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
              {t('webpanel.empty')}
            </Typography.Text>
            <Button size="small" onClick={() => setSiteModalOpen(true)}>
              {t('webpanel.addSite')}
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
