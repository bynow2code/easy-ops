import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isChineseLocale, isLanguagePreference, resolveLocale } from '../../src/shared/locale'
import { DEFAULT_SETTINGS } from '../../src/main/store/settings'
import { buildReplaceScript } from '../../src/main/updater/version'
import { detectShells } from '../../src/main/pty/shell'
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
// persistence.ts 顶层的 electron-store 走 CJS require('electron'),会绕过 vi.mock('electron');本文件只用内存持久化
vi.mock('electron-store', () => ({ default: class {} }))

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
    expect(resolveLocale('auto', undefined)).toBe('en')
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
    // 全新用户默认是 auto(跟随系统,非中文/未知环境回退英文)
    const fresh = createSettingsStore(createMemoryPersistence({} as Settings))
    expect(fresh.get().language).toBe('auto')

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

describe('默认英文与其余用户提示本地化', () => {
  it("DEFAULT_SETTINGS.language 为 auto,auto 跟随系统(中文→zh,非中文/C/未知→en)", () => {
    expect(DEFAULT_SETTINGS.language).toBe('auto')
    expect(resolveAppLocale('auto')).toBe(resolveLocale('auto', systemLocaleTag()))
    expect(resolveLocale('auto', 'zh_CN.UTF-8')).toBe('zh')
    expect(resolveLocale('auto', 'C')).toBe('en')
    expect(resolveLocale('auto', undefined)).toBe('en')
    expect(resolveLocale('en', 'zh_CN.UTF-8')).toBe('en')
  })

  it('settingsStore 注入 getLocale=en 后,非法主题/语言报错为英文', () => {
    const s = createSettingsStore(createMemoryPersistence({} as Settings), { getLocale: () => 'en' })
    expect(() => s.update({ theme: 'blue' as never })).toThrow('Invalid theme value')
    expect(() => s.update({ language: 'xx' as never })).toThrow('Invalid language setting')
  })

  it('mac 替换脚本的拷贝/替换失败原因按 locale 写入(脚本日志会直接展示给用户)', () => {
    const input = { appPath: '/Applications/EasyOps.app', extractedAppPath: '/tmp/a/EasyOps.app', workDir: '/tmp/a', errorFile: '/tmp/err.log' }
    const enScript = buildReplaceScript(input, 'en')
    expect(enScript).toContain("fail 'Failed to copy the new version'")
    expect(enScript).toContain("fail 'Failed to replace with the new version'")
    const zhScript = buildReplaceScript(input, 'zh')
    expect(zhScript).toContain("fail '拷贝新版本失败'")
  })

  it('WSL 无具体发行版列表时的默认名称支持中英文', async () => {
    const probe = {
      platform: 'win32',
      env: {},
      fileExists: async () => true,
      which: async (cmd: string) => (cmd === 'wsl.exe' ? 'C:\\Windows\\System32\\wsl.exe' : null),
      execVersion: async () => ''
    }
    const en = await detectShells(probe as never, 'en')
    const wslEn = en.find((s) => s.id === 'wsl:default')
    expect(wslEn?.name).toBe('WSL · Default distribution')
    const zh = await detectShells(probe as never, 'zh')
    expect(zh.find((s) => s.id === 'wsl:default')?.name).toBe('WSL · 默认发行版')
  })
})

describe('其余用户提示工具的英文分支', () => {
  it('aiContext 提示词按 locale 输出英文或中文模板', async () => {
    const { buildAiPrompt } = await import('../../src/renderer/src/utils/aiContext')
    const en = buildAiPrompt({ scriptName: 'deploy', scriptContent: 'echo ok', terminalTitle: 't1', output: 'err' }, 'en')
    expect(en).toContain('Please analyze the cause')
    expect(en).toContain('## Environment')
    expect(en).not.toMatch(/[一-鿿]/)
    expect(buildAiPrompt({ output: '' })).toContain('【环境】'.replace('【环境】', '【终端最近输出】'))
  })

  it('shellOverride 与批量删除确认文案支持英文', async () => {
    const { buildShellOptions, buildOverrideOptions } = await import('../../src/renderer/src/settings/shellOverride')
    const { buildBatchDeletePlan } = await import('../../src/renderer/src/utils/multiSelect')
    const shells = [{ id: 'custom:/bin/zsh', name: 'zsh', path: '/bin/zsh', args: ['-i'], source: 'custom' as const }]
    expect(buildShellOptions(shells, 'en')[0].label).toBe('Follow global default')
    expect(buildShellOptions(shells, 'en')[1].label).toBe('zsh · Custom')
    expect(buildOverrideOptions(shells, 'gone-id', 'en').at(-1)?.label).toContain('(unavailable)')

    const plan = buildBatchDeletePlan([{ id: 's1', name: 'a' }], ['s1'], 'en')
    expect(plan?.content).toBe('Delete 1 script? This action cannot be undone.')
  })
})
