import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WEB_PANEL_RATIO,
  WEB_PANEL_SITES_MAX,
  createWebPanelSiteId,
  defaultWebPanelSites,
  dropLegacyPresetSites,
  normalizeWebPanelSites,
  normalizeWebPanelUrl,
  resolveWebPanelSite,
  webPanelPartition,
  type WebPanelSite
} from '../../src/shared/webPanel'
import { createSettingsStore, DEFAULT_SETTINGS } from '../../src/main/store/settings'
import { filterPortableSettings } from '../../src/main/store/transfer'
import type { Settings } from '../../src/shared/types'

describe('normalizeWebPanelUrl', () => {
  it('裸域名补 https', () => {
    expect(normalizeWebPanelUrl('chat.deepseek.com')).toBe('https://chat.deepseek.com/')
  })

  it('保留显式 http', () => {
    expect(normalizeWebPanelUrl('http://192.168.1.2:8080/jenkins')).toBe('http://192.168.1.2:8080/jenkins')
  })

  it('去掉首尾空白', () => {
    expect(normalizeWebPanelUrl('  https://a.com  ')).toBe('https://a.com/')
  })

  it('拒绝非 http(s) 协议', () => {
    expect(normalizeWebPanelUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeWebPanelUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeWebPanelUrl('data:text/html,<h1>x</h1>')).toBeNull()
  })

  it('拒绝空值与解析失败的值', () => {
    expect(normalizeWebPanelUrl('')).toBeNull()
    expect(normalizeWebPanelUrl('   ')).toBeNull()
    expect(normalizeWebPanelUrl(null)).toBeNull()
    expect(normalizeWebPanelUrl(42)).toBeNull()
    expect(normalizeWebPanelUrl('https://')).toBeNull()
  })
})

describe('normalizeWebPanelSites', () => {
  const valid = { id: 'a1', name: 'A', url: 'https://a.com' }

  it('非数组回落空列表', () => {
    expect(normalizeWebPanelSites(undefined)).toEqual([])
    expect(normalizeWebPanelSites('nope')).toEqual([])
  })

  it('丢弃结构不合法的项,而不是整体拒绝', () => {
    const result = normalizeWebPanelSites([valid, null, 42, { id: 'b', url: 'https://b.com' }, { id: 'c', name: 'C' }])
    expect(result.map((s) => s.id)).toEqual(['a1', 'b'])
  })

  it('id 只放行 [a-z0-9-],含空格或以连字符开头的丢弃', () => {
    const result = normalizeWebPanelSites([
      { id: 'has space', name: 'x', url: 'https://x.com' },
      { id: '-leading', name: 'y', url: 'https://y.com' },
      { id: 'ok-1', name: 'z', url: 'https://z.com' }
    ])
    expect(result.map((s) => s.id)).toEqual(['ok-1'])
  })

  it('同一个 id 只保留第一个 —— 两个站点共用同一份登录态没有意义', () => {
    const result = normalizeWebPanelSites([
      { id: 'dup', name: 'first', url: 'https://first.com' },
      { id: 'dup', name: 'second', url: 'https://second.com' }
    ])
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe('first')
  })

  it('名称留空时用 id 兜底,不会出现无标题的站点', () => {
    const result = normalizeWebPanelSites([{ id: 'noname', name: '   ', url: 'https://a.com' }])
    expect(result[0].name).toBe('noname')
  })

  it('名称按码位截断,不切坏代理对', () => {
    const result = normalizeWebPanelSites([{ id: 'emoji', name: '😀'.repeat(30), url: 'https://a.com' }])
    expect(Array.from(result[0].name)).toHaveLength(20)
    expect(result[0].name).toBe('😀'.repeat(20))
  })

  it('超过上限的部分丢弃', () => {
    const many = Array.from({ length: WEB_PANEL_SITES_MAX + 4 }, (_, i) => ({
      id: `s${i}`,
      name: `S${i}`,
      url: `https://s${i}.com`
    }))
    expect(normalizeWebPanelSites(many)).toHaveLength(WEB_PANEL_SITES_MAX)
  })
})

