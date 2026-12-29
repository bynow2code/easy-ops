import { useEffect, useRef } from 'react'
import { App } from 'antd'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { useTheme } from '../theme/provider'
import { terminalPalette } from '../theme/tokens'
import { isSignificantResize, terminalSizeChanged, type TerminalBox } from '../utils/terminalFit'
import { isCopyShortcut } from '../utils/terminalCopy'
import { readTerminalBuffer } from '../utils/aiContext'
import { tNow } from '../i18n'

/** 与 App.tsx 同一判定口径(同步读,避免异步 info 造成的首帧差异) */
const IS_MAC = /Mac/i.test(navigator.platform)

export function TerminalView({
  runId,
  active,
  onRegisterWriter,
  onRegisterReader
}: {
  runId: string
  active: boolean
  onRegisterWriter: (runId: string, writer: ((chunk: string) => void) | null) => void
  /**
   * 注册/注销「读取最近输出」的句柄(null = 注销)。终端卡片的「复制上下文问 AI」用它取文本。
   * ⚠️ 调用方必须用 useCallback 稳住这个函数:它是下方 main effect 的依赖,
   * 每次渲染换个新函数会把 xterm 整个重建,滚动缓冲与光标位置全丢。
   */
  onRegisterReader?: (runId: string, reader: (() => string) | null) => void
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  // 上一次 fit 时的容器尺寸:尺寸没变就跳过重排(见下方 ResizeObserver 注释)
  const lastBoxRef = useRef<TerminalBox | null>(null)
  const { resolved } = useTheme()

  // 复制成功的提示:剪贴板是不可见的,不给反馈用户无法判断按键生效了没有。
  // 用 ref 拿 message,避免它进 main effect 的依赖 —— 那会重建 xterm、丢掉滚动缓冲
  const { message } = App.useApp()
  const messageRef = useRef(message)
  useEffect(() => {
    messageRef.current = message
  }, [message])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const term = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, 'PingFang SC', monospace",
      fontSize: 13,
      cursorBlink: true,
      convertEol: true,
      theme: terminalPalette(resolved)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon())
    term.open(container)
    // 首次 fit 与下方 ResizeObserver 路径同防护:最大化期间新开的会话以 display:none 挂载,
    // 容器尺寸为 0 时 fit 会抛错,渲染层没有 ErrorBoundary,炸了就是整树白屏
    try {
      fit.fit()
      const rect = container.getBoundingClientRect()
      lastBoxRef.current = { width: rect.width, height: rect.height }
    } catch {
      // 尺寸为 0 时跳过;unhide 后 ResizeObserver 会自动重新 fit + resize
    }

    termRef.current = term
    fitRef.current = fit

    onRegisterWriter(runId, (chunk) => term.write(chunk))
    // 对外只给一个读文本的闭包,不暴露 term 本身:外部拿不到写/清屏/改配置的能力
    onRegisterReader?.(runId, () => readTerminalBuffer(term))

    const inputDisposable = term.onData((data) => {
      window.api.pty.write(runId, data).catch(() => {
        // 关闭后迟到的 write rejection 静默丢弃:无用户可恢复动作,弹窗是噪音
      })
    })

    // 终端输出的选区是 xterm 自绘的,不是文档原生选区:浏览器自带的「选中 → Ctrl+C」
    // 在这里完全不成立;而 Ctrl+C 又被 xterm 当 SIGINT 吃掉,于是选中之后没有任何路径
    // 能把文本送进剪贴板。这里按终端通行约定接管复制键(见 isCopyShortcut)。
    // 注意:该 API 返回 void(没有 disposable),随 term.dispose() 一起失效
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown' || !isCopyShortcut(ev, IS_MAC)) return true
      const selection = term.getSelection()
      // 无选中也返回 false 吞掉:否则 Ctrl+Shift+C 会被 xterm 当成 Ctrl+C 往 pty 送 ^C,
      // 用户在「以为自己在复制」的时候把正在跑的程序打断了
      if (selection) {
        window.api.clipboard.writeText(selection)
        // 可选链:AppContext 的默认值是空对象,组件万一被用在 <App> 之外也只是没有提示、不炸
        messageRef.current?.success?.({ content: tNow('terminal.copied'), key: 'terminal-copy', duration: 1.2 })
      }
      return false
    })

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) {
        const box = { width: rect.width, height: rect.height }
        // 尺寸没变(含亚像素抖动)直接返回:fit 会重算行列并重建渲染层,
        // 浮层闪现这类「同尺寸的重复回调」不该引起终端重排 —— 否则会表现为界面抖动
        if (!isSignificantResize(lastBoxRef.current, box)) return
        lastBoxRef.current = box
      }
      try {
        const before = { cols: term.cols, rows: term.rows }
        fit.fit()
        // 行列没变就不必打扰 pty:主进程会把它转成 SIGWINCH,
        // 终端里的程序(vim / top / 进度条)会白重绘一轮
        if (terminalSizeChanged(before, { cols: term.cols, rows: term.rows })) {
          window.api.pty.resize(runId, term.cols, term.rows).catch(() => {
            // 关闭后迟到的 resize rejection 静默丢弃:无用户可恢复动作,弹窗是噪音
          })
        }
      } catch {
        // 容器尺寸为 0 时 fit 会抛错,忽略即可
      }
    })
    observer.observe(container)

    window.api.pty.resize(runId, term.cols, term.rows).catch(() => {
      // 关闭后迟到的 resize rejection 静默丢弃:无用户可恢复动作,弹窗是噪音
    })

    return () => {
      observer.disconnect()
      inputDisposable.dispose()
      // 先注销句柄再销毁 term:中间没有窗口期,读到的要么是活的终端,要么什么都没有
      onRegisterWriter(runId, null)
      onRegisterReader?.(runId, null)
      term.dispose()
      termRef.current = null
      fitRef.current = null
      lastBoxRef.current = null
    }
  }, [runId, onRegisterWriter, onRegisterReader])

  useEffect(() => {
    if (!termRef.current) return
    termRef.current.options.theme = terminalPalette(resolved)
  }, [resolved])

  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => {
      try {
        fitRef.current?.fit()
        if (termRef.current)
          window.api.pty.resize(runId, termRef.current.cols, termRef.current.rows).catch(() => {
            // 关闭后迟到的 resize rejection 静默丢弃:无用户可恢复动作,弹窗是噪音
          })
      } catch {
        // 忽略尺寸计算失败
      }
      termRef.current?.focus()
    }, 30)
    return () => clearTimeout(timer)
  }, [active, runId])

  return <div ref={containerRef} style={{ width: '100%', height: '100%', overflow: 'hidden' }} />
}
