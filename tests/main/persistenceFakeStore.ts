import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * 供 persistence.test.ts 的 vi.mock 工厂动态引用的替身状态与 Store 实现。
 * 独立成模块是为了避开 vi.mock 工厂先于测试文件顶部 import 初始化执行(TDZ)的问题。
 */

export const fakeEnv = {
  dir: '',
  errors: [] as unknown[][]
}

export const electronMockModule = {
  app: { getPath: () => fakeEnv.dir },
  dialog: {
    showErrorBox: (...args: unknown[]) => {
      fakeEnv.errors.push(args)
    }
  }
}

/**
 * 与 conf@10.2.0 实测行为一致的最小 Store:
 * 构造/get/set 每次都从磁盘读文件 JSON.parse(坏 JSON 抛 SyntaxError),set 写盘前也先重读整个文件;
 * store getter/setter 对应 conf 读写整个 JSON 对象。
 */
export class FakeStore<T> {
  readonly path: string

  constructor(options: { name: string }) {
    this.path = path.join(fakeEnv.dir, `${options.name}.json`)
    this.readAll() // 与 conf 构造一致:文件已存在且是坏 JSON 时在这里就抛 SyntaxError
  }

  get store(): Record<string, unknown> {
    return this.readAll()
  }

  set store(value: Record<string, unknown>) {
    fs.writeFileSync(this.path, JSON.stringify(value))
  }

  private readAll(): Record<string, unknown> {
    if (!fs.existsSync(this.path)) return {}
    return JSON.parse(fs.readFileSync(this.path, 'utf8')) as Record<string, unknown>
  }

  get(key: string): unknown {
    const s = this.readAll()
    return key in s ? s[key] : undefined
  }

  set(key: string, value: unknown): void {
    const s = this.readAll()
    s[key] = value
    fs.writeFileSync(this.path, JSON.stringify(s))
  }
}
