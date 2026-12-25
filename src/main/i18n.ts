import type { ResolvedLocale } from '../shared/locale'

const zh = {
  'transfer.badJson': '不是合法的 JSON 文件',
  'transfer.legacyVersion': '这是旧版(v0.7.x)配置文件,本版本已不再支持导入旧版配置',
  'transfer.badStructure': '文件结构无法识别',
  'transfer.missingArrays': '配置文件缺少 scripts 或 groups',
  'transfer.badScriptRecord': '脚本记录结构无效',
  'transfer.badScriptName': '脚本名称无效:{message}',
  'transfer.badScriptContent': '脚本内容无效:{message}',
  'transfer.missingScriptId': '脚本记录缺少 id',
  'transfer.badScriptOrder': '脚本「{name}」缺少有效的 order',
  'transfer.dupScriptId': '脚本 id 重复:{id}',
  'transfer.badGroupRecord': '分组记录结构无效',
  'transfer.badGroupName': '分组名称无效:{message}',
  'transfer.missingGroupId': '分组记录缺少 id',
  'transfer.badGroupOrder': '分组「{name}」缺少有效的 order',
  'transfer.dupGroupId': '分组 id 重复:{id}',
  'transfer.badMarker': '无法识别的文件类型标识',
  'transfer.missingShellPath': '自定义 shell 路径在本机不存在,已忽略:{path}',
  'transfer.unavailableShellId': '默认 shell 在本机不可用,已重置:{id}',

  'scripts.copySuffix': ' 副本',
  'scripts.copyExhausted': '无法生成可用的副本名称',
  'scripts.notFound': '脚本不存在: {id}',
  'scripts.groupNotFound': '分组不存在: {id}',
  'scripts.parentGroupNotFound': '父分组不存在: {id}',
  'scripts.moveToSelf': '不能把分组移动到自己',
  'scripts.moveToChild': '不能把分组移动到自己的子分组',

  'shell.notExecutable': '文件不存在或不可执行',
  'shell.execFailed': '文件无法执行或未返回版本信息',
  'shell.notFoundForScript': '找不到脚本指定的 shell({id}),请在脚本设置或应用设置中重新选择',
  'shell.noneDetected': '未检测到可用的 shell,请在设置中配置',
  'pty.startFailed': '终端启动失败: {message}',
  'pty.sessionNotFound': '终端会话不存在: {id}',

  'updater.prevInstallFailed': '上次自动更新未完成:{detail},请重新检查更新,仍失败时请手动下载安装',
  'updater.devMode': '开发模式不支持检查更新',
  'updater.checkFirst': '请先检查更新',
  'updater.downloading': '正在下载更新,请稍候',
  'updater.noArchAsset': '未找到适用于当前架构的更新包',
  'updater.noChecksum': '更新清单中没有 {asset} 的校验值,已打开下载页面,请手动安装',
  'updater.fetchReleaseFailed': '获取最新版本失败:HTTP {status}',
  'updater.noVersionInManifest': '更新清单中未找到版本号',
  'updater.downloadTimeout': '下载超时:超过 {seconds} 秒没有收到数据',
  'updater.downloadHttpFailed': '下载失败:HTTP {status}',
  'updater.shaMismatch': '更新包完整性校验失败(sha512 不匹配),已丢弃本次下载',
  'updater.noAppBundle': '更新包中未找到 .app',
  'updater.downloadMissing': '已下载的更新包不存在,请重新下载',
  'updater.cannotAutoInstall': '当前安装位置或权限不支持自动更新,已打开下载页面,请手动替换应用',
  'updater.installFailed': '安装更新失败:{detail},已打开下载页面,请手动替换应用',
  'updater.unknownError': '未知错误',

  'persist.backupDone': '原文件已备份到:\n{path}',
  'persist.backupFailed': '原文件自动备份失败(目录不可写或文件被占用),原文件仍保留在原位置未覆盖:\n{path}',
  'persist.corruptResetTitle': '配置文件已损坏,已备份并重置',
  'persist.corruptNoBackupTitle': '配置文件已损坏,自动备份未完成',
  'persist.corruptResetBodyBackup': '数据文件无法解析为 JSON。\n{notice}\n\n应用已以初始配置启动,可从备份文件中找回内容。',
  'persist.corruptResetBodyNoBackup': '数据文件无法解析为 JSON。\n{notice}\n\n当前会话暂以初始配置在内存中运行;请手动处理或备份原文件后再保存。',
  'persist.externalCorruptTitle': '配置文件被外部改坏,已备份并恢复',
  'persist.externalCorruptBody': '{notice}\n\n当前编辑的数据已重新写入文件并继续生效。',
  'app.startupFailed': 'EasyOps 启动失败',
  'settings.invalidTheme': '无效的主题值: {value}',
  'settings.invalidLanguage': '无效的语言设置: {value}',
  'updater.copyFailed': '拷贝新版本失败',
  'updater.replaceFailed': '替换新版本失败'
} as const

export type MainMessageKey = keyof typeof zh

