import type { ShellInfo } from '../../shared/types'
import type { ResolvedLocale } from '../../shared/locale'
import { mt } from '../i18n'

export interface ShellResolverDeps {
  /** 检测到的系统 shell 列表 */
  detect: () => Promise<ShellInfo[]>
  /** 用户在设置中添加的自定义 shell */
  getCustomShells: () => { id: string; name: string; path: string }[]
  /** 设置中的默认 shell id */
  getPreferredShellId: () => string | null
  /** 错误提示语言;默认中文,生产由 IPC 层注入当前界面语言 */
  getLocale?: () => ResolvedLocale
}

/**
 * 解析脚本执行要用的 shell。
 * 解析优先级:脚本指定的 shellId > 设置中的首选 shell > 第一个检测到的 shell。
 * 指定的 id 无法解析时显式报错,绝不静默 fallback 到别的 shell。
 */
export function createShellResolver(
  deps: ShellResolverDeps
): (scriptShellId: string | null) => Promise<ShellInfo> {
  const getLocale = deps.getLocale ?? (() => 'zh' as const)
  return async (scriptShellId) => {
    const wanted = scriptShellId ?? deps.getPreferredShellId()

    // 自定义 shell 路径就在设置里,先查它:命中就不必拉起全量系统 shell 探测
    if (wanted) {
      const custom = deps.getCustomShells().find((s) => s.id === wanted)
      if (custom) {
        return { id: custom.id, name: custom.name, path: custom.path, args: ['-i'], source: 'custom' }
      }
    }

    const shells = await deps.detect()
    const found = wanted ? shells.find((s) => s.id === wanted) : undefined
    if (found) return found

    if (wanted) {
      throw new Error(mt('shell.notFoundForScript', getLocale(), { id: wanted }))
    }

    const fallback = shells[0]
    if (!fallback) throw new Error(mt('shell.noneDetected', getLocale()))
    return fallback
  }
}
