import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// node_modules 里的 electron-store 走外部 CJS require('electron'),会绕过 vi.mock('electron') 写到真实 ~/.config。
// 因此 electron 和 electron-store 都经独立模块替身注入(替身内部与测试共享 fakeEnv 状态)。
vi.mock('electron', async () => (await import('./persistenceFakeStore')).electronMockModule)
vi.mock('electron-store', async () => ({
  default: (await import('./persistenceFakeStore')).FakeStore
}))

import { fakeEnv } from './persistenceFakeStore'
import { createElectronStore } from '../../src/main/store/persistence'

interface Data extends Record<string, unknown> {
  items: string[]
}

const DEFAULTS: Data = { items: [] }
const file = (): string => path.join(fakeEnv.dir, 'easyops-test.json')

beforeEach(() => {
  fakeEnv.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyops-persist-'))
  fakeEnv.errors.length = 0
})

afterEach(async () => {
  vi.restoreAllMocks()
  const fsp = await import('node:fs/promises')
  await fsp.rm(fakeEnv.dir, { recursive: true, force: true }).catch(() => undefined)
})

describe('createElectronStore 损坏容错', () => {
  it('正常读写可跨实例重启保留', () => {
    const p1 = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')
    p1.write({ items: ['a', 'b'] })
    expect(p1.read()).toEqual({ items: ['a', 'b'] })

    const p2 = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')
    expect(p2.read()).toEqual({ items: ['a', 'b'] })
  })

  it('启动时磁盘是损坏 JSON:不抛错、备份原文件到 .bak、以默认值启动且新文件恢复合法', () => {
    fs.writeFileSync(file(), '{ bad json ,')
    const p = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')

    expect(p.read()).toEqual({ items: [] })
    expect(fakeEnv.errors).toHaveLength(1)

    // 原坏文件没有被清空或覆盖,而是改名备份保留
    const baks = fs.readdirSync(fakeEnv.dir).filter((n) => n.includes('.corrupt-') && n.endsWith('.bak'))
    expect(baks).toHaveLength(1)
    expect(fs.readFileSync(path.join(fakeEnv.dir, baks[0]), 'utf8')).toBe('{ bad json ,')

    // 新落盘的文件是合法 JSON 且能正常读写
    expect(() => JSON.parse(fs.readFileSync(file(), 'utf8'))).not.toThrow()
    p.write({ items: ['recovered'] })
    expect(createElectronStore<Data>('easyops-test', DEFAULTS, 'data').read()).toEqual({
      items: ['recovered']
    })
  })

  it('运行中文件被外部改坏:read 用内存好数据不炸,下一次 write 自动备份并重新落盘', () => {
    const p = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')
    p.write({ items: ['keep-me'] })

    // 模拟外部编辑器把文件改坏
    fs.writeFileSync(file(), '{"data": {"items": [')

    // 读不抛 SyntaxError,仍拿到内存里最后一份好数据
    expect(p.read()).toEqual({ items: ['keep-me'] })

    // 写触发自动修复:坏文件被备份,新内容落盘成功且不抛错
    p.write({ items: ['keep-me', 'new'] })
    const baks = fs.readdirSync(fakeEnv.dir).filter((n) => n.includes('.corrupt-'))
    expect(baks).toHaveLength(1)
    expect(createElectronStore<Data>('easyops-test', DEFAULTS, 'data').read()).toEqual({
      items: ['keep-me', 'new']
    })
  })

  it('非语法错误导致的写盘失败直接上抛,绝不假报保存成功', () => {
    const p = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')
    p.write({ items: ['before'] })

    // 把数据文件路径替换成同名目录:写盘报 EISDIR(非 SyntaxError),且不受 root 权限豁免影响
    fs.renameSync(file(), `${file()}-bak`)
    fs.mkdirSync(file())

    expect(() => p.write({ items: ['not-saved'] })).toThrow()
    expect(fakeEnv.errors).toHaveLength(0)
  })
})

describe('根层死配置清理', () => {
  it('落盘文件不往根层写 defaults,旧文件根层的死副本一次性清掉只留 data 键', () => {
    fs.writeFileSync(file(), JSON.stringify({ items: ['stale-default'], data: { items: ['real'] } }))
    const p = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')

    expect(p.read()).toEqual({ items: ['real'] })
    expect(Object.keys(JSON.parse(fs.readFileSync(file(), 'utf8')))).toEqual(['data'])

    p.write({ items: ['next'] })
    const disk = JSON.parse(fs.readFileSync(file(), 'utf8'))
    expect(Object.keys(disk)).toEqual(['data'])
    expect(disk.data).toEqual({ items: ['next'] })
  })
})

describe('备份改名失败时的如实提示', () => {
  it('renameSync 失败时返回内存可用且不谎称备份到了 .bak,原损坏文件保持原样未覆盖', () => {
    fs.writeFileSync(file(), '{ bad json ,')
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
    // 预先在同名 .bak 路径放一个非空目录:任何权限/root 下 rename(文件→非空目录) 都必失败
    const blockedBak = `${file()}.corrupt-1700000000000.bak`
    fs.mkdirSync(blockedBak)
    fs.writeFileSync(path.join(blockedBak, 'occupied'), 'x')

    const p = createElectronStore<Data>('easyops-test', DEFAULTS, 'data')

    expect(p.read()).toEqual({ items: [] })
    expect(fakeEnv.errors).toHaveLength(1)
    const [title, message] = fakeEnv.errors[0] as [string, string]
    expect(title).toContain('备份未完成')
    expect(message).toContain('原文件自动备份失败')
    expect(message).toContain(file())
    // 原文件未被覆盖或删除,仍在原路径
    expect(fs.readFileSync(file(), 'utf8')).toBe('{ bad json ,')
  })
})
