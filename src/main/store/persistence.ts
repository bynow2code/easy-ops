import Store from 'electron-store'
import { app, dialog } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ResolvedLocale } from '../../shared/locale'
import { mt } from '../i18n'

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
  key: string,
  options?: { getLocale?: () => ResolvedLocale }
): Persistence<T> {
  const loc = (): ResolvedLocale => options?.getLocale?.() ?? 'zh'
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
      ? mt('persist.backupDone', loc(), { path: backupPath })
      : mt('persist.backupFailed', loc(), { path: filePath })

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
      mt(backupPath ? 'persist.corruptResetTitle' : 'persist.corruptNoBackupTitle', loc()),
      mt(backupPath ? 'persist.corruptResetBodyBackup' : 'persist.corruptResetBodyNoBackup', loc(), {
        notice: backupNotice(backupPath)
      })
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
          mt('persist.externalCorruptTitle', loc()),
          mt('persist.externalCorruptBody', loc(), { notice: backupNotice(backupPath) })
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
