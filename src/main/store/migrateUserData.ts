import * as fs from 'node:fs'
import * as path from 'node:path'

const OLD_DIR_NAME = 'easyops'
const NEW_DIR_NAME = 'scriptman'
const STORE_FILE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['easyops-scripts.json', 'scriptman-scripts.json'],
  ['easyops-settings.json', 'scriptman-settings.json']
]
const OLD_STORE_BASENAMES = new Set(STORE_FILE_PAIRS.map(([oldName]) => oldName))
const OLD_PARTITION_PREFIX = 'easyops-web-'
const NEW_PARTITION_PREFIX = 'scriptman-web-'

/**
 * 品牌从 EasyOps 更名为 Scriptman 后的首次启动静默迁移。
 * 必须在单实例锁(app.requestSingleInstanceLock,锁文件位于 userData 内)与 electron-store 初始化之前调用。
 *
 * 安全原则:
 * - 目标已存在时绝不覆盖:新目录已存在时只补齐缺失文件与缺失分区目录;
 * - 核心 JSON 与分区兜底拷贝都先落临时路径(.migrating)再 rename 成目标名,半截临时产物绝不被误判为「已迁移」;
 * - 整目录 rename 失败退回 cpSync(排除核心 JSON 交给原子步)而不删旧目录,旧目录留作保底备份;
 * - 任何异常只记日志不上抛:迁移失败也不能让应用启动崩溃,用户原数据仍在。
 */
export function migrateLegacyUserData(appDataDir: string): void {
  try {
    const oldDir = path.join(appDataDir, OLD_DIR_NAME)
    const newDir = path.join(appDataDir, NEW_DIR_NAME)

    // 1. 全新 scriptman 数据目录尚不存在且旧目录存在:整体原子搬移(rename 同盘移动,分区缓存/LocalStorage 一起带走)
    if (!fs.existsSync(newDir) && fs.existsSync(oldDir)) {
      try {
        fs.renameSync(oldDir, newDir)
      } catch {
        fs.cpSync(oldDir, newDir, {
          recursive: true,
          filter: (src) => !OLD_STORE_BASENAMES.has(path.relative(oldDir, src))
        })
      }
    }

    if (!fs.existsSync(newDir)) return

    // 2. 补齐/改名脚本与设置 JSON:先拷到 .migrating 临时文件再原子 rename,成功后才删源文件
    for (const [oldName, newName] of STORE_FILE_PAIRS) {
      const target = path.join(newDir, newName)
      if (fs.existsSync(target)) continue
      const inNew = path.join(newDir, oldName)
      const inOld = path.join(oldDir, oldName)
      const src = fs.existsSync(inNew) ? inNew : fs.existsSync(inOld) ? inOld : null
      if (!src) continue
      try {
        const tmp = `${target}.migrating`
        fs.copyFileSync(src, tmp)
        fs.renameSync(tmp, target)
        fs.rmSync(src, { force: true })
      } catch (err) {
        console.error('[Scriptman] 迁移配置文件失败:', target, err)
      }
    }

    // 3. 迁移 <webview> 持久化分区目录:目标恒在新目录的 Partitions 下(与旧目录是否残留解耦)
    migratePartitions(newDir, oldDir)
  } catch (err) {
    console.error('[Scriptman] 用户数据目录迁移失败,将使用新目录启动(旧数据未删):', err)
  }
}

function migratePartitions(newDir: string, oldDir: string): void {
  const targetParent = path.join(newDir, 'Partitions')
  for (const sourceDir of [path.join(newDir, 'Partitions'), path.join(oldDir, 'Partitions')]) {
    let entries: string[] = []
    try {
      entries = fs.readdirSync(sourceDir)
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.startsWith(OLD_PARTITION_PREFIX)) continue
      const suffix = entry.slice(OLD_PARTITION_PREFIX.length)
      const target = path.join(targetParent, NEW_PARTITION_PREFIX + suffix)
      try {
        if (fs.existsSync(target)) continue
        fs.mkdirSync(targetParent, { recursive: true })
        const src = path.join(sourceDir, entry)
        try {
          fs.renameSync(src, target)
        } catch {
          // 退回拷贝:先清掉可能的旧临时残留,拷到 .migrating 再整体改名,不留半截目标目录
          const tmp = `${target}.migrating`
          fs.rmSync(tmp, { recursive: true, force: true })
          fs.cpSync(src, tmp, { recursive: true })
          fs.renameSync(tmp, target)
        }
      } catch (err) {
        console.error('[Scriptman] 迁移网页登录分区失败:', entry, err)
      }
    }
  }
}
