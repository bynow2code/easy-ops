import { useMemo } from 'react'
import { create } from 'zustand'
import { isLanguagePreference, resolveLocale, type LanguagePreference, type ResolvedLocale } from '../../../shared/locale'
import { en, zh, type MessageKey } from './messages'

export const LOCALE_CACHE_KEY = 'scriptman-locale'
/** 旧版 EasyOps 写入的语言缓存键,仅作首次读取回退 */
const LEGACY_LOCALE_CACHE_KEY = 'easyops-locale'

export type TFunction = (key: MessageKey, vars?: Record<string, string | number>) => string

function makeT(locale: ResolvedLocale): TFunction {
  const dict = locale === 'en' ? en : zh
  return (key, vars) => {
    const template: string = dict[key]
    if (!vars) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      vars[name] !== undefined ? String(vars[name]) : match
    )
  }
}

interface I18nState {
  language: LanguagePreference
  systemLocale?: string
  locale: ResolvedLocale
}

export const useI18nStore = create<I18nState>(() => ({
  // 默认 auto 跟随系统 locale:中文系统中文、非中文/C locale 英文;未拿到系统 locale 前兜底英文
  language: 'auto',
  systemLocale: undefined,
  locale: 'en'
}))

/** React 组件内使用:订阅 locale 变化自动重渲染,返回稳定的 t 函数 */
export function useT(): TFunction {
  const locale = useI18nStore((s) => s.locale)
  return useMemo(() => makeT(locale), [locale])
}

/** 非 React 组件/回调内取一次当前语言的文案 */
export function tNow(key: MessageKey, vars?: Record<string, string | number>): string {
  return makeT(useI18nStore.getState().locale)(key, vars)
}

/** 启动首帧前用上次解析出的 locale 预填(减少英文界面闪一下中文的概率) */
export function hydrateLocaleFromCache(): void {
  try {
    const cached = window.localStorage.getItem(LOCALE_CACHE_KEY) ?? window.localStorage.getItem(LEGACY_LOCALE_CACHE_KEY)
    if (cached === 'zh' || cached === 'en') useI18nStore.setState({ locale: cached })
  } catch {
    // localStorage 不可用不影响使用
  }
}

/** 应用一个明确的语言偏好(立即生效并写缓存);systemLocale 省略时用已知的系统 locale */
export function applyLanguage(preference: LanguagePreference, systemLocale?: string): ResolvedLocale {
  const prev = useI18nStore.getState()
  const effectiveSystem = systemLocale ?? prev.systemLocale
  const locale = resolveLocale(preference, effectiveSystem)
  useI18nStore.setState({ language: preference, systemLocale: effectiveSystem, locale })
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
  }
  try {
    window.localStorage.setItem(LOCALE_CACHE_KEY, locale)
  } catch {
    // ignore
  }
  return locale
}

/**
 * 从主进程拉取语言设置与系统 locale 并同步到渲染层。
 * 防御式读取:测试里 settings.get / app.info 可能返回不含 language/locale 的部分 mock,此时保持原样。
 */
export async function syncLanguageFromSettings(): Promise<void> {
  try {
    const settings = await window.api.settings.get()
    let systemLocale: string | undefined
    try {
      const info = (await window.api.app.info()) as { locale?: unknown } | undefined
      if (typeof info?.locale === 'string' && info.locale.trim().length > 0) systemLocale = info.locale.trim()
    } catch {
      // info 读取失败不影响已有 systemLocale
    }
    // 设置里显式给了合法 language 就用它;部分测试桩没返回该字段时保持 store 当前语言设置
    const pref: LanguagePreference = isLanguagePreference(settings.language)
      ? settings.language
      : useI18nStore.getState().language
    applyLanguage(pref, systemLocale)
  } catch {
    // settings 读取失败保持当前语言
  }
}
