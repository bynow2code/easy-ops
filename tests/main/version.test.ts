import { execFile } from 'node:child_process'
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildReplaceScript,
  compareVersions,
  decideMacUpdateAction,
  deriveAppPath,
  normalizeVersion,
  parseLatestMacChecksums
} from '../../src/main/updater/version'

const runFile = promisify(execFile)

describe('normalizeVersion', () => {
  it('去掉前缀 v', () => {
    expect(normalizeVersion('v1.2.3')).toBe('1.2.3')
  })

  it('保留纯数字版本号', () => {
    expect(normalizeVersion('1.2.3')).toBe('1.2.3')
  })
})

describe('compareVersions', () => {
  it('主版本更大时返回 1', () => {
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1)
  })

  it('相等返回 0', () => {
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
  })

  it('补丁版本更小时返回 -1', () => {
    expect(compareVersions('1.2.3', '1.2.4')).toBe(-1)
  })

  it('忽略 v 前缀', () => {
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0)
  })

  it('段数不同时按缺失段为 0 比较', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0)
    expect(compareVersions('1.2.1', '1.2')).toBe(1)
  })
})

describe('decideMacUpdateAction', () => {
  it('应用位于 /Applications 且有写权限时可自动替换', () => {
    expect(
      decideMacUpdateAction({ appPath: '/Applications/EasyOps.app', canWriteTarget: true })
    ).toBe('auto-replace')
  })

  it('应用不在 /Applications 时回退为引导手动下载', () => {
    expect(decideMacUpdateAction({ appPath: '/Users/x/Downloads/EasyOps.app', canWriteTarget: true })).toBe(
      'manual-download'
    )
  })

  it('无写权限时回退为引导手动下载', () => {
    expect(
      decideMacUpdateAction({ appPath: '/Applications/EasyOps.app', canWriteTarget: false })
    ).toBe('manual-download')
  })

  it('路径同时满足但权限不足时不得自动替换', () => {
    expect(decideMacUpdateAction({ appPath: '/Applications/EasyOps.app', canWriteTarget: false })).not.toBe(
      'auto-replace'
    )
  })

  it('四种输入组合均落到预期动作', () => {
    const apps = ['/Applications/EasyOps.app', '/Users/x/Downloads/EasyOps.app']
    const cases = [
      { input: { appPath: apps[0], canWriteTarget: true }, expected: 'auto-replace' },
      { input: { appPath: apps[0], canWriteTarget: false }, expected: 'manual-download' },
      { input: { appPath: apps[1], canWriteTarget: true }, expected: 'manual-download' },
      { input: { appPath: apps[1], canWriteTarget: false }, expected: 'manual-download' }
    ] as const

    for (const item of cases) {
      expect(decideMacUpdateAction(item.input)).toBe(item.expected)
    }
  })
})

describe('deriveAppPath', () => {
  it('打包运行(app.asar)时剥到 .app 层级', () => {
    expect(deriveAppPath('/Applications/EasyOps.app/Contents/Resources/app.asar')).toBe('/Applications/EasyOps.app')
  })

  it('非 /Applications 的包同样能剥到 .app 层级', () => {
    expect(deriveAppPath('/Users/x/Downloads/EasyOps.app/Contents/Resources/app.asar')).toBe(
      '/Users/x/Downloads/EasyOps.app'
    )
  })

  it('正则失配时原样返回,不吞掉路径', () => {
    expect(deriveAppPath('/Users/arthur/www/easy-ops/out/main')).toBe('/Users/arthur/www/easy-ops/out/main')
    expect(deriveAppPath('/Applications/EasyOps.app/Contents/Resources/app.asar.unpacked')).toBe(
      '/Applications/EasyOps.app/Contents/Resources/app.asar.unpacked'
    )
  })

  it('剥解结果决定 auto-replace 能否成立', () => {
    const appPath = deriveAppPath('/Applications/EasyOps.app/Contents/Resources/app.asar')
    expect(decideMacUpdateAction({ appPath, canWriteTarget: true })).toBe('auto-replace')
  })
})

