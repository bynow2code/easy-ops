import type { Script } from '../../../shared/types'

/** 未保存草稿判定唯一口径:草稿存在且不等于已存内容(改了又改回原值不算脏) */
export function isDraftDirty(script: Script | undefined, draft: string | undefined): boolean {
  return script !== undefined && draft !== undefined && draft !== script.content
}

/** 取脏草稿的 id 与值:用 Map 按 id 索引一次,避免 O(草稿数 × 脚本数) 的 find;自动忽略孤儿草稿 */
export function dirtyDrafts(
  contentDrafts: Readonly<Record<string, string>>,
  scripts: readonly Script[]
): Array<{ id: string; value: string }> {
  const byId = new Map(scripts.map((s) => [s.id, s]))
  const result: Array<{ id: string; value: string }> = []
  for (const [id, value] of Object.entries(contentDrafts)) {
    if (isDraftDirty(byId.get(id), value)) result.push({ id, value })
  }
  return result
}
