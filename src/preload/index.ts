import { clipboard, contextBridge, ipcRenderer } from 'electron'
import type { Group, Script, Settings, ShellInfo } from '../shared/types'

const api = {
  app: {
    info: (): Promise<{ version: string; repo: string; platform: string; packaged: boolean }> =>
      ipcRenderer.invoke('app:info'),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', { url })
  },
  clipboard: {
    // 终端「复制选中内容」用。走 Electron 的 clipboard 而不是 navigator.clipboard:
    // 渲染层跑在 file:// 下,Web Clipboard 的写入要安全上下文 + 权限,失败还只能静默吞掉;
    // 这个模块同步写、无权限概念,按键触发即可靠落地
    writeText: (text: string): void => clipboard.writeText(text)
  },
  win: {
    // 自绘标题栏(titleBarStyle: 'hidden')的窗口控件;macOS 用系统红绿灯,不消费这些
    minimize: (): Promise<void> => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke('win:toggleMaximize'),
    close: (): Promise<void> => ipcRenderer.invoke('win:close')
  },
  scripts: {
    list: (): Promise<Script[]> => ipcRenderer.invoke('script:list'),
    create: (input: {
      name: string
      content: string
      groupId: string | null
      shellId: string | null
    }): Promise<Script> => ipcRenderer.invoke('script:create', input),
    update: (id: string, patch: Partial<Script>): Promise<Script> => ipcRenderer.invoke('script:update', { id, patch }),
    duplicate: (id: string): Promise<Script> => ipcRenderer.invoke('script:duplicate', { id }),
    remove: (id: string): Promise<void> => ipcRenderer.invoke('script:delete', { id }),
    reorder: (ids: string[]): Promise<void> => ipcRenderer.invoke('script:reorder', { ids })
  },
  groups: {
    list: (): Promise<Group[]> => ipcRenderer.invoke('group:list'),
    create: (name: string, parentId?: string | null): Promise<Group> =>
      ipcRenderer.invoke('group:create', { name, parentId: parentId ?? null }),
    update: (id: string, name: string): Promise<Group> => ipcRenderer.invoke('group:update', { id, name }),
    remove: (id: string): Promise<void> => ipcRenderer.invoke('group:delete', { id }),
    move: (id: string, parentId: string | null): Promise<void> =>
      ipcRenderer.invoke('group:move', { id, parentId: parentId ?? null }),
    reorder: (ids: string[]): Promise<void> => ipcRenderer.invoke('group:reorder', { ids })
  },
  shell: {
    detect: (): Promise<ShellInfo[]> => ipcRenderer.invoke('shell:detect'),
    validate: (path: string): Promise<{ valid: boolean; version?: string; reason?: string }> =>
      ipcRenderer.invoke('shell:validate', { path }),
    browse: (): Promise<string | null> => ipcRenderer.invoke('shell:browse')
  },
  pty: {
    start: (input: { scriptId: string; scriptName: string; content: string; shellId: string | null }): Promise<{
      runId: string
      title: string
    }> => ipcRenderer.invoke('pty:start', input),
    write: (runId: string, data: string): Promise<void> => ipcRenderer.invoke('pty:write', { runId, data }),
    resize: (runId: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke('pty:resize', { runId, cols, rows }),
    close: (runId: string): Promise<void> => ipcRenderer.invoke('pty:close', { runId }),
    closeAll: (): Promise<void> => ipcRenderer.invoke('pty:closeAll'),
    onData: (listener: (payload: { runId: string; chunk: string }) => void): (() => void) => {
      const handler = (_e: unknown, payload: { runId: string; chunk: string }): void => listener(payload)
      ipcRenderer.on('pty:data', handler)
      return () => ipcRenderer.removeListener('pty:data', handler)
    },
    onExit: (listener: (payload: { runId: string; exitCode: number; signal: number | null }) => void): (() => void) => {
      const handler = (_e: unknown, payload: { runId: string; exitCode: number; signal: number | null }): void =>
        listener(payload)
      ipcRenderer.on('pty:exit', handler)
      return () => ipcRenderer.removeListener('pty:exit', handler)
    }
  },
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:update', { patch })
  },
  update: {
    check: (): Promise<void> => ipcRenderer.invoke('update:check'),
    download: (): Promise<void> => ipcRenderer.invoke('update:download'),
    install: (): Promise<void> => ipcRenderer.invoke('update:install'),
    lastEvent: (): Promise<unknown> => ipcRenderer.invoke('update:lastEvent'),
    onEvent: (listener: (event: unknown) => void): (() => void) => {
      const handler = (_e: unknown, event: unknown): void => listener(event)
      ipcRenderer.on('update:event', handler)
      return () => ipcRenderer.removeListener('update:event', handler)
    }
  },
  config: {
    export: (): Promise<{ canceled: boolean; path?: string }> => ipcRenderer.invoke('config:export'),
    import: (): Promise<{
      canceled: boolean
      stats?: { imported: number; groups: number; warnings: string[] }
    }> => ipcRenderer.invoke('config:import')
  },
  ai: {
    /**
     * 往指定 webview 的输入框插入文本(走 CDP 的 Input.insertText)。
     * 调用方必须先在页面内聚焦输入框(见 WebPanel 的 FOCUS_COMPOSER_SCRIPT):
     * 主进程只负责协议级插入,不做任何 DOM 判断。
     */
    insertText: (webContentsId: number, text: string): Promise<{ ok: boolean; reason?: string }> =>
      ipcRenderer.invoke('ai:insertText', { webContentsId, text })
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
