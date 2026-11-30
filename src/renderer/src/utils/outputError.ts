/**
 * 判断终端输出里有没有「明确的失败信号」。
 *
 * 用途只有一个:给「问 AI」按钮点一个小圆点,提示这段输出值得看一眼。
 * 所以规则刻意保守 —— 宁可漏报也不要把普通日志点亮成"出错了":
 * 只认这些几乎不会出现在正常输出里的字样,不认单独的 "error" / "failed"(
 * 很多程序在正常流程里也会打印它们,角标一旦常亮就等于没有)。
 */
const OUTPUT_ERROR_PATTERN =
  /(command not found|No such file or directory|Permission denied|Operation not permitted|Traceback \(most recent call last\)|\bfatal:|\bpanic:)/i

export function looksLikeError(chunk: string): boolean {
  return OUTPUT_ERROR_PATTERN.test(chunk)
}
