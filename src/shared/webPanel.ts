/**
 * 网页面板(内嵌浏览器)的站点模型与校验规则。
 *
 * 放在 shared 而不是渲染层:主进程的设置清洗、配置导入过滤必须用同一套规则,
 * 否则手改 settings.json 的脏数据会穿过缓存,再被之后任意一次不相关的 update
 * 原样固化回磁盘(electron-store 的 read 是 `as T` 强转,类型标注不代表运行时干净)。
 */

export interface WebPanelSite {
  /**
   * 站点标识。两处依赖它,落盘后不要再改:
   * ① 拼进 persist 分区名 —— 改了等于换一个全新的登录态,用户得重新登录;
   * ② 作为下拉菜单与 webview 的 key。
   * 因为会进分区名(最终落到磁盘目录),只允许小写字母/数字/连字符。
   */
  id: string
  name: string
  url: string
}

export const WEB_PANEL_SITE_NAME_MAX = 20

/** 自定义站点上限:面板是拿来切几个常用站点的,不是书签管理器 */
export const WEB_PANEL_SITES_MAX = 16

/** 展开时面板占终端列高度的默认百分比(与 mainSplitRatio 同一套区间语义) */
export const DEFAULT_WEB_PANEL_RATIO = 45

/**
 * 网页内容区的最小高度(px)。
 * 通用分栏下限是 25%,矮窗口里 25% 只有一百多像素,扣掉 38px 头部后
 * AI 站点的输入框几乎占满整块,消息列表看着就是「不能滚动」。
 * 240px 保证输入框之外还留得出可滚的消息区。
 */
export const WEB_PANEL_MIN_CONTENT_HEIGHT = 240

/**
 * 首次启动的预设站点。
 * 内置项和自定义项走完全相同的增删改链路 —— 用户把某个不用的删掉也合法,
 * 所以它们只是默认值,不是"不可删除的固定项".
 * 注意:默认列表本身只影响全新的配置;已落盘的旧默认名由下方的 migrateWebPanelPresetNames
 * 在读盘/导入时迁移(只改从未改名的预设名,不删用户站点)。
 */
export const WEB_PANEL_PRESET_SITES: readonly WebPanelSite[] = [
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { id: 'doubao', name: 'Doubao', url: 'https://www.doubao.com/chat/' }
]

/** 预设站点的副本:常量数组对外只读,调用方拿到的是新对象,改不到源数据 */
export function defaultWebPanelSites(): WebPanelSite[] {
  return WEB_PANEL_PRESET_SITES.map((site) => ({ ...site }))
}

/**
 * 预设展示名迁移:把旧版内置预设名「豆包」统一迁移为英文 `Doubao`。
 * 只在读盘与配置导入路径调用(不放写盘路径),用户自己改过的名字(如「我的豆包」)保持不动。
 */
export function migrateWebPanelPresetNames(sites: WebPanelSite[]): WebPanelSite[] {
  return sites.map((site) =>
    site.id === 'doubao' && site.name === '豆包' ? { ...site, name: 'Doubao' } : site
  )
}

/**
 * 旧版本预设置信(id + url 双匹配)。
 * 网页面板首版把 Kimi、通义千问 也放进了默认列表,后来收敛成 DeepSeek + 豆包。
 * 已经落盘的配置里会留着这两条,读盘/导入时按下面的快照清掉 ——
 * **必须 url 也一致才算残留**:用户自己加的站点(哪怕 id 撞车)一律不动。
 */
const LEGACY_PRESET_SITES: ReadonlyArray<{ id: string; url: string }> = [
  { id: 'kimi', url: 'https://www.kimi.com/' },
  { id: 'qianwen', url: 'https://www.qianwen.com/' }
]

/**
 * 剔除旧预设残留。幂等:清完之后再跑多少次都不会误伤。
 * 只在「读盘 / 配置导入」路径调用,不要放进写盘路径 ——
 * 否则用户哪天手动把某个站点加回来,会被立刻删掉。
 */
export function dropLegacyPresetSites(sites: WebPanelSite[]): WebPanelSite[] {
  return sites.filter(
    (site) => !LEGACY_PRESET_SITES.some((legacy) => legacy.id === site.id && legacy.url === site.url)
  )
}

/** id 会进 persist 分区名(进而进磁盘目录),字符集与长度都必须收紧 */
const SITE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/

/**
 * URL 规范化:补协议、去空白、只放行 http(s)。
 * 返回 null 表示不可用 —— 调用方据此拒绝该项,而不是塞一个半坏的值进去。
 */
export function normalizeWebPanelUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null

  // 用户习惯直接粘 "example.com":不补协议 new URL 会抛,补 https 是唯一合理猜测
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`

  let parsed: URL
  try {
    parsed = new URL(withProtocol)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.hostname.length === 0) return null
  return parsed.toString()
}

/**
 * 站点列表的唯一清洗关卡。读盘、写盘 patch、配置导入三路共用。
 * 规则:非法项直接丢弃(不整体拒绝)、id 去重、id 不得与预设冲突时也照常允许
 * —— 因为预设项同样存在用户列表里,重复 id 意味着两个站点共用同一个登录态,必须去掉后者。
 */
export function normalizeWebPanelSites(value: unknown): WebPanelSite[] {
  if (!Array.isArray(value)) return []

  const sites: WebPanelSite[] = []
  const seenIds = new Set<string>()

  for (const item of value) {
    if (sites.length >= WEB_PANEL_SITES_MAX) break
    if (!item || typeof item !== 'object') continue

    const raw = item as Partial<WebPanelSite>
    const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : ''
    if (!SITE_ID_PATTERN.test(id) || seenIds.has(id)) continue

    const url = normalizeWebPanelUrl(raw.url)
    if (!url) continue

    // 按码位截断:slice 按 UTF-16 切会把中文/emoji 切成半个代理对
    const rawName = typeof raw.name === 'string' ? Array.from(raw.name.trim()) : []
    const name = rawName.slice(0, WEB_PANEL_SITE_NAME_MAX).join('')

    seenIds.add(id)
    sites.push({ id, name: name.length > 0 ? name : id, url })
  }

  return sites
}

/**
 * 解析当前生效站点:选中的 id 已不在列表里(被删、配置从别机导入)时回落首项。
 * 列表为空返回 null —— 面板显示空态引导,而不是崩一个 undefined.url。
 */
export function resolveWebPanelSite(sites: WebPanelSite[], siteId: string): WebPanelSite | null {
  return sites.find((site) => site.id === siteId) ?? sites[0] ?? null
}

/**
 * 每个站点一个独立的持久化分区:登录态互不打扰,退出应用后仍然有效。
 * 前缀带应用名,避免用户哪天同时开两个 Electron 应用时分区名撞车。
 */
export function webPanelPartition(siteId: string): string {
  return `persist:scriptman-web-${siteId}`
}

/** 新增站点的 id:时间戳 + 随机后缀,足够避开同毫秒连点两次 */
export function createWebPanelSiteId(): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `s${Date.now().toString(36)}${rand}`
}
