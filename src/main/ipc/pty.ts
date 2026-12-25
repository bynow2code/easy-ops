import { ipcMain } from 'electron'
import type { PtyManager } from '../pty/manager'
import { createShellResolver } from '../pty/shellResolver'
import type { ShellInfo } from '../../shared/types'
import type { SettingsStore } from '../store/settings'
import { resolveAppLocale } from '../systemLocale'

export function registerPtyIpc(manager: PtyManager, settings: SettingsStore, detect: () => Promise<ShellInfo[]>): void {
  // 执行脚本时的系统 shell 探测结果短缓存:避免每点一次 ▶ 就拉起一批 --version / wsl.exe 子进程。
  // 设置弹窗的 shell:detect 不走此缓存,手动「重新检测」仍拿最新结果。
  const DETECT_TTL_MS = 30_000
  let detectCache: { at: number; shells: ShellInfo[] } | null = null
  const cacheFresh = (): boolean => detectCache !== null && Date.now() - detectCache.at < DETECT_TTL_MS

  const detectForRun = async (): Promise<ShellInfo[]> => {
    if (detectCache && cacheFresh()) return detectCache.shells
    const shells = await detect()
    detectCache = { at: Date.now(), shells }
    return shells
  }

  const resolveShell = createShellResolver({
    detect: detectForRun,
    getCustomShells: () => settings.get().customShells,
    getPreferredShellId: () => settings.get().shellId,
    getLocale: () => resolveAppLocale(settings.get().language)
  })

  ipcMain.handle(
    'pty:start',
    async (_event, payload: { scriptId: string; scriptName: string; content: string; shellId: string | null }) => {
      // 在 resolveShell 前记录是否用了缓存:detectForRun 内部新写入的缓存时间戳也是最新的,
      // 事后看 cacheFresh() 会把「冷缓存刚探过失败」误判成旧缓存而白白重探一遍
      const hadFreshCache = cacheFresh()
      let shell: ShellInfo
      try {
        shell = await resolveShell(payload.shellId)
      } catch (err) {
        // 只有本轮吃的是旧缓存、缓存期内可能新出现目标 shell 时才清缓存重探一次;冷缓存刚真探过直接报错
        if (!hadFreshCache) throw err
        detectCache = null
        shell = await resolveShell(payload.shellId)
      }
      return manager.start({
        scriptId: payload.scriptId,
        scriptName: payload.scriptName,
        content: payload.content,
        shell: { path: shell.path, args: shell.args }
      })
    }
  )

  ipcMain.handle('pty:write', (_event, payload: { runId: string; data: string }) => {
    manager.write(payload.runId, payload.data)
  })

  ipcMain.handle('pty:resize', (_event, payload: { runId: string; cols: number; rows: number }) => {
    manager.resize(payload.runId, payload.cols, payload.rows)
  })

  ipcMain.handle('pty:close', async (_event, payload: { runId: string }) => {
    await manager.close(payload.runId)
  })

  ipcMain.handle('pty:closeAll', async () => {
    await manager.closeAll()
  })
}
