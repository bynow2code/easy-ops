import { useCallback, useEffect, useRef, useState } from 'react'
import { App, Badge, Button, Dropdown, Tag, Tooltip, Typography } from 'antd'
import type { MenuProps } from 'antd'
import {
  CloseOutlined,
  CodeOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  RobotOutlined,
  VerticalAlignTopOutlined
} from '@ant-design/icons'
import { terminalActions, useTerminalStore } from '../store/useTerminalStore'
import { useAppStore } from '../store/useAppStore'
import { usePtyEvents } from '../hooks/usePtyEvents'
import { TerminalView } from './TerminalView'
import { toUserMessage } from '../utils/toUserMessage'
import { buildAiPrompt } from '../utils/aiContext'
import { WEB_PANEL_OPEN_EVENT, type WebPanelOpenDetail } from '../utils/appEvents'
import { useI18nStore, useT, type TFunction } from '../i18n'

/** 卡片固定高度,终端多了整体纵向滚动 */
const CARD_HEIGHT = 340

/** 列表滚离顶部超过该距离时浮现「回到顶部」按钮(约大半张卡片高) */
const BACK_TO_TOP_THRESHOLD = 200

/**
 * 卡片头部右键菜单。
 * 纯文字无图标,与侧栏 groupMenuItems / scriptMenuItems 一致(菜单项带了图标会让
 * 两项文字与其余错开);危险色只给「关闭全部」—— 前几项都以被右键的卡片为参照、
 * 影响范围可预期,只有「关闭全部」的范围不受右键目标约束。
 */
/**
 * 卡片头部的右键菜单。
 * 最大化时只留对当前这张卡片有意义的两项 —— 关其他/全部属于多卡片视图的操作,
 * 得先还原退出最大化再做(工具条在最大化时也是整条隐藏的),菜单里留着只会误导。
 */
const terminalMenuItems = (maximized: boolean, canCloseOthers: boolean, t: TFunction): MenuProps['items'] =>
  maximized
    ? [
        { key: 'ask-ai', label: t('terminal.askAiMenu') },
        { type: 'divider' },
        { key: 'close-self', label: t('terminal.closeSelf') }
      ]
    : [
        { key: 'ask-ai', label: t('terminal.askAiMenu') },
        { type: 'divider' },
        { key: 'close-self', label: t('terminal.closeSelf') },
        { key: 'close-others', label: t('terminal.closeOthers'), disabled: !canCloseOthers },
        { type: 'divider' },
        { key: 'close-all', label: t('common.closeAll'), danger: true }
      ]

