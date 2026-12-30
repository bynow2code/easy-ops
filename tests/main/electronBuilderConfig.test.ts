import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml') as { load: (s: string) => Record<string, unknown> }
const { validateConfiguration } = require('app-builder-lib/out/util/config/config.js') as {
  validateConfiguration: (config: Record<string, unknown>, debugLogger: unknown) => Promise<void>
}

const ROOT = path.resolve(__dirname, '../..')

describe('electron-builder.yml schema 契约(与打包前 validateConfig 同一函数)', () => {
  it('当前 electron-builder.yml 通过 electron-builder 官方 schema 校验', async () => {
    const raw = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
    // coerceTypes 会原地改写对象,深拷贝一份再交给校验器
    const config = structuredClone(yaml.load(raw))
    await validateConfiguration(config, { isEnabled: false, add: () => undefined })
  })

  it('deb/rpm 钩子挂在 FpmTarget 实际读取的顶层 deb/rpm 配置下,linux 下无残留', () => {
    const config = yaml.load(fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8'))
    const linux = config.linux as Record<string, unknown>
    expect(linux.afterInstall).toBeUndefined()
    expect(linux.afterRemove).toBeUndefined()
    for (const target of ['deb', 'rpm'] as const) {
      const opts = config[target] as Record<string, unknown>
      expect(opts.afterInstall).toBe('build/linux/after-install.tpl')
      expect(opts.afterRemove).toBe('build/linux/after-remove.tpl')
    }
  })
})
