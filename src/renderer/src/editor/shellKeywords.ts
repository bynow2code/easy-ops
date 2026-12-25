import type { Completion } from '@codemirror/autocomplete'
import type { ResolvedLocale } from '../../../shared/locale'
import { useI18nStore } from '../i18n'

/** [命令, 中文说明, 英文说明] */
type Entry = [string, string, string]

const BUILTINS: Entry[] = [
  ['cd', '切换目录', 'Change directory'],
  ['echo', '输出文本', 'Print text'],
  ['export', '导出环境变量', 'Export environment variable'],
  ['source', '在当前 shell 执行文件', 'Run file in current shell'],
  ['alias', '定义别名', 'Define an alias'],
  ['unalias', '删除别名', 'Remove an alias'],
  ['set', '设置 shell 选项', 'Set shell options'],
  ['unset', '删除变量', 'Unset a variable'],
  ['read', '读取输入', 'Read input'],
  ['exit', '退出 shell', 'Exit shell'],
  ['return', '从函数返回', 'Return from function'],
  ['eval', '求值并执行', 'Evaluate and execute'],
  ['exec', '替换当前进程', 'Replace current process'],
  ['type', '查看命令类型', 'Describe command type'],
  ['which', '查找命令路径', 'Locate command path'],
  ['history', '命令历史', 'Command history']
]

const COMMON: Entry[] = [
  ['ls', '列出目录内容', 'List directory contents'],
  ['pwd', '显示当前目录', 'Print working directory'],
  ['mkdir', '创建目录', 'Create directory'],
  ['rm', '删除文件', 'Remove files'],
  ['cp', '复制', 'Copy files'],
  ['mv', '移动或重命名', 'Move or rename'],
  ['cat', '查看文件内容', 'Concatenate / show files'],
  ['less', '分页查看', 'View page by page'],
  ['head', '查看开头', 'Show first lines'],
  ['tail', '查看结尾', 'Show last lines'],
  ['grep', '文本搜索', 'Search text with regex'],
  ['find', '查找文件', 'Find files'],
  ['sed', '流编辑器', 'Stream editor'],
  ['awk', '文本处理', 'Pattern processing'],
  ['sort', '排序', 'Sort lines'],
  ['uniq', '去重', 'Filter duplicate lines'],
  ['wc', '统计行数与字数', 'Count lines and words'],
  ['chmod', '修改权限', 'Change permissions'],
  ['chown', '修改属主', 'Change owner'],
  ['ps', '查看进程', 'Report processes'],
  ['kill', '结束进程', 'Send signal to process'],
  ['df', '磁盘占用', 'Disk space usage'],
  ['du', '目录大小', 'Directory size'],
  ['tar', '打包与解包', 'Archive / extract'],
  ['curl', 'HTTP 请求', 'Transfer URL (HTTP etc.)'],
  ['ssh', '远程登录', 'Remote login (SSH)'],
  ['rsync', '同步文件', 'Sync files'],
  ['docker', '容器管理', 'Manage containers'],
  ['git', '版本控制', 'Version control'],
  ['npm', 'Node 包管理', 'Node package manager'],
  ['node', '运行 Node', 'Run Node.js'],
  ['python3', '运行 Python', 'Run Python']
]

const ALL = [...BUILTINS, ...COMMON]

function toCompletion(locale: ResolvedLocale): (entry: Entry) => Completion {
  return ([label, zhDetail, enDetail]) => ({
    label,
    type: 'keyword',
    detail: locale === 'en' ? enDetail : zhDetail
  })
}

export function buildShellKeywords(locale: ResolvedLocale): Completion[] {
  return ALL.map(toCompletion(locale))
}

/** 静态中文列表(仅作兼容导出与测试引用);动态界面请走 completionsFor */
export const SHELL_KEYWORDS: Completion[] = buildShellKeywords('zh')

const MAX_RESULTS = 20

/**
 * 按前缀补全;locale 省略时实时读当前界面语言(i18n store),
 * 这样 CodeMirror 的 completion source 不必随语言切换重建编辑器实例。
 */
export function completionsFor(prefix: string, locale?: ResolvedLocale): Completion[] {
  if (!prefix) return []
  const active = locale ?? useI18nStore.getState().locale
  const lower = prefix.toLowerCase()
  return ALL.map(toCompletion(active))
    .filter((k) => k.label.toLowerCase().startsWith(lower))
    .slice(0, MAX_RESULTS)
}
