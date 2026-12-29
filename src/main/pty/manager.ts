import type { ShellInfo } from '../../shared/types'
import type { ResolvedLocale } from '../../shared/locale'
import { mt } from '../i18n'
import { buildSourceCommand, buildWslSourceCommand, isWslShell } from './runner'
import { nextTitle } from './title'
import type { PtyLike, PtySpawnFn } from './types'

export interface StartInput {
  scriptId: string
  scriptName: string
  content: string
  shell: Pick<ShellInfo, 'path' | 'args'>
}

export interface StartResult {
  runId: string
  title: string
}

export interface PtyManagerDeps {
  spawn: PtySpawnFn
  tempDir: string
  homeDir: string
  writeTempScript: (dir: string, runId: string, content: string) => Promise<string>
  cleanupTempScript: (filePath: string) => Promise<void>
  emit: (channel: 'pty:data' | 'pty:exit', payload: unknown) => void
  env: Record<string, string>
  platform: NodeJS.Platform
  getLocale?: () => ResolvedLocale
}

interface Session {
  runId: string
  scriptId: string
  title: string
  pty: PtyLike
  tempFile: string
  dataDisposers: { dispose: () => void }[]
  exitDisposer: { dispose: () => void } | null
  /** 注入脚本执行命令的兜底定时器;提示符确认或会话销毁时清掉 */
  commandTimer: ReturnType<typeof setTimeout> | null
  /** 提示符候选确认窗口定时器;换行赶到取消候选或会话销毁时清掉 */
  promptCheckTimer: ReturnType<typeof setTimeout> | null
}

export interface PtyManager {
  start: (input: StartInput) => Promise<StartResult>
  write: (runId: string, data: string) => void
  resize: (runId: string, cols: number, rows: number) => void
  close: (runId: string) => Promise<void>
  closeAll: () => Promise<void>
  disposeAll: () => Promise<void>
}

let counter = 0

function makeRunId(): string {
  counter += 1
  return `${Date.now().toString(36)}-${counter}`
}

/**
 * 提示符特征:主流交互 shell 的提示符都以这些字符收尾
 * (bash/zsh 的 $ #、fish 的 >、powershell/cmd 的 >、csh 的 %)。
 * 只允许空格/制表符尾随、绝不含换行:真正的提示符停在当前行等输入不会换行,
 * 而横幅里以 #/> 结尾的行通常带 \n,放开 \s 会把横幅误判成提示符提前注入。
 */