const en: Record<MainMessageKey, string> = {
  'transfer.badJson': 'Not a valid JSON file',
  'transfer.legacyVersion': 'This is a legacy (v0.7.x) config file, which this version no longer supports',
  'transfer.badStructure': 'Unrecognized file structure',
  'transfer.missingArrays': 'Config file is missing scripts or groups',
  'transfer.badScriptRecord': 'Invalid script record structure',
  'transfer.badScriptName': 'Invalid script name: {message}',
  'transfer.badScriptContent': 'Invalid script content: {message}',
  'transfer.missingScriptId': 'Script record is missing id',
  'transfer.badScriptOrder': 'Script "{name}" is missing a valid order',
  'transfer.dupScriptId': 'Duplicate script id: {id}',
  'transfer.badGroupRecord': 'Invalid group record structure',
  'transfer.badGroupName': 'Invalid group name: {message}',
  'transfer.missingGroupId': 'Group record is missing id',
  'transfer.badGroupOrder': 'Group "{name}" is missing a valid order',
  'transfer.dupGroupId': 'Duplicate group id: {id}',
  'transfer.badMarker': 'Unrecognized file type marker',
  'transfer.missingShellPath': 'Custom shell path does not exist on this machine; ignored: {path}',
  'transfer.unavailableShellId': 'Default shell is not available on this machine; reset: {id}',

  'scripts.copySuffix': ' Copy',
  'scripts.copyExhausted': 'Could not generate an available copy name',
  'scripts.notFound': 'Script not found: {id}',
  'scripts.groupNotFound': 'Group not found: {id}',
  'scripts.parentGroupNotFound': 'Parent group not found: {id}',
  'scripts.moveToSelf': 'Cannot move a group into itself',
  'scripts.moveToChild': 'Cannot move a group into its own subgroup',

  'shell.notExecutable': 'File does not exist or is not executable',
  'shell.execFailed': 'File could not be executed or did not return version info',
  'shell.notFoundForScript': 'Shell specified by script ({id}) was not found. Re-select it in script settings or app settings.',
  'shell.noneDetected': 'No usable shell detected. Please configure one in Settings.',
  'pty.startFailed': 'Failed to start terminal: {message}',
  'pty.sessionNotFound': 'Terminal session not found: {id}',

  'updater.prevInstallFailed': 'Last automatic update did not finish: {detail}. Check for updates again; if it still fails, download and install manually.',
  'updater.devMode': 'Update check is not supported in development mode',
  'updater.checkFirst': 'Please check for updates first',
  'updater.downloading': 'Downloading update, please wait',
  'updater.noArchAsset': 'No update package found for the current architecture',
  'updater.noChecksum': 'Checksum for {asset} is missing from the update manifest. Opened the download page for manual installation.',
  'updater.fetchReleaseFailed': 'Failed to fetch latest version: HTTP {status}',
  'updater.noVersionInManifest': 'Version number not found in update manifest',
  'updater.downloadTimeout': 'Download timed out: no data received for over {seconds} seconds',
  'updater.downloadHttpFailed': 'Download failed: HTTP {status}',
  'updater.shaMismatch': 'Update package integrity check failed (sha512 mismatch); download discarded',
  'updater.noAppBundle': '.app not found in update package',
  'updater.downloadMissing': 'Downloaded update package no longer exists. Please download again.',
  'updater.cannotAutoInstall': 'Current install location or permissions do not allow automatic update. Opened the download page to replace manually.',
  'updater.installFailed': 'Failed to install update: {detail}. Opened the download page to replace manually.',
  'updater.unknownError': 'Unknown error',

  'persist.backupDone': 'Original file backed up to:\n{path}',
  'persist.backupFailed': 'Automatic backup failed (directory not writable or file in use). Original file is left untouched at:\n{path}',
  'persist.corruptResetTitle': 'Config file corrupted; backed up and reset',
  'persist.corruptNoBackupTitle': 'Config file corrupted; backup incomplete',
  'persist.corruptResetBodyBackup': 'The data file is not valid JSON.\n{notice}\n\nThe app started with default settings; you can recover content from the backup file.',
  'persist.corruptResetBodyNoBackup': 'The data file is not valid JSON.\n{notice}\n\nThis session is running with default settings in memory. Back up the original file manually before saving.',
  'persist.externalCorruptTitle': 'Config file was corrupted externally; backed up and restored',
  'persist.externalCorruptBody': '{notice}\n\nYour current data has been written back to the file and remains active.',
  'app.startupFailed': 'EasyOps failed to start',
  'settings.invalidTheme': 'Invalid theme value: {value}',
  'settings.invalidLanguage': 'Invalid language setting: {value}',
  'updater.copyFailed': 'Failed to copy the new version',
  'updater.replaceFailed': 'Failed to replace with the new version'
}

export function mt(
  key: MainMessageKey,
  locale: ResolvedLocale = 'zh',
  vars?: Record<string, string | number>
): string {
  const template = locale === 'en' ? en[key] : zh[key]
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    vars[name] !== undefined ? String(vars[name]) : match
  )
}
