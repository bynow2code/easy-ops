import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateEvent } from '../../src/main/updater'

// 自包含工厂:不引用顶层 import 标识符(避免 vi.mock 提升后撞 TDZ),临时路径都放在私有测试目录里
vi.mock('electron', () => {
  const state = {
    userData: '',
    tmpDir: '',
    openedUrls: [] as string[]
  }
  return {
    __state: state,
    app: {
      isPackaged: true,
      getVersion: () => '0.9.0',
      getAppPath: () => '/Applications/EasyOps.app/Contents/Resources/app.asar',
      getPath: (name: string) => (name === 'userData' ? state.userData : state.tmpDir)
    },
    shell: {
      openExternal: async (url: string) => {
        state.openedUrls.push(url)
      }
    }
  }
})

// 把 os.tmpdir() 指到本次测试私有目录:download 里的 cleanupStaleWorkDirs 只会清理本测试自己的临时目录
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return {
    ...actual,
    tmpdir: () => (globalThis as { __macTestTmp?: string }).__macTestTmp ?? actual.tmpdir()
  }
})

import * as electronMock from 'electron'
import { consumeMacUpdateError, createMacUpdater } from '../../src/main/updater/mac'

const state = (electronMock as unknown as {
  __state: { userData: string; tmpDir: string; openedUrls: string[] }
}).__state

const YML = [
  'version: 0.9.9',
  'files:',
  '  - url: EasyOps-0.9.9-x64.zip',
  '    sha512: sha-x64-value',
  '    size: 100',
  '  - url: EasyOps-0.9.9-arm64.zip',
  '    sha512: sha-arm64-value',
  '    size: 100',
  'path: EasyOps-0.9.9-x64.zip',
  'sha512: sha-x64-value',
  "releaseDate: '2026-12-25T00:00:00.000Z'",
  ''
].join('\n')

const fetchMock = vi.fn()
let events: UpdateEvent[] = []
let updater: ReturnType<typeof createMacUpdater>

beforeEach(async () => {
  const fsp = await import('node:fs/promises')
  delete (globalThis as { __macTestTmp?: string }).__macTestTmp
  state.userData = await fsp.mkdtemp(path.resolve(os.tmpdir(), 'easyops-mac-ud-'))
  state.tmpDir = await fsp.mkdtemp(path.resolve(os.tmpdir(), 'easyops-mac-tmp-'))
  ;(globalThis as { __macTestTmp?: string }).__macTestTmp = state.tmpDir
  state.openedUrls = []
  events = []
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  updater = createMacUpdater((e) => events.push(e))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  const fsp = await import('node:fs/promises')
  await fsp.rm(state.userData, { recursive: true, force: true }).catch(() => undefined)
  await fsp.rm(state.tmpDir, { recursive: true, force: true }).catch(() => undefined)
})

describe('mac 更新器检查与下载清单', () => {
  it('检查更新直连非 API 的 latest-mac.yml 地址,不走 api.github.com', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => YML })

    await updater.check()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toBe('https://github.com/bynow2code/scriptman/releases/latest/download/latest-mac.yml')
    expect(url).not.toContain('api.github.com')
    expect(events).toContainEqual({ status: 'available', version: '0.9.9' })
  })

  it('后续检查返回「已是最新」后清掉旧候选,不能再下载旧包', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => YML })
    await updater.check()
    expect(events).toContainEqual({ status: 'available', version: '0.9.9' })

    const olderYml = YML.replace('version: 0.9.9', 'version: 0.8.0')
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => olderYml })
    await updater.check()
    expect(events[events.length - 1]).toEqual({ status: 'not-available' })

    fetchMock.mockClear()
    await updater.download()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(events[events.length - 1]).toEqual({ status: 'error', message: '请先检查更新' })
  })

  it('下载包前不重复拉第二次清单,直接下载 zip 并使用 check 阶段拿到的校验值', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => YML })
    await updater.check()

    // zip 下载直接返回 500 让它快速失败(只关心请求次数与地址,不需要真的解压)
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 })
    await updater.download()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      `https://github.com/bynow2code/scriptman/releases/download/v0.9.9/EasyOps-0.9.9-${arch}.zip`
    )
  })

  it('错误现场日志读写都在 userData 私有目录,不在共享 /tmp', () => {
    const logFile = path.join(state.userData, 'easyops-update-error.log')
    fs.writeFileSync(logFile, '替换新版本失败\n')

    expect(consumeMacUpdateError()).toBe('替换新版本失败')
    // 再调一次:已被消费,且日志只来自 userData(若去读旧 /tmp 路径则第一次就会返回 null)
    expect(consumeMacUpdateError()).toBeNull()
  })

  it('下载进行中再次点「检查更新」被忽略,不会清掉候选导致下载收尾报错', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, text: async () => YML })
    await updater.check()
    events = []

    // zip 请求先挂起,模拟下载正在路上;随后用户点了「检查更新」
    let rejectOrResolveZip!: (value: unknown) => void
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { rejectOrResolveZip = resolve }))
    const downloadingPromise = updater.download()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    await updater.check()
    // 下载中的 check 应直接返回:没有发起第 3 次请求,也没发出新的 checking 状态覆盖下载进度
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(events.filter((e) => e.status === 'checking')).toHaveLength(0)

    // 让 zip 下载失败收尾:仍应报正常的「下载失败:HTTP 500」,而不是读 null.version / null.htmlUrl 的 TypeError
    rejectOrResolveZip({ ok: false, status: 500 })
    await downloadingPromise
    expect(events.some((e) => e.status === 'error' && e.message === '下载失败:HTTP 500')).toBe(true)
    expect(events.some((e) => e.status === 'error' && e.message.includes('Cannot read properties'))).toBe(false)
  })

  it('mac install() 返回可 await 的 Promise(由调用方在脚本 spawn 完成后统一退出)', async () => {
    const p = updater.install()
    expect(p).toBeInstanceOf(Promise)
    await p
    expect(events[events.length - 1]).toEqual({ status: 'error', message: '请先检查更新' })
  })
})
