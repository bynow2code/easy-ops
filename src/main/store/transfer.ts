import {
  DEFAULT_DETAIL_SPLIT_RATIO,
  DEFAULT_MAIN_SPLIT_RATIO,
  clampSplitRatio,
  validateGroupName,
  validateScriptContent,
  validateScriptName
} from '../../shared/types'
import type { CustomShell, Group, Script, Settings } from '../../shared/types'
import { isLanguagePreference, type ResolvedLocale } from '../../shared/locale'
import { mt, type MainMessageKey } from '../i18n'
import {
  DEFAULT_WEB_PANEL_RATIO,
  defaultWebPanelSites,
  dropLegacyPresetSites,
  migrateWebPanelPresetNames,
  normalizeWebPanelSites,
  resolveWebPanelSite
} from '../../shared/webPanel'

export const EXIT_MARKER_TYPE = 'easyops-config'
export const EXPORT_VERSION = 2

export interface ExportPayload {
  type: typeof EXIT_MARKER_TYPE
  version: typeof EXPORT_VERSION
  exportedAt: string
  scripts: Script[]
  groups: Group[]
  settings: Settings
}

export function buildExportPayload(scripts: Script[], groups: Group[], settings: Settings): ExportPayload {
  return {
    type: EXIT_MARKER_TYPE,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    scripts,
    groups,
    settings
  }
}

export type ParseResult =
  | { ok: true; payload: ExportPayload }
  | { ok: false; reason: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseImport(raw: string, locale: ResolvedLocale = 'zh'): ParseResult {
  const msg = (key: MainMessageKey, vars?: Record<string, string | number>): string => mt(key, locale, vars)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: msg('transfer.badJson') }
  }

  // 旧版(v0.7.x)的两种落盘形态:裸脚本数组、带 easyops-scripts-config 标记的对象。
  // 迁移能力已移除,但这里必须认出来并给一句明确的话 —— 否则用户拿着旧文件只会看到
  // 「文件结构无法识别」,以为是文件坏了或自己导错了
  if (Array.isArray(parsed)) {
    return { ok: false, reason: msg('transfer.legacyVersion') }
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: msg('transfer.badStructure') }
  }

  if (parsed.type === 'easyops-scripts-config') {
    return { ok: false, reason: msg('transfer.legacyVersion') }
  }

  if (parsed.type === EXIT_MARKER_TYPE) {
    const scripts = parsed.scripts
    const groups = parsed.groups
    if (!Array.isArray(scripts) || !Array.isArray(groups)) {
      return { ok: false, reason: msg('transfer.missingArrays') }
    }

    const seenScriptIds = new Set<string>()
    for (const script of scripts) {
      if (!isPlainObject(script)) return { ok: false, reason: msg('transfer.badScriptRecord') }
      const nameCheck = validateScriptName(script.name, locale)
      if (!nameCheck.ok) return { ok: false, reason: msg('transfer.badScriptName', { message: nameCheck.message ?? '' }) }
      const contentCheck = validateScriptContent(script.content, locale)
      if (!contentCheck.ok) return { ok: false, reason: msg('transfer.badScriptContent', { message: contentCheck.message ?? '' }) }
      if (typeof script.id !== 'string' || script.id.length === 0) {
        return { ok: false, reason: msg('transfer.missingScriptId') }
      }
      if (!Number.isFinite(script.order)) {
        return { ok: false, reason: msg('transfer.badScriptOrder', { name: String(script.name) }) }
      }
      if (seenScriptIds.has(script.id)) {
        return { ok: false, reason: msg('transfer.dupScriptId', { id: String(script.id) }) }
      }
      seenScriptIds.add(script.id)
    }

    const seenGroupIds = new Set<string>()
    for (const group of groups) {
      if (!isPlainObject(group)) return { ok: false, reason: msg('transfer.badGroupRecord') }
      const nameCheck = validateGroupName(group.name, locale)
      if (!nameCheck.ok) return { ok: false, reason: msg('transfer.badGroupName', { message: nameCheck.message ?? '' }) }
      if (typeof group.id !== 'string' || group.id.length === 0) {
        return { ok: false, reason: msg('transfer.missingGroupId') }
      }
      if (!Number.isFinite(group.order)) {
        return { ok: false, reason: msg('transfer.badGroupOrder', { name: String(group.name) }) }
      }
      if (seenGroupIds.has(group.id)) {
        return { ok: false, reason: msg('transfer.dupGroupId', { id: String(group.id) }) }
      }
      seenGroupIds.add(group.id)
    }

    const rawSettings = isPlainObject(parsed.settings) ? parsed.settings : {}

    return {
      ok: true,
      payload: {
        type: EXIT_MARKER_TYPE,
        version: EXPORT_VERSION,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
        scripts: scripts as Script[],
        groups: groups as Group[],
        settings: rawSettings as unknown as Settings
      }
    }
  }

  return { ok: false, reason: msg('transfer.badMarker') }
}

