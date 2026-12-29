import { useEffect, type MutableRefObject } from 'react'

/**
 * 设置防抖 300ms 落盘(布局比例 / 网页面板开合与比例 / 折叠集合共用):
 * 未就绪或快照与已落盘基线相同时不写;写成功才推进基线,失败留痕等下次变化重试。
 * 调用方负责维护各自设置字段的 load 与 lastWrittenRef 初值(三处读失败降级策略不同,不强行合并)。
 */
export function useDebouncedSettingWrite(
  ready: boolean,
  snapshot: string,
  write: () => Promise<unknown>,
  baselineRef: MutableRefObject<string | null>,
  errorLabel: string
): void {
  useEffect(() => {
    if (!ready || snapshot === baselineRef.current) return
    const timer = setTimeout(() => {
      write()
        .then(() => {
          baselineRef.current = snapshot
        })
        .catch((err: unknown) => {
          console.error(errorLabel, err)
        })
    }, 300)
    return () => clearTimeout(timer)
    // write 闭包由 snapshot 对应的状态拼成,只随 snapshot 变化即可;baselineRef 为稳定 ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, snapshot])
}