describe('resolveWebPanelSite / webPanelPartition', () => {
  const sites: WebPanelSite[] = defaultWebPanelSites()

  it('命中选中项', () => {
    expect(resolveWebPanelSite(sites, 'doubao')?.id).toBe('doubao')
  })

  it('选中项已不存在时回落首项', () => {
    expect(resolveWebPanelSite(sites, 'gone')?.id).toBe(sites[0].id)
    expect(resolveWebPanelSite(sites, '')?.id).toBe(sites[0].id)
  })

  it('空列表返回 null', () => {
    expect(resolveWebPanelSite([], 'deepseek')).toBeNull()
  })

  it('每个站点一个独立持久化分区', () => {
    expect(webPanelPartition('deepseek')).toBe('persist:scriptman-web-deepseek')
  })

  it('新站点 id 合法且不重复', () => {
    const a = createWebPanelSiteId()
    const b = createWebPanelSiteId()
    expect(a).toMatch(/^s[a-z0-9]+$/)
    expect(a).not.toBe(b)
  })
})

function makeStore(over: Partial<Settings> = {}): {
  store: ReturnType<typeof createSettingsStore>
  saved: () => Settings
} {
  let saved: Settings = {
    ...DEFAULT_SETTINGS,
    webPanelSites: defaultWebPanelSites(),
    ...over
  }
  const store = createSettingsStore({
    read: () => saved,
    write: (next) => {
      saved = next
    }
  })
  return { store, saved: () => saved }
}

describe('settingsStore 网页面板字段', () => {
  it('默认带两个预设站点、收起、默认比例', () => {
    const { store } = makeStore()
    const settings = store.get()
    expect(settings.webPanelSites.map((s) => s.id)).toEqual(['deepseek', 'doubao'])
    expect(settings.webPanelSiteId).toBe('deepseek')
    expect(settings.webPanelOpen).toBe(false)
    expect(settings.webPanelRatio).toBe(DEFAULT_WEB_PANEL_RATIO)
  })

  it('旧版本 settings.json(没有该字段)回落到预设站点', () => {
    const legacy = { ...DEFAULT_SETTINGS } as Partial<Settings>
    delete legacy.webPanelSites
    const { store } = makeStore(legacy)
    expect(store.get().webPanelSites).toHaveLength(2)
  })

  it('明确存成空数组视为用户删光了站点,不偷偷塞回预设', () => {
    const { store } = makeStore({ webPanelSites: [], webPanelSiteId: 'deepseek' })
    expect(store.get().webPanelSites).toEqual([])
    expect(store.get().webPanelSiteId).toBe('')
  })

  it('读盘时清洗脏站点与越界比例', () => {
    const { store } = makeStore({
      webPanelSites: [
        { id: 'ok', name: 'OK', url: 'https://ok.com' },
        { id: 'bad id', name: 'BAD', url: 'https://bad.com' },
        { id: 'js', name: 'JS', url: 'javascript:alert(1)' }
      ] as WebPanelSite[],
      webPanelRatio: 999
    })
    expect(store.get().webPanelSites.map((s) => s.id)).toEqual(['ok'])
    expect(store.get().webPanelRatio).toBeLessThanOrEqual(75)
  })

  it('换列表后选中的站点被删,自动校正到首项', () => {
    const { store, saved } = makeStore()
    const result = store.update({ webPanelSites: [{ id: 'only', name: 'Only', url: 'https://only.com' }] })
    expect(result.webPanelSiteId).toBe('only')
    expect(saved().webPanelSiteId).toBe('only')
  })

  it('指定一个不存在的站点 id 时回落首项', () => {
    const { store } = makeStore()
    expect(store.update({ webPanelSiteId: 'nope' }).webPanelSiteId).toBe('deepseek')
  })

  it('开合状态与比例正常落盘', () => {
    const { store, saved } = makeStore()
    store.update({ webPanelOpen: true, webPanelRatio: 60 })
    expect(saved().webPanelOpen).toBe(true)
    expect(saved().webPanelRatio).toBe(60)
  })

  it('get() 返回副本,外部改动不影响内部状态', () => {
    const { store } = makeStore()
    store.get().webPanelSites.push({ id: 'evil', name: 'Evil', url: 'https://evil.com' })
    expect(store.get().webPanelSites).toHaveLength(2)
  })
})

