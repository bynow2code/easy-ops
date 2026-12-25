import type { WebPanelSite } from './webPanel'
import type { LanguagePreference, ResolvedLocale } from './locale'

export interface Script {
  id: string
  name: string
  content: string
  groupId: string | null
  shellId: string | null
  order: number
  createdAt: string
  updatedAt: string
}

export interface Group {
  id: string
  name: string
  order: number
  /** 父目录 id;null = 顶层。旧数据读取时 normalize 为 null */
  parentId: string | null
  createdAt: string
}

export interface CustomShell {
  id: string
  name: string
  path: string
}

export interface ShellInfo {
  id: string
  name: string
  path: string
  args: string[]
  version?: string
  source: 'detected' | 'custom'
}

export type ThemeMode = 'light' | 'dark' | 'system'

export interface Settings {
  theme: ThemeMode
  /** 界面语言:auto 跟随系统 locale(中文环境中文、其余回退英文),也可强制 zh/en */
  language: LanguagePreference
  shellId: string | null
  customShells: CustomShell[]
  checkUpdateOnLaunch: boolean
  /** 左半(脚本区)占工作区宽度的百分比,可拖动中间那条分割条调整 */
  mainSplitRatio: number
  /** 左半内部:脚本列表占左半高度的百分比,可拖动上下那条分割条调整 */
  detailSplitRatio: number
  /** 侧栏目录折叠状态(分组 id 集合)。设备本地 UI 状态:不随导入/导出迁移 */
  collapsedGroupIds: string[]
  /** 网页面板的站点列表;首启为预设站点,用户可增删改 */
  webPanelSites: WebPanelSite[]
  /** 当前选中的站点 id;不在列表里时由 resolveWebPanelSite 回落首项 */
  webPanelSiteId: string
  /** 网页面板是否展开。设备本地 UI 状态:导入配置后统一收起 */
  webPanelOpen: boolean
  /** 展开时网页面板占终端列高度的百分比 */
  webPanelRatio: number
}

export const SCRIPT_NAME_MAX = 30

/** 分栏比例的合法区间:留够下限,免得把某一侧拖到看不见 */
export const SPLIT_RATIO_MIN = 25
export const SPLIT_RATIO_MAX = 75
export const DEFAULT_MAIN_SPLIT_RATIO = 50
export const DEFAULT_DETAIL_SPLIT_RATIO = 60

/**
 * 把任意输入夹成分栏比例:非有限数字(空、null、字符串、NaN)一律回落默认值。
 * 落盘、导入、拖动的三个入口都过这一道,界面上拿到的永远是区间内的数。
 */
export function clampSplitRatio(value: unknown, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, n))
}

export const GROUP_NAME_MAX = 15

export interface ValidationResult {
  ok: boolean
  message?: string
}

export function validateScriptName(name: unknown, locale: ResolvedLocale = 'zh'): ValidationResult {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return { ok: false, message: locale === 'en' ? 'Script name is required' : '脚本名称不能为空' }
  }
  if (Array.from(name).length > SCRIPT_NAME_MAX) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? `Script name cannot exceed ${SCRIPT_NAME_MAX} characters`
          : `脚本名称不能超过 ${SCRIPT_NAME_MAX} 个字符`
    }
  }
  return { ok: true }
}

export function validateGroupName(name: unknown, locale: ResolvedLocale = 'zh'): ValidationResult {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return { ok: false, message: locale === 'en' ? 'Group name is required' : '分组名称不能为空' }
  }
  if (Array.from(name).length > GROUP_NAME_MAX) {
    return {
      ok: false,
      message:
        locale === 'en'
          ? `Group name cannot exceed ${GROUP_NAME_MAX} characters`
          : `分组名称不能超过 ${GROUP_NAME_MAX} 个字符`
    }
  }
  return { ok: true }
}

/**
 * 内容校验:只要求是字符串。
 * 内容现在在内容面板里编辑,新建/导入时为空是合法状态(先建后写)。
 */
export function validateScriptContent(content: unknown, locale: ResolvedLocale = 'zh'): ValidationResult {
  if (typeof content !== 'string') {
    return {
      ok: false,
      message: locale === 'en' ? 'Script content must be a string' : '脚本内容必须是字符串'
    }
  }
  return { ok: true }
}
