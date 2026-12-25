/**
 * 把终端上下文打包成一段能直接粘进 AI 对话的文本。
 *
 * 纯函数,不碰 DOM、不碰 IPC —— 模板和截断规则最容易因为后续微调而回归,
 * 独立出来才测得动。真正的取值(读 xterm 缓冲、拿脚本内容)在调用方。
 */

/** xterm 缓冲的最小结构:只用到这几项,不必把整个 Terminal 类型拖进来 */
export interface TerminalBufferLike {
  buffer: {
    active: {
      length: number
      getLine(index: number): { translateToString(trimRight?: boolean): string } | undefined
    }
  }
}

/**
 * 默认只带最近 200 行。
 * 再多也塞不进对话窗口,而且真正的报错往往在末尾 —— 带得越多,有效信息占比越低。
 */
export const DEFAULT_CONTEXT_LINES = 200

/** 把围栏长度算成比内容里最长的反引号串还长一档,避免内容里的 ``` 提前闭合代码块 */
function fence(content: string): string {
  const runs = content.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const mark = '`'.repeat(Math.max(3, longest + 1))
  return `${mark}\n${content}\n${mark}`
}

/**
 * 读终端可见缓冲区(含 scrollback)的最后 maxLines 行。
 * 首尾空行一律去掉:刚开的终端下半屏全是空行,带进 prompt 只是白占长度。
 */
export function readTerminalBuffer(term: TerminalBufferLike, maxLines = DEFAULT_CONTEXT_LINES): string {
  const buffer = term.buffer.active
  const start = Math.max(0, buffer.length - maxLines)
  const lines: string[] = []

  for (let i = start; i < buffer.length; i += 1) {
    const line = buffer.getLine(i)
    // translateToString(true) 会裁掉行尾补齐的空格;行不存在(缓冲正在收缩)时补空串占位
    lines.push(line ? line.translateToString(true) : '')
  }

  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()

  return lines.join('\n')
}

export interface AiContextInput {
  /** 脚本名(取脚本本体的 name,不是终端卡片标题) */
  scriptName?: string
  scriptContent?: string
  /** 终端卡片标题:脚本被重命名/多次执行时,它是唯一能区分是哪个终端的线索 */
  terminalTitle?: string
  output: string
}

export function buildAiPrompt(input: AiContextInput, locale: 'zh' | 'en' = 'zh'): string {
  const blocks: string[] = [
    locale === 'en'
      ? 'I ran into an issue in my terminal. Please analyze the cause and give me fix steps I can run directly.'
      : '我在终端里遇到了问题,请帮我分析原因,并给出可以直接执行的修复步骤。'
  ]

  const env: string[] = []
  const labelTerminal = locale === 'en' ? 'Terminal' : '终端'
  const labelScript = locale === 'en' ? 'Script' : '脚本'
  if (input.terminalTitle) env.push(locale === 'en' ? `- ${labelTerminal}: ${input.terminalTitle}` : `- ${labelTerminal}:${input.terminalTitle}`)
  if (input.scriptName) env.push(locale === 'en' ? `- ${labelScript}: ${input.scriptName}` : `- ${labelScript}:${input.scriptName}`)
  if (env.length > 0) blocks.push(locale === 'en' ? `## Environment\n${env.join('\n')}` : `【环境】\n${env.join('\n')}`)

  const script = input.scriptContent ?? ''
  if (script.trim().length > 0) {
    blocks.push(locale === 'en' ? `## Script content\n${fence(script)}` : `【脚本内容】\n${fence(script)}`)
  }

  const output = input.output.trim()
  blocks.push(
    locale === 'en'
      ? output.length > 0
        ? `## Recent terminal output\n${fence(output)}`
        : '## Recent terminal output\n(No output in this terminal yet)'
      : output.length > 0
        ? `【终端最近输出】\n${fence(output)}`
        : '【终端最近输出】\n(这个终端还没有输出)'
  )

  return blocks.join('\n\n')
}