describe('旧预设残留清理', () => {
  const FULL: WebPanelSite[] = [
    { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
    { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/' },
    { id: 'qianwen', name: '通义千问', url: 'https://www.qianwen.com/' },
    { id: 'doubao', name: '豆包', url: 'https://www.doubao.com/chat/' }
  ]

  it('读盘时剔除与旧预设完全一致的 Kimi / 通义千问', () => {
    const { store } = makeStore({ webPanelSites: FULL })
    expect(store.get().webPanelSites.map((s) => s.id)).toEqual(['deepseek', 'doubao'])
  })

  it('新预设默认名称为英文 Doubao;老配置里未改名的「豆包」读盘时迁移为 Doubao,用户改过的名字不动', () => {
    expect(defaultWebPanelSites().map((s) => s.name)).toEqual(['DeepSeek', 'Doubao'])

    const { store } = makeStore({ webPanelSites: FULL })
    expect(store.get().webPanelSites.find((s) => s.id === 'doubao')?.name).toBe('Doubao')

    const custom = makeStore({
      webPanelSites: [{ id: 'doubao', name: '我的豆包', url: 'https://www.doubao.com/chat/' }]
    })
    expect(custom.store.get().webPanelSites[0].name).toBe('我的豆包')

    // 导入路径同样把旧预设名迁移成英文
    const imported = filterPortableSettings(
      { webPanelSites: [{ id: 'doubao', name: '豆包', url: 'https://www.doubao.com/chat/' }] } as Settings,
      { exists: () => true, knownShellIds: [] }
    )
    expect(imported.settings.webPanelSites[0].name).toBe('Doubao')
  })

  it('选中项正是被剔除的站点时回落到首项', () => {
    const { store } = makeStore({ webPanelSites: FULL, webPanelSiteId: 'kimi' })
    expect(store.get().webPanelSiteId).toBe('deepseek')
  })

  it('用户改过 URL 的同 id 站点不算旧预设,保留', () => {
    const { store } = makeStore({
      webPanelSites: [{ id: 'kimi', name: 'Kimi', url: 'https://kimi.moonshot.cn/' }]
    })
    expect(store.get().webPanelSites.map((s) => s.id)).toEqual(['kimi'])
  })

  it('用户自建的站点(id 不同、URL 恰好相同)保留', () => {
    const { store } = makeStore({
      webPanelSites: [{ id: 'mine', name: 'Kimi', url: 'https://www.kimi.com/' }]
    })
    expect(store.get().webPanelSites.map((s) => s.id)).toEqual(['mine'])
  })

  it('清理是幂等的:重复构造不会越删越多', () => {
    const once = dropLegacyPresetSites(FULL)
    expect(dropLegacyPresetSites(once).map((s) => s.id)).toEqual(['deepseek', 'doubao'])
  })
})

describe('配置导入时的网页面板字段', () => {
  const ctx = { exists: (): boolean => true, knownShellIds: [] as string[] }

  it('来源配置没有站点字段时用预设', () => {
    const incoming = { ...DEFAULT_SETTINGS } as Partial<Settings>
    delete incoming.webPanelSites
    const { settings } = filterPortableSettings(incoming as Settings, ctx)
    expect(settings.webPanelSites).toHaveLength(2)
    expect(settings.webPanelSiteId).toBe('deepseek')
  })

  it('保留来源站点并丢弃非法项', () => {
    const { settings } = filterPortableSettings(
      {
        ...DEFAULT_SETTINGS,
        webPanelSites: [
          { id: 'mine', name: 'Mine', url: 'https://mine.local' },
          { id: 'bad id', name: 'Bad', url: 'https://bad.com' }
        ],
        webPanelSiteId: 'mine'
      } as Settings,
      ctx
    )
    expect(settings.webPanelSites.map((s) => s.id)).toEqual(['mine'])
    expect(settings.webPanelSiteId).toBe('mine')
  })

  it('面板开合是设备本地状态,导入后一律收起', () => {
    const { settings } = filterPortableSettings({ ...DEFAULT_SETTINGS, webPanelOpen: true } as Settings, ctx)
    expect(settings.webPanelOpen).toBe(false)
  })

  it('旧配置里的预设残留同样不复活', () => {
    const { settings } = filterPortableSettings(
      {
        ...DEFAULT_SETTINGS,
        webPanelSites: [
          { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/' },
          { id: 'qianwen', name: '通义千问', url: 'https://www.qianwen.com/' },
          { id: 'mine', name: 'Mine', url: 'https://mine.local' }
        ]
      } as Settings,
      ctx
    )
    expect(settings.webPanelSites.map((s) => s.id)).toEqual(['mine'])
  })
})
