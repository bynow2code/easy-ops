import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONTEXT_LINES,
  buildAiPrompt,
  readTerminalBuffer,
  type TerminalBufferLike
} from '../../src/renderer/src/utils/aiContext'

function makeTerm(lines: string[]): TerminalBufferLike {
  return {
    buffer: {
      active: {
        length: lines.length,
        getLine: (index: number) => {
          const text = lines[index]
          return text === undefined ? undefined : { translateToString: () => text }
        }
      }
    }
  }
}

describe('readTerminalBuffer', () => {
  it('行数不足上限时全取', () => {
    expect(readTerminalBuffer(makeTerm(['a', 'b', 'c']))).toBe('a\nb\nc')
  })

  it('只取最后 maxLines 行', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line${i}`)
    expect(readTerminalBuffer(makeTerm(lines), 3)).toBe('line7\nline8\nline9')
  })

  it('去掉首尾空行', () => {
    expect(readTerminalBuffer(makeTerm(['', '  ', 'ok', '', '   ']))).toBe('ok')
  })

  it('中间的空行保留(可能是输出的一部分)', () => {
    expect(readTerminalBuffer(makeTerm(['a', '', 'b']))).toBe('a\n\nb')
  })

  it('缓冲正在收缩、行拿不到时用空串占位而不是抛错', () => {
    expect(readTerminalBuffer(makeTerm(['a', undefined as unknown as string, 'c']))).toBe('a\n\nc')
  })

  it('全空缓冲返回空串', () => {
    expect(readTerminalBuffer(makeTerm(['', '']))).toBe('')
    expect(readTerminalBuffer(makeTerm([]))).toBe('')
  })

  it('默认上限是 200 行', () => {
    expect(DEFAULT_CONTEXT_LINES).toBe(200)
  })
})

describe('buildAiPrompt', () => {
  it('默认带上任务描述与两段上下文', () => {
    const prompt = buildAiPrompt({
      scriptName: 'deploy',
      scriptContent: 'npm run build',
      terminalTitle: 'deploy #1',
      output: 'error: permission denied'
    })

    expect(prompt).toContain('请帮我分析原因')
    expect(prompt).toContain('- 终端:deploy #1')
    expect(prompt).toContain('- 脚本:deploy')
    expect(prompt).toContain('npm run build')
    expect(prompt).toContain('error: permission denied')
  })

  it('终端还没输出时给出明确的占位说明', () => {
    const prompt = buildAiPrompt({ output: '   ' })
    expect(prompt).toContain('(这个终端还没有输出)')
  })

  it('脚本内容为空时不生成空代码块', () => {
    const prompt = buildAiPrompt({ scriptContent: '   ', output: 'ok' })
    expect(prompt).not.toContain('【脚本内容】')
  })

  it('没有脚本与标题时省掉环境段', () => {
    const prompt = buildAiPrompt({ output: 'ok' })
    expect(prompt).not.toContain('【环境】')
  })

  it('内容里含三个反引号时,围栏自动加长,不会提前闭合', () => {
    const content = 'echo ```\nls'
    const prompt = buildAiPrompt({ output: content })

    expect(prompt).toContain('````')
    // 四连反引号包起来之后,原来那三个反引号就落在代码块内部,不会截断
    expect(prompt).toContain('echo ```')
  })
})
