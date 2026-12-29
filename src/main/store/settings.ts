import {
  DEFAULT_DETAIL_SPLIT_RATIO,
  DEFAULT_MAIN_SPLIT_RATIO,
  clampSplitRatio,
  type Settings,
  type ThemeMode
} from '../../shared/types'
import {
  DEFAULT_WEB_PANEL_RATIO,
  defaultWebPanelSites,
  dropLegacyPresetSites,
  migrateWebPanelPresetNames,
  normalizeWebPanelSites,
  resolveWebPanelSite
} from '../../shared/webPanel'
import { isLanguagePreference, type ResolvedLocale } from '../../shared/locale'
import { mt } from '../i18n'
import type { Persistence } from './persistence'

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  language: 'auto',
  shellId: null,
  customShells: [],
  checkUpdateOnLaunch: true,
  mainSplitRatio: DEFAULT_MAIN_SPLIT_RATIO,
  detailSplitRatio: DEFAULT_DETAIL_SPLIT_RATIO,
  collapsedGroupIds: [],
  webPanelSites: defaultWebPanelSites(),
  webPanelSiteId: 'deepseek',
  webPanelOpen: false,
  webPanelRatio: DEFAULT_WEB_PANEL_RATIO
}

const THEMES: ThemeMode[] = ['light', 'dark', 'system']

/**
 * 折叠目录 id 的唯一清洗关卡:非数组回落 [],数组内只留非空字符串并去重。
 * 读盘与写盘(update patch)两路共用 —— 读盘侧不设防的话,手改 JSON 的脏值会
 * 穿透缓存,并被之后任意一次不涉及该字段的 update 原样固化回磁盘。
 * electron-store 的 read 是 `as T` 强转,类型标注不代表运行时干净,必须做运行时防御。
 */
function sanitizeCollapsedIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
}

/** 数组型设置对外只给副本:调用方 push/splice 改不到内部 cache */
function snapshot(settings: Settings): Settings {
  return {
    ...settings,
    customShells: Array.isArray(settings.customShells) ? settings.customShells.map((s) => ({ ...s })) : [],
    collapsedGroupIds: [...settings.collapsedGroupIds],
    webPanelSites: settings.webPanelSites.map((site) => ({ ...site }))
  }
}

/**
 * 网页面板四个字段的清洗。
 * 站点列表缺失(= 旧版本 settings.json 没有这个字段)才回落到预设;
 * 明确存成空数组视为「用户把站点都删了」,要尊重,不能偷偷塞回预设。
 */
function sanitizeWebPanelFields(
  source: Partial<Settings>
): Pick<Settings, 'webPanelSites' | 'webPanelSiteId' | 'webPanelOpen' | 'webPanelRatio'> {
  const sites = Array.isArray(source.webPanelSites)
    ? migrateWebPanelPresetNames(dropLegacyPresetSites(normalizeWebPanelSites(source.webPanelSites)))
    : defaultWebPanelSites()
  return {
    webPanelSites: sites,
    // 选中项可能已被删:统一走 resolve 校正,避免界面拿到一个不存在的 id 却显示空态
    webPanelSiteId: resolveWebPanelSite(sites, typeof source.webPanelSiteId === 'string' ? source.webPanelSiteId : '')?.id ?? '',
    webPanelOpen: source.webPanelOpen === true,
    webPanelRatio: clampSplitRatio(source.webPanelRatio, DEFAULT_WEB_PANEL_RATIO)
  }
}

export interface SettingsStore {
  get: () => Settings
  update: (patch: Partial<Settings>) => Settings
}

export function createSettingsStore(
  persistence: Persistence<Settings>,
  options?: { getLocale?: () => ResolvedLocale }
): SettingsStore {
  const loc = (): ResolvedLocale => options?.getLocale?.() ?? 'zh'
  const persisted = persistence.read()
  // 读盘即清洗:cache 里永远是干净的 Settings(见 sanitizeCollapsedIds 注释)
  let cache: Settings = {
    ...DEFAULT_SETTINGS,
    ...persisted,
    language: isLanguagePreference(persisted.language) ? persisted.language : 'auto',
    collapsedGroupIds: sanitizeCollapsedIds(persisted.collapsedGroupIds),
    ...sanitizeWebPanelFields(persisted)
  }

  return {
    get() {
      return snapshot(cache)
    },

    update(patch) {
      const next: Settings = { ...cache }

      if (patch.theme !== undefined) {
        if (!THEMES.includes(patch.theme)) throw new Error(mt('settings.invalidTheme', loc(), { value: String(patch.theme) }))
        next.theme = patch.theme
      }
      if (patch.language !== undefined) {
        if (!isLanguagePreference(patch.language)) throw new Error(mt('settings.invalidLanguage', loc(), { value: String(patch.language) }))
        next.language = patch.language
      }
      if (patch.shellId !== undefined) {
        next.shellId = typeof patch.shellId === 'string' && patch.shellId.length > 0 ? patch.shellId : null
      }
      if (patch.checkUpdateOnLaunch !== undefined) {
        next.checkUpdateOnLaunch = Boolean(patch.checkUpdateOnLaunch)
      }
      if (patch.customShells !== undefined) {
        next.customShells = Array.isArray(patch.customShells)
          ? patch.customShells
              .filter((s) => s && typeof s.id === 'string' && typeof s.path === 'string')
              .map((s) => ({ id: s.id, name: String(s.name ?? s.path), path: s.path }))
          : []
      }

      if (patch.mainSplitRatio !== undefined) {
        next.mainSplitRatio = clampSplitRatio(patch.mainSplitRatio, DEFAULT_MAIN_SPLIT_RATIO)
      }
      if (patch.detailSplitRatio !== undefined) {
        next.detailSplitRatio = clampSplitRatio(patch.detailSplitRatio, DEFAULT_DETAIL_SPLIT_RATIO)
      }
      if (patch.collapsedGroupIds !== undefined) {
        next.collapsedGroupIds = sanitizeCollapsedIds(patch.collapsedGroupIds)
      }

      if (patch.webPanelSites !== undefined) {
        next.webPanelSites = normalizeWebPanelSites(patch.webPanelSites)
      }
      // 两条路都要校正选中项:换列表(被选中的站点可能刚被删)与直接指定 id(可能指向不存在的项)
      if (patch.webPanelSites !== undefined || patch.webPanelSiteId !== undefined) {
        const wanted = typeof patch.webPanelSiteId === 'string' ? patch.webPanelSiteId : next.webPanelSiteId
        next.webPanelSiteId = next.webPanelSites.some((site) => site.id === wanted)
          ? wanted
          : (next.webPanelSites[0]?.id ?? '')
      }
      if (patch.webPanelOpen !== undefined) {
        next.webPanelOpen = Boolean(patch.webPanelOpen)
      }
      if (patch.webPanelRatio !== undefined) {
        next.webPanelRatio = clampSplitRatio(patch.webPanelRatio, DEFAULT_WEB_PANEL_RATIO)
      }

      // 先落盘成功再改内存 cache:写盘抛错时内存保持上次已落盘的值,不被后续成功写入顺带固化
      persistence.write(next)
      cache = next
      return snapshot(next)
    }
  }
}