export function TerminalDock(): JSX.Element {
  const sessions = useTerminalStore((s) => s.sessions)
  const activeRunId = useTerminalStore((s) => s.activeRunId)
  const maximizedRunId = useTerminalStore((s) => s.maximizedRunId)
  const { message } = App.useApp()
  const t = useT()
  const locale = useI18nStore((s) => s.locale)

  const writers = useRef(new Map<string, (chunk: string) => void>())
  const buffers = useRef(new Map<string, string[]>())
  // 读最近输出的句柄,由 TerminalView 注册。与 writers 分开两张表:读写互不相干
  const readers = useRef(new Map<string, () => string>())

  // 最大化按钮的提示气泡改为受控 open(见下方 Tooltip 注释)。
  // 同一时刻鼠标只可能停在一个按钮上,所以一份「当前展开提示的 runId」够用。
  const [tipRunId, setTipRunId] = useState<string | null>(null)

  // 「回到顶部」按钮:列表滚离顶部超过阈值才浮现。
  // 声明区必须在空态早返回(sessions.length === 0)之前 —— 否则 hooks 数量随分支变化。
  const listRef = useRef<HTMLDivElement>(null)
  const [showBackTop, setShowBackTop] = useState(false)
  // 回顶按钮的悬停提示:受控 open(和最大化按钮同款,点击即收不残留)
  const [tipOpen, setTipOpen] = useState(false)

  /**
   * 当前开着的卡片右键菜单(值是卡片 runId);null = 全关。
   * 与 Sidebar 的 openMenuKey 同一套写法:单个 key 让「互斥」退化成一次 setState,
   * 不需要手写「关掉别人」的逻辑。
   * ⚠️ onOpenChange 的关闭分支必须带 `prev === myId` 守卫 —— antd 在
   * 「另一个菜单打开导致我被动关闭」时也会回调本 Dropdown(open=false),
   * 少了守卫会把刚设的新 key 一起清掉,两个菜单全关。
   */
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)

  // 「回到顶部」状态同步统一入口:onScroll 与「会话数/最大化态变化」effect 共用。
  // next=false 时一并复位 tipOpen:按钮即将随 showBackTop 卸载,antd 在卸载路径
  // 不会回调 onOpenChange;不复位会在按钮重挂时(open=true)无悬停自弹提示
  const syncBackTop = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const next = el.scrollTop > BACK_TO_TOP_THRESHOLD
    setShowBackTop(next)
    if (!next) setTipOpen(false)
  }, [])

  // 会话数 / 最大化态变化都会让浏览器把滚动位置夹回(内容变短),
  // 这里主动同步一次,不依赖「浏览器是否补发 scroll 事件」
  useEffect(() => {
    syncBackTop(listRef.current)
  }, [sessions.length, maximizedRunId, syncBackTop])

  const registerWriter = useCallback((runId: string, writer: ((chunk: string) => void) | null) => {
    if (!writer) {
      writers.current.delete(runId)
      return
    }
    writers.current.set(runId, writer)
    const pending = buffers.current.get(runId)
    if (pending && pending.length > 0) {
      pending.forEach((chunk) => writer(chunk))
      buffers.current.delete(runId)
    }
  }, [])

  // 必须是稳定引用:它会成为 TerminalView main effect 的依赖,每次渲染换新函数会把 xterm 重建
  const registerReader = useCallback((runId: string, reader: (() => string) | null) => {
    if (reader) readers.current.set(runId, reader)
    else readers.current.delete(runId)
  }, [])

  usePtyEvents((runId, chunk) => {
    // 会话已关闭后的迟到 chunk 直接丢弃,避免为死 runId 建无人清理的 pending 缓冲
    if (!useTerminalStore.getState().sessions.some((s) => s.runId === runId)) return

    const writer = writers.current.get(runId)
    if (writer) {
      writer(chunk)
      return
    }
    const pending = buffers.current.get(runId) ?? []
    pending.push(chunk)
    buffers.current.set(runId, pending)
  })

  const handleClose = async (runId: string): Promise<void> => {
    try {
      await window.api.pty.close(runId)
    } catch (err) {
      message.error(toUserMessage(err))
      return
    }
    // 先从 store 移除会话,再清 writer/缓冲:两步之间到达的迟到 chunk
    // 会被上方「会话不存在」检查直接丢弃,不会重建无主的 pending 缓冲
    terminalActions.remove(runId)
    writers.current.delete(runId)
    buffers.current.delete(runId)
    readers.current.delete(runId)
  }

  const handleCloseAll = async (): Promise<void> => {
    try {
      await window.api.pty.closeAll()
    } catch (err) {
      message.error(toUserMessage(err))
      return
    }
    writers.current.clear()
    buffers.current.clear()
    readers.current.clear()
    useTerminalStore.setState({ sessions: [], activeRunId: null, maximizedRunId: null })
  }

  // 关闭其他:保留 runId 这张卡片,其余全关。
  // 不走 closeAll —— pty.close 对不存在的会话是 no-op(主进程直接 return),
  // 逐个关即可;N 通常 < 10,为此新增一个 IPC 只是把 Promise.all 挪到主进程。
  const handleCloseOthers = async (runId: string): Promise<void> => {
    const others = sessions.filter((s) => s.runId !== runId).map((s) => s.runId)
    if (others.length === 0) return

    const results = await Promise.allSettled(others.map((id) => window.api.pty.close(id)))
    // 只移除真正关掉的:失败的卡片留在列表里,可再次右键重试
    const closed = others.filter((_, i) => results[i].status === 'fulfilled')

    // 先移除会话再清 writer/缓冲(与 handleClose 同一顺序):两步之间到达的迟到 chunk
    // 会被数据回调里的「会话不存在」检查丢弃,不会重建无主的 pending 缓冲
    terminalActions.removeMany(closed)
    // 规格:保留者成为激活态(原本可能是别的卡片在激活)
    terminalActions.setActive(runId)
    closed.forEach((id) => {
      writers.current.delete(id)
      buffers.current.delete(id)
      readers.current.delete(id)
    })

    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (rejected) {
      const remaining = others.length - closed.length
      message.error(t('terminal.closeOthersPartial', { message: toUserMessage(rejected.reason), count: remaining }))
    }
  }

  /**
   * 把「脚本内容 + 终端最近输出」打包送进右侧网页面板。
   *
   * 最大化时**不退出最大化**:WebPanel 会读 `maximizedRunId`,把自己变成贴在视口
   * 底部的浮层(z-index 在终端层之上),用户能一边看输出一边问 AI。
   */
  const handleAskAi = (runId: string): void => {
    const session = sessions.find((item) => item.runId === runId)
    const reader = readers.current.get(runId)
    const output = reader ? reader() : ''
    const script = session
      ? useAppStore.getState().scripts.find((item) => item.id === session.scriptId)
      : undefined

    const prompt = buildAiPrompt({
      scriptName: script?.name,
      // 与执行同一口径:优先带编辑器里正在看的草稿,别拿旧落盘版本误导分析
      scriptContent: session
        ? (useAppStore.getState().contentDrafts[session.scriptId] ?? script?.content)
        : script?.content,
      terminalTitle: session?.title,
      output
    }, locale)

    window.api.clipboard.writeText(prompt)
    // 文本随事件一起过去:面板展开后能自动填进输入框(填不进去就用这份剪贴板)
    window.dispatchEvent(
      new CustomEvent<WebPanelOpenDetail>(WEB_PANEL_OPEN_EVENT, { detail: { text: prompt } })
    )
    message.success({
      content: t('terminal.copiedContext'),
      // 与 WebPanel 的填入成功提示共用 key:填进去了就地换成「已填入」,不叠两条
      key: 'ask-ai',
      duration: 1.2
    })
  }

  if (sessions.length === 0) {
    return (
      <div
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10
        }}
      >
        <CodeOutlined style={{ fontSize: 26, opacity: 0.35 }} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('terminal.empty')}
        </Typography.Text>
      </div>
    )
  }

  const isMaximized = maximizedRunId !== null

  return (
    // 最大化与列表共用同一棵树(卡片始终在同一位置、同一 key,只换 style),
    // 避免 React 按位置协调导致 TerminalView 卸载重挂、xterm 滚动缓冲丢失。
    // 全屏层已提到 App 的右列容器:这里只负责终端区自身,不再自己 fixed ——
    // 否则会把同一个容器里的网页面板盖住
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* 最大化时整条工具条都不渲染:单卡片视图里「N 个终端」和「关闭全部」都是噪音,
          关闭当前终端走卡片头部的 × 即可;关闭其它/全部先还原再用工具条 */}
      {!isMaximized ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '0 2px 8px',
            flex: '0 0 auto'
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('terminal.count', { count: sessions.length })}
            </Typography.Text>
          </span>
          <Button type="text" size="small" danger onClick={() => void handleCloseAll()}>
            {t('common.closeAll')}
          </Button>
        </div>
      ) : null}

      {/* 定位壳:回顶按钮浮在列表右下角;列表自身两个分支(普通/最大化)的样式一行不动 */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <div
          ref={listRef}
          data-testid="terminal-list"
          onScroll={(e) => syncBackTop(e.currentTarget)}
          style={
            isMaximized
              ? { flex: 1, minHeight: 0, overflow: 'auto' }
              : {
                  flex: 1,
                  minHeight: 0,
                  overflow: 'auto',
                  display: 'grid',
                  // 单列纵向排布:卡片占满宽度,从上往下流,整列可滚动
                  gridTemplateColumns: '1fr',
                  gridAutoRows: `${CARD_HEIGHT}px`,
                  alignContent: 'start',
                  gap: 10
                }
          }
        >
          {sessions.map((s) => {
            const cardMaximized = s.runId === maximizedRunId
            const isActive = s.runId === activeRunId
            // 两个图标按钮共用一份「当前展开提示」的状态,值带上按钮种类:
            // 同一时刻鼠标只可能停在一个按钮上,单 key 就够,不必每个按钮一份 state
            const maxTipKey = `${s.runId}:max`
            const aiTipKey = `${s.runId}:ai`
            return (
              <div
                key={s.runId}
                style={{
                  // 最大化时其余卡片隐藏但不卸载,xterm 状态得以保留
                  display: isMaximized && !cardMaximized ? 'none' : 'flex',
                  flexDirection: 'column',
                  minWidth: 0,
                  height: isMaximized ? '100%' : undefined,
                  // 激活态不在卡片层留任何视觉标记,多开终端时卡片长得全一样(用户决策:xterm 的光标就够了)。
                  // ⚠️ activeRunId 与「光标在闪」不是同一个信号:前者是 store 里的逻辑态,只有它落到那一个
                  // xterm 持有 DOM 焦点时才表现为闪烁。焦点落到卡片头部(标题/最大化/关闭)或工具栏时,
                  // 界面上就没有任何激活线索了 —— 这是有意接受的取舍,不是遗漏。
                  // isActive 必须继续往下传:它触发 TerminalView 的 term.focus(),是光标闪烁的唯一来源
                  // 外框用 hairlineStrong:卡片浮在 layoutBg 灰底上,hairline(6% 黑)几乎不可见,
                  // 终端区又是大片纯色内容,边界必须能看得出(内部表头分隔线保持 hairline 轻一档)
                  border: '1px solid var(--app-hairline-strong)',
                  // 最大化时保留圆角:卡片与下方网页面板是同一容器的上下两块,
                  // 抹平圆角会让两块卡片看起来不像同一套
                  borderRadius: 'var(--app-radius-lg)',
                  overflow: 'hidden',
                  background: 'var(--color-bg-container)'
                }}
              >
                {/* 头部整行右键 = 关闭菜单(与侧栏整行右键同构)。
                    Dropdown 用 cloneElement 给子元素注入 onContextMenu,不产生额外 DOM 层级,
                    卡片的网格布局与头部样式都不受影响。终端内容区不接管右键,留给将来的复制粘贴。 */}
                <Dropdown
                  trigger={['contextMenu']}
                  open={openMenuId === s.runId}
                  onOpenChange={(open) =>
                    setOpenMenuId((prev) => (open ? s.runId : prev === s.runId ? null : prev))
                  }
                  menu={{
                    items: terminalMenuItems(isMaximized, sessions.length > 1, t),
                    // 浮层挂在 body 上;阻止冒泡,避免将来给头部加点击行为时被误触
                    onClick: ({ key, domEvent }) => {
                      domEvent.stopPropagation()
                      if (key === 'ask-ai') handleAskAi(s.runId)
                      else if (key === 'close-self') void handleClose(s.runId)
                      else if (key === 'close-others') void handleCloseOthers(s.runId)
                      else if (key === 'close-all') void handleCloseAll()
                    }
                  }}
                >
                  <div
                    data-testid={`card-head-${s.runId}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 4px 5px 10px',
                      borderBottom: '1px solid var(--app-hairline)',
                      background: 'var(--app-subtle-bg)',
                      flex: '0 0 auto'
                    }}
                  >
                    <Typography.Text
                      strong
                      ellipsis
                      style={{ fontSize: 12, flex: 1, minWidth: 0 }}
                      title={s.title}
                    >
                      {s.title}
                    </Typography.Text>
                    {s.exited ? (
                      <Tag style={{ marginInlineEnd: 0 }}>{t('terminal.exitTag', { code: s.exitCode ?? 0 })}</Tag>
                    ) : (
                      // 运行中 = 苹果绿静点(替代 antd processing 蓝色脉冲灯,和整体风格解绑)
                      <Badge color="#34C759" />
                    )}
                    {/* 单终端级别的入口:每张卡片只对自己那段输出负责,不依赖「谁是激活终端」 */}
                    <Tooltip
                      title={t('terminal.askAiTip')}
                      open={tipRunId === aiTipKey}
                      onOpenChange={(open) =>
                        setTipRunId((prev) => (open ? aiTipKey : prev === aiTipKey ? null : prev))
                      }
                    >
                      <Button
                        type="text"
                        size="small"
                        aria-label={t('terminal.askAiAria', { title: s.title })}
                        icon={<RobotOutlined />}
                        onClick={() => {
                          setTipRunId(null)
                          handleAskAi(s.runId)
                        }}
                      />
                    </Tooltip>
                    {/* 受控 open:antd 的 Tooltip 默认 hover 触发、点击不关闭 —— 鼠标停在按钮上
                        不动时,点完按钮提示会一直挂在按钮上方(用户反馈的现象)。这里点击即收起;
                        mouseleave 仍走 antd 的 onOpenChange 正常关闭,两者不冲突 */}
                    <Tooltip
                      title={cardMaximized ? t('terminal.restore') : t('terminal.maximize')}
                      open={tipRunId === maxTipKey}
                      onOpenChange={(open) =>
                        setTipRunId((prev) => (open ? maxTipKey : prev === maxTipKey ? null : prev))
                      }
                    >
                      <Button
                        type="text"
                        size="small"
                        icon={cardMaximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                        onClick={() => {
                          setTipRunId(null)
                          terminalActions.setMaximized(s.runId, !cardMaximized)
                        }}
                      />
                    </Tooltip>
                    <Tooltip title={t('terminal.closeSelf')}>
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<CloseOutlined />}
                        onClick={() => void handleClose(s.runId)}
                      />
                    </Tooltip>
                  </div>
                </Dropdown>
                <div
                  style={{ flex: 1, minHeight: 0, padding: 4 }}
                  onClick={() => terminalActions.setActive(s.runId)}
                >
                  <TerminalView
                    runId={s.runId}
                    active={isActive}
                    onRegisterWriter={registerWriter}
                    onRegisterReader={registerReader}
                  />
                </div>
              </div>
            )
          })}
        </div>
        {showBackTop && (
          <Tooltip title={t('terminal.backTop')} open={tipOpen} onOpenChange={setTipOpen}>
            <button
              type="button"
              className="app-backtop"
              aria-label={t('terminal.backTop')}
              onClick={() => {
                setTipOpen(false)
                listRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
              }}
            >
              <VerticalAlignTopOutlined />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
