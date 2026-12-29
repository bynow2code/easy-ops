import { describe, expect, it } from 'vitest'
import type { Group, Script } from '../../src/shared/types'
import { dirtyDrafts, isDraftDirty } from '../../src/renderer/src/utils/drafts'
import { groupSubtreeIds } from '../../src/renderer/src/utils/groupTree'

const script = (id: string, content: string): Script => ({
  id,
  name: id,
  content,
  groupId: null,
  shellId: null,
  order: 0,
  createdAt: '',
  updatedAt: ''
})

describe('草稿未保存判定(全应用唯一口径)', () => {
  it('草稿存在且不等于已存内容才算脏;改了又改回原值不算脏', () => {
    expect(isDraftDirty(script('a', 'v1'), 'v2')).toBe(true)
    expect(isDraftDirty(script('a', 'v1'), 'v1')).toBe(false)
    expect(isDraftDirty(script('a', 'v1'), undefined)).toBe(false)
    expect(isDraftDirty(undefined, 'v2')).toBe(false)
  })

  it('dirtyDrafts 只返回脏草稿的 id 与值,忽略已删脚本与干净草稿', () => {
    const list = [script('a', 'v1'), script('b', 'x')]
    expect(dirtyDrafts({ a: 'v2', b: 'x', gone: 'orphan' }, list)).toEqual([{ id: 'a', value: 'v2' }])
  })
})

describe('groupSubtreeIds(删除分组的影响面)', () => {
  const g = (id: string, parentId: string | null): Group => ({
    id,
    name: id,
    parentId,
    order: 0,
    createdAt: ''
  })

  it('包含根分组自身与所有后代分组,不含兄弟或父级', () => {
    const groups = [g('root', null), g('child', 'root'), g('grand', 'child'), g('sibling', null)]
    expect([...groupSubtreeIds(groups, 'root')].sort()).toEqual(['child', 'grand', 'root'])
  })

  it('即使脏数据成环也能终止', () => {
    const groups = [g('a', 'b'), g('b', 'a')]
    expect([...groupSubtreeIds(groups, 'a')].sort()).toEqual(['a', 'b'])
  })
})
