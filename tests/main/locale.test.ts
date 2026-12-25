import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isChineseLocale, isLanguagePreference, resolveLocale } from '../../src/shared/locale'
import { systemLocaleTag, resolveAppLocale } from '../../src/main/systemLocale'
import { createScriptsStore, type ScriptsData } from '../../src/main/store/scripts'
import { createSettingsStore } from '../../src/main/store/settings'
import { createMemoryPersistence } from '../../src/main/store/persistence'
import { filterPortableSettings, parseImport } from '../../src/main/store/transfer'
import type { Settings } from '../../src/shared/types'

const electronMock = vi.hoisted(() => ({ getLocale: vi.fn(() => 'en-US') }))

vi.mock('electron', () => ({
  app: {
    getLocale: electronMock.getLocale,
    getPath: () => '/tmp'
  }
}))

describe('locale 解析规则', () => {
  it('isChineseLocale 识别 zh 各变体,不把 C / POSIX / en_US / 空串判为中文', () => {
    expect(isChineseLocale('zh')).toBe(true)
    expect(isChineseLocale('zh_CN.UTF-8')).toBe(true)
    expect(isChineseLocale('zh-CN')).toBe(true)
    expect(isChineseLocale('zh_TW')).toBe(true)
    expect(isChineseLocale('zh-Hant')).toBe(true)
    expect(isChineseLocale('C')).toBe(false)
    expect(isChineseLocale('C.UTF-8')).toBe(false)
    expect(isChineseLocale('POSIX')).toBe(false)
    expect(isChineseLocale('en_US.UTF-8')).toBe(false)
    expect(isChineseLocale('')).toBe(false)
    expect(isChineseLocale(undefined)).toBe(false)
  })

  it('resolveLocale:auto 中文 locale → zh,其余(含 C/POSIX)→ en;显式 zh/en 优先', () => {
    expect(resolveLocale('auto', 'zh_CN.UTF-8')).toBe('zh')
    expect(resolveLocale('auto', 'C')).toBe('en')
    expect(resolveLocale('auto', 'C.UTF-8')).toBe('en')
    expect(resolveLocale('auto', 'POSIX')).toBe('en')
    expect(resolveLocale('auto', 'en_US.UTF-8')).toBe('en')
    expect(resolveLocale('auto', undefined)).toBe('zh')
    expect(resolveLocale('zh', 'en-US')).toBe('zh')
    expect(resolveLocale('en', 'zh-CN')).toBe('en')
    expect(isLanguagePreference('auto') && isLanguagePreference('zh') && isLanguagePreference('en')).toBe(true)
    expect(isLanguagePreference('fr')).toBe(false)
  })
})

describe('主进程系统 locale 探测与环境变量优先级', () => {
  const envKeys = ['LC_ALL', 'LC_MESSAGES', 'LANGUAGE', 'LANG'] as const
  let savedEnv: Record<string, string | undefined>

  beforeEach(() => {
    savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))
    for (const k of envKeys) delete process.env[k]
    electronMock.getLocale.mockReset()
    electronMock.getLocale.mockReturnValue('en-US')
  })

  afterEach(() => {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
  })

  it('LC_ALL 优先于 LC_MESSAGES / LANG;AppImageHub 的 C locale 解析为 en', () => {
    process.env.LANG = 'zh_CN.UTF-8'
    process.env.LC_MESSAGES = 'zh_CN.UTF-8'
    process.env.LC_ALL = 'C'
    expect(systemLocaleTag()).toBe('C')
    expect(resolveAppLocale('auto')).toBe('en')

    process.env.LC_ALL = 'zh_CN.UTF-8'
    expect(resolveAppLocale('auto')).toBe('zh')
  })

  it('POSIX 环境变量都未设时回落 app.getLocale()', () => {
    electronMock.getLocale.mockReturnValue('zh-CN')
    expect(systemLocaleTag()).toBe('zh-CN')
    expect(resolveAppLocale('auto')).toBe('zh')
  })

  it('显式 preference 覆盖系统 locale', () => {
    process.env.LC_ALL = 'zh_CN.UTF-8'
    expect(resolveAppLocale('en')).toBe('en')
    process.env.LC_ALL = 'C'
    expect(resolveAppLocale('zh')).toBe('zh')
  })
})

describe('设置 language 字段持久化与清洗', () => {
  it('缺省/脏值读盘回落 auto;update 合法值落盘,非法值抛错且不污染缓存', () => {
    const s = createSettingsStore(createMemoryPersistence<Settings>({ language: 'fr' } as unknown as Settings))
    expect(s.get().language).toBe('auto')

    s.update({ language: 'en' })
    expect(s.get().language).toBe('en')

    expect(() => s.update({ language: 'de' as never })).toThrow()
    expect(s.get().language).toBe('en')
    expect(s.get().theme).toBe('system')
  })

  it('filterPortableSettings 保留合法 language,缺失或脏值回落 auto', () => {
    const base: Settings = createSettingsStore(createMemoryPersistence({} as Settings)).get()
    const ctx = { exists: () => true, knownShellIds: [] }

    expect(filterPortableSettings({ ...base, language: 'en' }, ctx).settings.language).toBe('en')
    expect(filterPortableSettings({ ...base, language: 'zh' }, ctx).settings.language).toBe('zh')
    expect(filterPortableSettings({ ...base, language: 'xx' as never }, ctx).settings.language).toBe('auto')
    const legacy = { ...base } as Partial<Settings>
    delete legacy.language
    expect(filterPortableSettings(legacy as Settings, ctx).settings.language).toBe('auto')
  })
})

describe('主进程英文错误提示与导出/导入文案', () => {
  it('createScriptsStore 指定 getLocale=en 时,校验/存在性/防环报错为英文,副本后缀为 Copy', () => {
    const store = createScriptsStore(createMemoryPersistence<ScriptsData>({ scripts: [], groups: [] }), {
      getLocale: () => 'en'
    })

    expect(() => store.createScript({ name: '', content: '', groupId: null })).toThrow('Script name is required')

    const g = store.createGroup('backend', null)
    expect(() => store.moveGroup(g.id, g.id)).toThrow('Cannot move a group into itself')
    expect(() => store.moveGroup(g.id, 'missing')).toThrow('Parent group not found: missing')
    expect(() => store.deleteScript('nope')).toThrow('Script not found: nope')

    const s1 = store.createScript({ name: 'deploy', content: 'echo hi', groupId: null })
    const c1 = store.duplicateScript(s1.id)
    const c2 = store.duplicateScript(s1.id)
    expect(c1.name).toBe('deploy Copy')
    expect(c2.name).toBe('deploy Copy 2')
  })

  it('parseImport / filterPortableSettings 在 locale=en 下给出英文理由与警告', () => {
    const bad = parseImport('{not json', 'en')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.reason).toBe('Not a valid JSON file')

    const badName = JSON.stringify({
      type: 'easyops-config',
      version: 2,
      scripts: [{ id: 'a', name: '', content: '', groupId: null, shellId: null, order: 0 }],
      groups: []
    })
    const r2 = parseImport(badName, 'en')
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.reason).toContain('Invalid script name')

    const base = createSettingsStore(createMemoryPersistence({} as Settings)).get()
    const { settings, warnings } = filterPortableSettings(
      { ...base, shellId: 'missing-shell' },
      { exists: () => false, knownShellIds: [] },
      'en'
    )
    expect(settings.shellId).toBeNull()
    expect(warnings.length).toBeGreaterThan(0)
    expect(warnings.every((w) => /not available|does not exist/.test(w))).toBe(true)
  })
})