const PROMPT_RE = /[$#%>][ \t]*$/

/** 兜底注入时限:非标准提示符(如自定义 powerline)时不能永远等下去 */
const PROMPT_WAIT_MS = 3000
/** 提示符候选确认窗口:防横幅行尾 #/> 与换行符被切在两段时把前半段当成提示符 */
const PROMPT_CONFIRM_MS = 60

export function createPtyManager(deps: PtyManagerDeps): PtyManager {
  const getLocale = deps.getLocale ?? (() => 'zh' as const)
  const sessions = new Map<string, Session>()

  const titles = (): string[] => Array.from(sessions.values()).map((s) => s.title)

  const clearTimers = (session: Session): void => {
    if (session.commandTimer) {
      clearTimeout(session.commandTimer)
      session.commandTimer = null
    }
    if (session.promptCheckTimer) {
      clearTimeout(session.promptCheckTimer)
      session.promptCheckTimer = null
    }
  }

  const destroy = async (session: Session): Promise<void> => {
    // 只停掉数据转发;exit 监听保留,让 kill 触发的真实 exit 事件仍能到达渲染层
    session.dataDisposers.forEach((d) => d.dispose())
    session.dataDisposers = []
    clearTimers(session)
    try {
      session.pty.write('\x03')
    } catch {
      // pty 可能已退出
    }
    try {
      session.pty.kill()
    } catch {
      // pty 可能已退出
    }
    sessions.delete(session.runId)
    await deps.cleanupTempScript(session.tempFile)
  }

  return {
    async start(input) {
      const runId = makeRunId()
      const title = nextTitle(input.scriptName, titles())
      const tempFile = await deps.writeTempScript(deps.tempDir, runId, input.content)

      const env: Record<string, string> = {
        ...deps.env,
        TERM: 'xterm-256color',
        EASYOPS_RUN_ID: runId
      }

      let pty: PtyLike
      try {
        pty = deps.spawn(input.shell.path, input.shell.args, {
          name: 'xterm-256color',
          cols: 80,
          rows: 24,
          cwd: deps.homeDir,
          env
        })
      } catch (err) {
        // spawn 失败时回收已写出的临时脚本,并以中文前缀上抛(保留原始信息便于诊断)
        await deps.cleanupTempScript(tempFile)
        throw new Error(mt('pty.startFailed', getLocale(), { message: err instanceof Error ? err.message : String(err) }))
      }

      const session: Session = {
        runId,
        scriptId: input.scriptId,
        title,
        pty,
        tempFile,
        dataDisposers: [],
        exitDisposer: null,
        commandTimer: null,
        promptCheckTimer: null
      }
      sessions.set(runId, session)

      // 注入脚本执行命令的时机:等 shell 打印出提示符再写。
      // spawn 后立刻写的话,输入会先被 tty 原样回显成一行裸命令,
      // 等 shell 就绪打印提示符后 readline 又把缓冲的输入显示一遍 —— 终端里同一命令出现两次。
      // 提示符出现后才注入,回显自然落在提示符后面,只显示一次。
      // WSL 入口(wsl.exe)拿到的 tempFile 是 Windows 路径,Linux bash 里不存在,
      // 必须经 wslpath 换算成 /mnt/... 再执行;其余 shell 维持原样注入
      let pendingCommand = isWslShell(input.shell.path)
        ? buildWslSourceCommand(tempFile)
        : buildSourceCommand(tempFile, input.shell.path)
      let outputTail = ''
      const flushCommand = (): void => {
        clearTimers(session)
        if (!pendingCommand) return
        const command = pendingCommand
        pendingCommand = ''
        try {
          pty.write(command)
        } catch {
          // pty 可能已退出
        }
      }

      session.dataDisposers.push(
        pty.onData((chunk) => {
          deps.emit('pty:data', { runId, chunk })
          if (!pendingCommand) return
          // chunk 可能从中间切断提示符,只保留末尾一小段做匹配足够
          outputTail = (outputTail + chunk).slice(-64)
          if (PROMPT_RE.test(outputTail)) {
            // 不立刻注入:先等确认窗口,若下一段带来换行会把正则匹配破掉并取消本次候选
            if (!session.promptCheckTimer) {
              session.promptCheckTimer = setTimeout(flushCommand, PROMPT_CONFIRM_MS)
            }
          } else if (session.promptCheckTimer) {
            clearTimeout(session.promptCheckTimer)
            session.promptCheckTimer = null
          }
        })
      )

      session.exitDisposer = pty.onExit(({ exitCode, signal }) => {
        session.exitDisposer?.dispose()
        session.exitDisposer = null
        session.dataDisposers.forEach((d) => d.dispose())
        session.dataDisposers = []
        clearTimers(session)
        sessions.delete(runId)
        deps.emit('pty:exit', { runId, exitCode, signal: signal ?? null })
        void deps.cleanupTempScript(tempFile)
      })

      // 非标准提示符(自定义 powerline 等)匹配不到时,超时兜底注入,保证脚本终究会跑
      session.commandTimer = setTimeout(flushCommand, PROMPT_WAIT_MS)

      return { runId, title }
    },

    write(runId, data) {
      const session = sessions.get(runId)
      if (!session) throw new Error(mt('pty.sessionNotFound', getLocale(), { id: runId }))
      session.pty.write(data)
    },

    resize(runId, cols, rows) {
      const session = sessions.get(runId)
      if (!session) return
      try {
        session.pty.resize(cols, rows)
      } catch {
        // 会话可能正在退出,忽略
      }
    },

    async close(runId) {
      const session = sessions.get(runId)
      if (!session) return
      await destroy(session)
    },

    async closeAll() {
      await Promise.all(Array.from(sessions.values()).map((s) => destroy(s)))
    },

    async disposeAll() {
      await Promise.all(Array.from(sessions.values()).map((s) => destroy(s)))
    }
  }
}