describe('buildReplaceScript', () => {
  const ERROR_FILE = '/tmp/easyops-update-error.log'
  const build = (): { script: string; appPath: string; extractedAppPath: string; workDir: string } => {
    const appPath = '/Applications/EasyOps.app'
    const extractedAppPath = '/tmp/easyops-update-abc/extract/EasyOps.app'
    const workDir = '/tmp/easyops-update-abc'
    return {
      script: buildReplaceScript({ appPath, extractedAppPath, workDir, errorFile: ERROR_FILE }),
      appPath,
      extractedAppPath,
      workDir
    }
  }

  it('先把新版本拷到 .new,再把旧包改名为每次运行唯一的备份目录(不先 rm 旧包),最后改名就位', () => {
    const { script, appPath, extractedAppPath } = build()
    const copyLine = `ditto '${extractedAppPath}' '${appPath}.new'`
    const backupLine = `mv '${appPath}' "$BACKUP"`
    const moveLine = `mv '${appPath}.new' '${appPath}'`

    expect(script).toContain(`BACKUP='${appPath}'.old-`)
    expect(script).toContain(copyLine)
    expect(script).toContain(backupLine)
    expect(script).toContain(moveLine)
    expect(script).not.toContain(`\nrm -rf '${appPath}'\n`)
    expect(script.indexOf(copyLine)).toBeLessThan(script.indexOf(backupLine))
    expect(script.indexOf(backupLine)).toBeLessThan(script.indexOf(moveLine))
  })

  it('拷贝失败即退出,不再删除旧包', () => {
    const { script, extractedAppPath, appPath } = build()
    expect(script).toContain(`ditto '${extractedAppPath}' '${appPath}.new' || fail '拷贝新版本失败'`)
  })

  it('拷贝与替换失败路径写入固定错误文件并清理临时产物,供下次启动提示', () => {
    const { script } = build()
    expect(script).toContain(`fail() { printf '%s\\n' "$1" >> '${ERROR_FILE}' 2>/dev/null || true; cleanup; exit 1; }`)
    expect(script).toContain("fail '拷贝新版本失败'")
    expect(script).toContain("fail '替换新版本失败'")
  })

  it('等待退出超时按取消处理:静默退出、清理临时产物且不写错误文件', () => {
    const { script, workDir } = build()
    expect(script).toContain('if [ "$WAITED" -ge 60 ]; then cleanup; exit 0; fi')
    expect(script).not.toContain('等待应用退出超时')
    expect(script).toContain(`cleanup() { rm -rf '${workDir}'; rm -f "$0";`)
  })

  it('包含去隔离与重启,且顺序为 ditto → xattr → open', () => {
    const { script, appPath } = build()
    const ditto = script.indexOf('ditto ')
    const xattr = script.indexOf(`xattr -dr com.apple.quarantine '${appPath}'`)
    const open = script.indexOf(`open '${appPath}'`)

    expect(ditto).toBeGreaterThan(-1)
    expect(xattr).toBeGreaterThan(ditto)
    expect(open).toBeGreaterThan(xattr)
  })

  it('等待主进程退出有上限,pgrep 匹配转义后的主二进制路径(防正则元字符)且不误伤无关进程', () => {
    const { script } = build()
    expect(script).toContain(`pgrep -f '/Applications/EasyOps\\.app/Contents/MacOS/'`)
    expect(script).not.toContain(`pgrep -f '/Applications/EasyOps.app/'`)
    expect(script).toMatch(/\$WAITED" -ge 60/)
    expect(script).toContain('sleep 1')
  })

  it('末尾回收临时目录,且在改名之后(cleanup 同时供超时与成功路径调用)', () => {
    const { script, appPath, workDir } = build()
    expect(script).toContain(`cleanup() { rm -rf '${workDir}';`)
    expect(script.trimEnd().endsWith('\ncleanup')).toBe(true)
    expect(script.lastIndexOf('\ncleanup')).toBeGreaterThan(
      script.indexOf(`mv '${appPath}.new' '${appPath}'`)
    )
  })

  it('路径含命令替换/反引号/反斜杠时原样落在单引号内,不被 shell 展开', () => {
    const extractedAppPath = '/tmp/easyops-update-abc/extract/EasyOps $(touch /tmp/pwned)`id`\\x.app'
    const script = buildReplaceScript({
      appPath: '/Applications/EasyOps.app',
      extractedAppPath,
      workDir: '/tmp/easyops-update-abc',
      errorFile: ERROR_FILE
    })

    // 整条路径原样落在单引号内,ditto 行不再出现会被 shell 展开的双引号
    const dittoLine = script.split('\n').find((line) => line.startsWith('ditto '))!
    expect(dittoLine).toBe(`ditto '${extractedAppPath}' '/Applications/EasyOps.app.new' || fail '拷贝新版本失败'`)
    expect(dittoLine).not.toContain('"')
  })

  it("路径含单引号时按 '\\'' 转义,引号不会提前闭合", () => {
    const extractedAppPath = "/tmp/easyops-update-abc/extract/EasyOps'; rm -rf ~; '.app"
    const script = buildReplaceScript({
      appPath: '/Applications/EasyOps.app',
      extractedAppPath,
      workDir: '/tmp/easyops-update-abc',
      errorFile: ERROR_FILE
    })

    const escaped = `'${extractedAppPath.replace(/'/g, "'\\''")}'`
    expect(escaped).toContain(`'\\''`)
    expect(script).toContain(`ditto ${escaped} '/Applications/EasyOps.app.new' || fail '拷贝新版本失败'`)
  })

  // 真跑 /bin/sh 验证行为,而不只对脚本字符串做断言
  describe('在真实 shell 中执行替换脚本', () => {
    const cleanupDirs: string[] = []
    afterEach(async () => {
      await Promise.all(cleanupDirs.splice(0).map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)))
    })

    const writeExe = async (dir: string, name: string, body: string): Promise<void> => {
      await writeFile(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
    }

    async function setup(opts?: { mvFailFromStaged?: boolean; appName?: string; leftoverOld?: boolean }) {
      const root = await mkdtemp(join(tmpdir(), 'easyops-replace-exec-'))
      cleanupDirs.push(root)
      const appPath = join(root, opts?.appName ?? 'EasyOps.app')
      const workDir = join(root, 'work')
      const extractedAppPath = join(workDir, 'extract', 'EasyOps.app')
      const errorFile = join(root, 'error.log')
      const openMarker = join(root, 'opened')
      await mkdir(join(appPath, 'Contents'), { recursive: true })
      await writeFile(join(appPath, 'old.txt'), 'OLD')
      await mkdir(extractedAppPath, { recursive: true })
      await writeFile(join(extractedAppPath, 'new.txt'), 'NEW')
      if (opts?.leftoverOld) {
        await mkdir(join(root, `${opts?.appName ?? 'EasyOps.app'}.old`), { recursive: true })
        await writeFile(join(root, `${opts?.appName ?? 'EasyOps.app'}.old`, 'locked.txt'), 'STUCK')
        // 去掉目录写权限模拟 root 属主文件删不掉的状态(非拥有者 unlink 会 EACCES)
        await chmod(join(root, `${opts?.appName ?? 'EasyOps.app'}.old`), 0o555)
      }

      const binDir = join(root, 'bin')
      await mkdir(binDir, { recursive: true })
      await writeExe(binDir, 'ditto', 'mkdir -p "$2" && cp -R "$1/." "$2/"')
      await writeExe(binDir, 'xattr', 'exit 0')
      await writeExe(binDir, 'open', 'echo "$1" > "$OPEN_MARKER"')
      await writeExe(
        binDir,
        'mv',
        opts?.mvFailFromStaged
          ? `if [ "$1" = ${JSON.stringify(`${appPath}.new`)} ]; then exit 1; fi\nexec /bin/mv "$@"`
          : 'exec /bin/mv "$@"'
      )

      const script = buildReplaceScript({ appPath, extractedAppPath, workDir, errorFile })
      const scriptDir = join(root, 'script')
      await mkdir(scriptDir)
      const scriptPath = join(scriptDir, 'replace.sh')
      await writeFile(scriptPath, script, { mode: 0o700 })
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}`, OPEN_MARKER: openMarker }
      return { appPath, workDir, errorFile, openMarker, scriptPath, env }
    }

    it.skipIf(process.platform === 'win32')('成功路径:新包就位、旧包与临时目录清掉、调 open 重启且不写错误文件', async () => {
      const s = await setup()
      await runFile('/bin/sh', [s.scriptPath], { env: s.env })
      expect(await readFile(join(s.appPath, 'new.txt'), 'utf8')).toBe('NEW')
      expect(await readFile(s.openMarker, 'utf8')).toContain(s.appPath)
      await expect(readFile(join(s.appPath, 'old.txt'), 'utf8')).rejects.toThrow()
      await expect(readFile(s.errorFile, 'utf8')).rejects.toThrow()
    })

    it.skipIf(process.platform === 'win32')('旧包目录自身不可写(内含非属主文件等价场景)时也能通过目录改名完成替换,不会嵌套', async () => {
      const s = await setup()
      await chmod(s.appPath, 0o555)
      try {
        await runFile('/bin/sh', [s.scriptPath], { env: s.env })
        expect(await readFile(join(s.appPath, 'new.txt'), 'utf8')).toBe('NEW')
      } finally {
        await chmod(s.appPath, 0o755).catch(() => undefined)
      }
    })

    it.skipIf(process.platform === 'win32')('新包 mv 就位失败时回滚旧包、退出码非 0 写错误文件,并清理 workDir 临时产物', async () => {
      const s = await setup({ mvFailFromStaged: true })
      await expect(runFile('/bin/sh', [s.scriptPath], { env: s.env })).rejects.toMatchObject({ code: 1 })
      expect(await readFile(join(s.appPath, 'old.txt'), 'utf8')).toBe('OLD')
      expect(await readFile(s.errorFile, 'utf8')).toContain('替换新版本失败')
      await expect(readFile(join(s.appPath, 'EasyOps.app.new', 'old.txt'), 'utf8')).rejects.toThrow()
      await expect(readFile(join(s.workDir, 'extract', 'EasyOps.app', 'new.txt'), 'utf8')).rejects.toThrow()
    })

    it.skipIf(process.platform === 'win32')('上次固定命名的 .old 备份残留删不掉时,本次更新仍能正常完成', async () => {
      const s = await setup({ leftoverOld: true })
      const root = join(s.appPath, '..')
      try {
        await runFile('/bin/sh', [s.scriptPath], { env: s.env })
        expect(await readFile(join(s.appPath, 'new.txt'), 'utf8')).toBe('NEW')
      } finally {
        await chmod(join(root, 'EasyOps.app.old'), 0o755).catch(() => undefined)
      }
    })

    it.skipIf(process.platform === 'win32')('路径含括号正则元字符时,pgrep 能匹配到字面进程路径并等它退出后再替换', { timeout: 12000 }, async () => {
      const s = await setup({ appName: 'EasyOps (1).app' })
      const sleeper = spawn('/bin/sh', ['-c', 'sleep 2', `${s.appPath}/Contents/MacOS/EasyOps`], { stdio: 'ignore' })
      try {
        const started = Date.now()
        await runFile('/bin/sh', [s.scriptPath], { env: s.env })
        // 未转义括号时正则不匹配字面路径,脚本不到 1 秒就会跑完
        expect(Date.now() - started).toBeGreaterThanOrEqual(1700)
        expect(await readFile(join(s.appPath, 'new.txt'), 'utf8')).toBe('NEW')
      } finally {
        sleeper.kill('SIGKILL')
      }
    })

    it.skipIf(process.platform === 'win32')('命令行里仅提到 appPath 的无关进程不会把替换脚本卡住', async () => {
      const s = await setup()
      const sleeper = spawn('/bin/sh', ['-c', 'sleep 8', `marker=${s.appPath}`], { stdio: 'ignore' })
      try {
        const started = Date.now()
        await runFile('/bin/sh', [s.scriptPath], { env: s.env })
        expect(Date.now() - started).toBeLessThan(4000)
      } finally {
        sleeper.kill('SIGKILL')
      }
    })
  })
})

describe('parseLatestMacChecksums', () => {
  const yml = [
    'version: 0.8.0',
    'files:',
    '  - url: EasyOps-0.8.0-arm64.zip',
    '    sha512: AAAA==',
    '    size: 123',
    '  - url: EasyOps-0.8.0-x64.zip',
    '    sha512: BBBB==',
    '    size: 456',
    'path: EasyOps-0.8.0-arm64.zip',
    'sha512: CCCC==',
    "releaseDate: '2026-09-20T00:00:00.000Z'"
  ].join('\n')

  it('提取 files 列表里每个 url 的 sha512', () => {
    expect(parseLatestMacChecksums(yml)).toEqual({
      'EasyOps-0.8.0-arm64.zip': 'AAAA==',
      'EasyOps-0.8.0-x64.zip': 'BBBB=='
    })
  })

  it('files 列表结束后的顶层 path/sha512 不再计入(不会用 CCCC== 覆盖)', () => {
    expect(parseLatestMacChecksums(yml)['EasyOps-0.8.0-arm64.zip']).toBe('AAAA==')
  })

  it('空内容与缺 files 列表时返回空映射', () => {
    expect(parseLatestMacChecksums('')).toEqual({})
    expect(parseLatestMacChecksums('version: 0.8.0\npath: x.zip\nsha512: AAAA==')).toEqual({})
  })

  it('条目缺 sha512 时不产生键', () => {
    const partial = 'files:\n  - url: a.zip\n    size: 1\n'
    expect(parseLatestMacChecksums(partial)).toEqual({})
  })
})
