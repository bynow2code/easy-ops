import { createHash } from 'node:crypto'
import * as fsSync from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateEvent } from '../../src/main/updater'

const state = vi.hoisted(() => {
  const base = `/tmp/easyops-mac-install-test-${process.pid}`
  return { base, tmpDir: `${base}/tmp`, userData: `${base}/ud`, spawned: [] as Array<{ cmd: string; args: string[] }>, opened: [] as string[] }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '0.9.0',
    getAppPath: () => '/Applications/EasyOps.app/Contents/Resources/app.asar',
    getPath: (name: string) => (name === 'userData' ? state.userData : state.tmpDir)
  },
  shell: {
    openExternal: async (url: string) => {
      state.opened.push(url)
    }
  }
}))

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, tmpdir: () => state.tmpDir }
})

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    execFile: (cmd: string, args: string[], cb: (err: unknown) => void) => {
      // 模拟 ditto 解压:在目标目录造出一个 .app
      const targetDir = args[args.length - 1]
      fsSync.mkdirSync(path.join(targetDir, 'EasyOps.app'), { recursive: true })
      cb(null)
      return {} as never
    },
    spawn: (cmd: string, args: string[]) => {
      state.spawned.push({ cmd, args })
      return { unref: () => undefined, on: () => undefined }
    }
  }
})

// /Applications 在 Linux 测试机上通常不存在:模拟它有写权限,让安装位置判定走 auto-replace 分支
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    access: async (p: fsSync.PathLike, mode?: number) => {
      if (String(p) === '/Applications') return undefined
      return actual.access(p, mode)
    }
  }
})

import { createMacUpdater } from '../../src/main/updater/mac'

const ZIP_BYTES = Buffer.from('fake-zip-content-for-install-test')
const SHA512 = createHash('sha512').update(ZIP_BYTES).digest('base64')
const YML = [
  'version: 9.9.9',
  'files:',
  '  - url: EasyOps-9.9.9-x64.zip',
  `    sha512: ${SHA512}`,
  ''
].join('\n')

let events: UpdateEvent[] = []

beforeEach(async () => {
  state.tmpDir = `${state.base}/tmp-${Math.random().toString(36).slice(2, 8)}`
  state.userData = `${state.base}/ud-${Math.random().toString(36).slice(2, 8)}`
  fsSync.mkdirSync(state.tmpDir, { recursive: true })
  fsSync.mkdirSync(state.userData, { recursive: true })
  state.spawned = []
  state.opened = []
  events = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('latest-mac.yml')) {
      return new Response(YML, { status: 200 })
    }
    return new Response(ZIP_BYTES, {
      status: 200,
      headers: { 'content-length': String(ZIP_BYTES.length) }
    })
  }))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await fs.rm(state.tmpDir, { recursive: true, force: true }).catch(() => undefined)
  await fs.rm(state.userData, { recursive: true, force: true }).catch(() => undefined)
})

async function checkAndDownload(): Promise<ReturnType<typeof createMacUpdater>> {
  const updater = createMacUpdater((e) => events.push(e), () => 'zh')
  await updater.check()
  await updater.download()
  expect(events.some((e) => e.status === 'downloaded')).toBe(true)
  return updater
}

describe('mac install() 返回值:调用方据此决定是否真的退出应用', () => {
  it('未检查更新时返回 false 且不 spawn', async () => {
    const updater = createMacUpdater((e) => events.push(e), () => 'zh')
    expect(await updater.install()).toBe(false)
    expect(state.spawned).toHaveLength(0)
  })

  it('解压产物丢失时返回 false 并打开手动下载页,不 spawn', async () => {
    const updater = await checkAndDownload()
    // 删掉 workDir(含解压产物)
    const workDirs = (await fs.readdir(state.tmpDir)).filter((n) => n.startsWith('easyops-update-'))
    await fs.rm(path.join(state.tmpDir, workDirs[0]), { recursive: true, force: true })

    expect(await updater.install()).toBe(false)
    expect(state.spawned).toHaveLength(0)
    expect(state.opened.some((u) => u.includes('/releases/tag/'))).toBe(true)
  })

  it('正常可自动替换路径:写好替换脚本、spawn /bin/sh 并返回 true', async () => {
    const updater = await checkAndDownload()
    expect(await updater.install()).toBe(true)
    expect(state.spawned).toHaveLength(1)
    expect(state.spawned[0].cmd).toBe('/bin/sh')
    expect(state.spawned[0].args[0].endsWith('/replace.sh')).toBe(true)
  })
})
