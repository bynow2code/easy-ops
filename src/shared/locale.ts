export type LanguagePreference = 'auto' | 'zh' | 'en'
export type ResolvedLocale = 'zh' | 'en'

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === 'auto' || value === 'zh' || value === 'en'
}

/**
 * 中文 locale 判定:zh / zh-CN / zh_CN.UTF-8 / zh-Hant 都算;
 * C、POSIX、空值一律不算中文(外部目录 AppImageHub 测试跑在 C locale,要求回退英文)。
 */
export function isChineseLocale(localeTag: string | null | undefined): boolean {
  if (!localeTag) return false
  return /^zh(?:[-_]|$)/i.test(localeTag.trim())
}

/**
 * 解析界面最终语言:
 * - 显式 zh / en 直接用;
 * - auto 时按系统 locale:中文环境中文,其余(含 C / POSIX)英文。
 * - auto 且系统 locale 完全未知时同样回落英文(默认语言是英文)。
 */
export function resolveLocale(
  preference: LanguagePreference | undefined,
  systemLocale?: string | null
): ResolvedLocale {
  if (preference === 'zh') return 'zh'
  if (preference === 'auto') {
    if (systemLocale && systemLocale.trim().length > 0) {
      return isChineseLocale(systemLocale) ? 'zh' : 'en'
    }
    return 'en'
  }
  // 'en' 或 undefined(未指定语言 = 默认英文)
  return 'en'
}