export interface PortableSettingsContext {
  exists: (filePath: string) => boolean
  knownShellIds: string[]
}

export function filterPortableSettings(
  incoming: Settings,
  ctx: PortableSettingsContext,
  locale: ResolvedLocale = 'zh'
): { settings: Settings; warnings: string[] } {
  const warnings: string[] = []

  const source = incoming ?? ({} as Settings)

  const customShells: CustomShell[] = Array.isArray(source.customShells)
    ? source.customShells.filter((shell) => {
        if (!shell || typeof shell.path !== 'string') return false
        if (!ctx.exists(shell.path)) {
          warnings.push(mt('transfer.missingShellPath', locale, { path: shell.path }))
          return false
        }
        return true
      })
    : []

  let shellId: string | null = source.shellId ?? null
  if (shellId && !ctx.knownShellIds.includes(shellId)) {
    warnings.push(mt('transfer.unavailableShellId', locale, { id: shellId }))
    shellId = null
  }

  // 站点列表跟着配置走(换机器后不用重新加),但脏 URL 一律丢弃;
  // 字段缺失 = 旧版本导出的文件,回落到预设;明确是空数组则尊重「来源机器把站点删光了」
  const webPanelSites = Array.isArray(source.webPanelSites)
    ? migrateWebPanelPresetNames(dropLegacyPresetSites(normalizeWebPanelSites(source.webPanelSites)))
    : defaultWebPanelSites()
  const webPanelSite = resolveWebPanelSite(webPanelSites, source.webPanelSiteId ?? '')

  return {
    settings: {
      theme: source.theme === 'light' || source.theme === 'dark' || source.theme === 'system' ? source.theme : 'system',
      language: isLanguagePreference(source.language) ? source.language : 'auto',
      shellId,
      customShells,
      // 字段缺失(旧版本导出的配置没有它)回落到默认打开,与 DEFAULT_SETTINGS 对齐;
      // 用 Boolean(undefined) 会把「没设置过」误判成「明确关闭」
      checkUpdateOnLaunch: source.checkUpdateOnLaunch === undefined ? true : Boolean(source.checkUpdateOnLaunch),
      // 分栏比例跟着配置走:备份恢复时能保住布局。越界的值一律夹紧到合法区间
      mainSplitRatio: clampSplitRatio(source.mainSplitRatio, DEFAULT_MAIN_SPLIT_RATIO),
      detailSplitRatio: clampSplitRatio(source.detailSplitRatio, DEFAULT_DETAIL_SPLIT_RATIO),
      // 折叠状态是设备本地 UI 状态:不随配置迁移。导入后目录集合已整体替换,
      // 来源机器的折叠 id 在本机也基本失效,统一重置为全展开
      collapsedGroupIds: [],
      webPanelSites,
      webPanelSiteId: webPanelSite?.id ?? '',
      // 面板开合同样是设备本地 UI 状态:导入后收起,免得新机器一打开就被网页顶掉终端空间
      webPanelOpen: false,
      webPanelRatio: clampSplitRatio(source.webPanelRatio, DEFAULT_WEB_PANEL_RATIO)
    },
    warnings
  }
}
