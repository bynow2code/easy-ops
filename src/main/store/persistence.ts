import Store from 'electron-store'
import { app, dialog } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'

export interface Persistence<T> {
  read: () => T
  write: (next: T) => void
}

const isSyntaxError = (err: unknown): boolean =>
  err instanceof SyntaxError || (err as { name?: string } | null)?.name === 'SyntaxError'

/**
 * 约束与 electron-store 自身一致(`Record<string, any>` 允许 interface 类型;`unknown` 不允许)。
 *
 * 底层 conf 每次 get/set 都会重新同步读盘解析 JSON:文件语法损坏时构造函数和读写都会抛 SyntaxError。
 * 这里保留内存快照,并对坏 JSON 先改名备份(.corrupt-*.bak,绝不直接清空覆盖原数据)再用默认值/当前数据重建,
 * 同时弹框告知用户备份位置。非解析类写盘错误(如磁盘满/权限不足)原样上抛,绝不让上层误以为已保存。
 */
export function createElectronStore<T extends Record<string, any>>(
  name: string,
  defaults: T,
  key: string
): Persistence<T> {
  const filePath = path.join(app.getPath('userData'), `${name}.json`)
  let store: Store<T> | null = null
  let cache: T = defaults

  const backupCorruptFile = (): string | null => {
    const backupPath = `${filePath}.corrupt-${Date.now()}.bak`
    try {
      fs.renameSync(filePath, backupPath)
      return backupPath
    } catch {
      // 改名失败(目录不可写/文件被占用)时如实返回 null,弹窗不能谎称已备份到不存在的路径
      return null
    }
  }

  const backupNotice = (backupPath: string | null): string =>
    backupPath
      ? `原文件已备份到:\n${backupPath}`
      : `原文件自动备份失败(目录不可写或文件被占用),原文件仍保留在原位置未覆盖:\n${filePath}`

  try {
    // 不传 defaults 给 Store:否则 conf 会把 defaults 在 JSON 根层也写一份死副本,与 key('data') 里的真数据并存
    store = new Store<T>({ name })
    const rawStore = store.store as Record<string, unknown>
    // 旧版本落盘留下的根层死键(scripts/theme 等)一次性清掉,只保留 data 键;只多写这一次
    if (Object.keys(rawStore).some((k) => k !== key)) {
      store.store = (key in rawStore ? { [key]: rawStore[key] } : {}) as T
    }
    cache = (store.get(key) as T) ?? defaults
  } catch (err) {
    if (!isSyntaxError(err)) throw err
    const backupPath = backupCorruptFile()
    try {
      store = new Store<T>({ name })
      store.set(key, defaults)
      cache = defaults
    } catch {
      // 磁盘仍不可写:cache 保留默认值供本次运行使用,首次真正写盘时还会再尝试落盘
      store = null
    }
    dialog.showErrorBox(
      backupPath ? '配置文件已损坏,已备份并重置' : '配置文件已损坏,自动备份未完成',
      backupPath
        ? `数据文件无法解析为 JSON。\n${backupNotice(backupPath)}\n\n应用已以初始配置启动,可从备份文件中找回内容。`
        : `数据文件无法解析为 JSON。\n${backupNotice(backupPath)}\n\n当前会话暂以初始配置在内存中运行;请手动处理或备份原文件后再保存。`
    )
  }

  return {
    read: () => structuredClone(cache),
    write: (next) => {
      try {
        if (!store) store = new Store<T>({ name })
        store.set(key, next)
      } catch (err) {
        if (!isSyntaxError(err)) throw err
        // 运行中文件被外部改坏:备份坏文件后重建再写一次;仍失败则异常自然上抛,不假报成功
        const backupPath = backupCorruptFile()
        store = null
        store = new Store<T>({ name })
        store.set(key, next)
        dialog.showErrorBox(
          '配置文件被外部改坏,已备份并恢复',
          `${backupNotice(backupPath)}\n\n当前编辑的数据已重新写入文件并继续生效。`
        )
      }
      cache = structuredClone(next)
    }
  }
}

export function createMemoryPersistence<T>(initial: T): Persistence<T> {
  let data = initial
  return {
    read: () => data,
    write: (next) => {
      data = next
    }
  }
}
