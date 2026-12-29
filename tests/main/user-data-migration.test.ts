import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateLegacyUserData } from '../../src/main/store/migrateUserData'

let appDataDir = ''

beforeEach(() => {
  appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptman-mig-test-'))
})

afterEach(() => {
  fs.rmSync(appDataDir, { recursive: true, force: true })
})

function writeFileAt(relPath: string, content: string): void {
  const full = path.join(appDataDir, relPath)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}

const readJson = (relPath: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(appDataDir, relPath), 'utf8'))

describe('migrateLegacyUserData(老 EasyOps 数据目录静默迁移到 scriptman)', () => {
  it('新目录不存在时整目录搬移:脚本/配置文件改名且内容不变,所有 webview 登录分区目录同步改名(含自定义站点)', () => {
    writeFileAt('easyops/easyops-scripts.json', JSON.stringify({ data: { scripts: [{ id: 's1' }] } }))
    writeFileAt('easyops/easyops-settings.json', JSON.stringify({ data: { theme: 'dark' } }))
    writeFileAt('easyops/Partitions/easyops-web-doubao/Network/Cookies', 'cookie-blob-doubao')
    writeFileAt('easyops/Partitions/easyops-web-my-internal-tool/Network/Cookies', 'cookie-blob-custom')

    migrateLegacyUserData(appDataDir)

    const oldDir = path.join(appDataDir, 'easyops')
    const newDir = path.join(appDataDir, 'scriptman')
    expect(fs.existsSync(oldDir)).toBe(false)
    expect(fs.existsSync(newDir)).toBe(true)
    expect(readJson('scriptman/scriptman-scripts.json')).toEqual({ data: { scripts: [{ id: 's1' }] } })
    expect(readJson('scriptman/scriptman-settings.json')).toEqual({ data: { theme: 'dark' } })
    expect(fs.existsSync(path.join(newDir, 'easyops-scripts.json'))).toBe(false)
    expect(fs.readFileSync(path.join(newDir, 'Partitions/scriptman-web-doubao/Network/Cookies'), 'utf8')).toBe('cookie-blob-doubao')
    expect(fs.readFileSync(path.join(newDir, 'Partitions/scriptman-web-my-internal-tool/Network/Cookies'), 'utf8')).toBe(
      'cookie-blob-custom'
    )
  })

  it('幂等:连续执行两次迁移不报错、不重复改动', () => {
    writeFileAt('easyops/easyops-scripts.json', '{"v":1}')
    migrateLegacyUserData(appDataDir)
    expect(() => migrateLegacyUserData(appDataDir)).not.toThrow()
    expect(readJson('scriptman/scriptman-scripts.json')).toEqual({ v: 1 })
  })

  it('新目录已存在时绝不覆盖新数据:新目录已有的脚本库原样保留,缺失的配置文件从旧目录补齐', () => {
    writeFileAt('scriptman/scriptman-scripts.json', '{"source":"NEW"}')
    writeFileAt('easyops/easyops-scripts.json', '{"source":"OLD"}')
    writeFileAt('easyops/easyops-settings.json', '{"theme":"dark"}')

    migrateLegacyUserData(appDataDir)

    expect(readJson('scriptman/scriptman-scripts.json')).toEqual({ source: 'NEW' })
    expect(readJson('scriptman/scriptman-settings.json')).toEqual({ theme: 'dark' })
  })

  it('全新安装没有任何旧目录时不抛错', () => {
    expect(() => migrateLegacyUserData(appDataDir)).not.toThrow()
    expect(fs.existsSync(path.join(appDataDir, 'scriptman'))).toBe(false)
  })

  it('重试迁移:新目录已存在但没有 Partitions 目录时,旧分区仍搬进新目录而不是留在旧目录改名', () => {
    // 模拟上一轮 cpSync 拷到 Partitions 之前就中断留下的目录壳
    writeFileAt('scriptman/some-other-file', 'cache')
    writeFileAt('easyops/Partitions/easyops-web-doubao/Network/Cookies', 'cookie-blob-doubao')

    migrateLegacyUserData(appDataDir)

    const newCookie = path.join(appDataDir, 'scriptman/Partitions/scriptman-web-doubao/Network/Cookies')
    expect(fs.readFileSync(newCookie, 'utf8')).toBe('cookie-blob-doubao')
    expect(fs.existsSync(path.join(appDataDir, 'easyops/Partitions/easyops-web-doubao'))).toBe(false)
    // 严禁只在旧目录里原地改名
    expect(fs.existsSync(path.join(appDataDir, 'easyops/Partitions/scriptman-web-doubao'))).toBe(false)
  })

  it('核心 JSON 原子落盘:新目录已有半截临时文件时完整重写,成功后清掉临时文件与旧命名源文件', () => {
    // 模拟上一轮 tmp 文件写到一半中断,正式目标 scriptman-scripts.json 尚未生成
    writeFileAt('scriptman/easyops-scripts.json', JSON.stringify({ data: { scripts: [{ id: 'real' }] } }))
    writeFileAt('scriptman/scriptman-scripts.json.migrating', '{"data":{"scripts":')

    migrateLegacyUserData(appDataDir)

    expect(readJson('scriptman/scriptman-scripts.json')).toEqual({ data: { scripts: [{ id: 'real' }] } })
    expect(fs.existsSync(path.join(appDataDir, 'scriptman/scriptman-scripts.json.migrating'))).toBe(false)
    expect(fs.existsSync(path.join(appDataDir, 'scriptman/easyops-scripts.json'))).toBe(false)
  })
})
