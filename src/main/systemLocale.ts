import { app } from 'electron'
import { resolveLocale, type LanguagePreference, type ResolvedLocale } from '../shared/locale'

/**
 * 取系统 locale 标签:
 * 优先读 POSIX 的 LC_ALL / LC_MESSAGES / LANGUAGE / LANG(显式 C / en_US / zh_CN 都直接算数,
 * 与 AppImageHub 等外部工具按 LANG/LC_* 预期的行为一致);都没设时回落 Electron app.getLocale()。
 * 本模块只被主进程入口/IPC 层调用,纯数据模块不 import 它,避免单测依赖 electron。
 */
export function systemLocaleTag(): string {
  const fromEnv = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANGUAGE || process.env.LANG
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim()
  try {
    return app.getLocale() || 'en-US'
  } catch {
    return 'en-US'
  }
}

export function resolveAppLocale(preference: LanguagePreference | undefined): ResolvedLocale {
  return resolveLocale(preference, systemLocaleTag())
}
