import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useAppStore } from '../store/useAppStore'
import { SETTINGS_CHANGED_EVENT } from '../utils/appEvents'
import { useDebouncedSettingWrite } from './useDebouncedSettingWrite'

/**
 * 侧栏目录折叠态与持久化:
 * - 挂载与导入配置(SETTINGS_CHANGED_EVENT)后从 settings 读入并按现存分组剪枝;
 * - 读入与 reload 绑定(Promise.all),防止目录尚未进 store 时把已存折叠 id 全剪空;
 * - 读失败放弃本次会话持久化(不翻 loaded),绝不把空集合写盘覆盖用户已存状态。
 */
export function useCollapsedGroups(): {
  collapsedIds: ReadonlySet<string>
  setCollapsedIds: Dispatch<SetStateAction<ReadonlySet<string>>>
} {
  const reload = useAppStore((s) => s.reload)
  const groups = useAppStore((s) => s.groups)
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [collapsedLoaded, setCollapsedLoaded] = useState(false)
  const lastWrittenRef = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const [settings] = await Promise.all([window.api.settings.get(), reload()])
        if (cancelled) return
        const stored = Array.isArray(settings.collapsedGroupIds) ? settings.collapsedGroupIds : []
        const valid = new Set(useAppStore.getState().groups.map((g) => g.id))
        const pruned = stored.filter((id) => valid.has(id))
        setCollapsedIds(new Set(pruned))
        lastWrittenRef.current = JSON.stringify(pruned)
        setCollapsedLoaded(true)
      } catch (err) {
        console.error('[Sidebar] 折叠状态读取失败,本次会话不再持久化折叠状态:', err)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reload])

  // 写盘前滤除已删除目录的 id;与 lastWritten 相同则跳过(幂等读入回写)
  const snapshot = useMemo(() => {
    const valid = new Set(groups.map((g) => g.id))
    return JSON.stringify([...collapsedIds].filter((id) => valid.has(id)))
  }, [collapsedIds, groups])

  useDebouncedSettingWrite(
    collapsedLoaded,
    snapshot,
    () => window.api.settings.update({ collapsedGroupIds: JSON.parse(snapshot) as string[] }),
    lastWrittenRef,
    '[Sidebar] 折叠状态写盘失败:'
  )

  useEffect(() => {
    const onSettingsChanged = (): void => {
      void window.api.settings
        .get()
        .then((settings) => {
          const valid = new Set(useAppStore.getState().groups.map((g) => g.id))
          const stored = Array.isArray(settings.collapsedGroupIds) ? settings.collapsedGroupIds : []
          const pruned = stored.filter((id) => valid.has(id))
          setCollapsedIds(new Set(pruned))
          lastWrittenRef.current = JSON.stringify(pruned)
          setCollapsedLoaded(true)
        })
        .catch((err) => {
          console.error('[Sidebar] 导入后折叠状态读取失败:', err)
        })
    }
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
  }, [])

  return { collapsedIds, setCollapsedIds }
}
