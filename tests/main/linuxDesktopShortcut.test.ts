import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(__dirname, '../..')
const INSTALL_TPL = 'build/linux/after-install.tpl'
const REMOVE_TPL = 'build/linux/after-remove.tpl'

// 与 FpmTarget.js writeConfigFile 的 /\\${([a-zA-Z]+)}/g 规则保持一致:未知宏必须抛错
function renderTpl(rel: string): string {
  const macros: Record<string, string> = { executable: 'scriptman', sanitizedProductName: 'Scriptman' }
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\$\{([a-zA-Z]+)\}/g, (match, name) => {
    if (!(name in macros)) throw new Error(`Macro ${name} is not defined`)
    return macros[name]
  })
}

let tmpDir = ''
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  tmpDir = ''
})

function extractBlock(rendered: string, marker: string): string {
  const parts = rendered.split(`${marker}\n`)
  expect(parts.length).toBe(2)
  return parts[1]
}

describe('deb/rpm 桌面图标安装钩子', () => {
  it('electron-builder.yml 在顶层 deb:/rpm: 下指向存在的模板(不能挂在 linux: 下)', () => {
    const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
    expect(yml).toContain(`deb:\n  afterInstall: ${INSTALL_TPL}\n  afterRemove: ${REMOVE_TPL}`)
    expect(yml).toContain(`rpm:\n  afterInstall: ${INSTALL_TPL}\n  afterRemove: ${REMOVE_TPL}`)
    expect(fs.existsSync(path.join(ROOT, INSTALL_TPL))).toBe(true)
    expect(fs.existsSync(path.join(ROOT, REMOVE_TPL))).toBe(true)
  })

  it('宏插值无未定义变量,bash -n 通过,且保留默认模板的软链/chrome-sandbox/AppArmor 逻辑', () => {
    const install = renderTpl(INSTALL_TPL)
    const remove = renderTpl(REMOVE_TPL)

    for (const content of [install, remove]) {
      expect(content).not.toMatch(/\$\{[a-zA-Z]+\}/)
      const tmpFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scriptman-tpl-')), 'hook.sh')
      try {
        fs.writeFileSync(tmpFile, content)
        execFileSync('bash', ['-n', tmpFile])
      } finally {
        fs.rmSync(path.dirname(tmpFile), { recursive: true, force: true })
      }
    }

    expect(install).toContain("update-alternatives --install '/usr/bin/scriptman'")
    expect(install).toContain("chmod 4755 '/opt/Scriptman/chrome-sandbox'")
    expect(install).toContain("APPARMOR_PROFILE_TARGET='/etc/apparmor.d/scriptman'")
    expect(remove).toContain("update-alternatives --remove 'scriptman' '/opt/Scriptman/scriptman'")
  })

  it('安装块在英文/中文桌面目录创建可执行 .desktop,卸载块只在真正卸载时清理', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptman-desktop-test-'))
    const appsDir = path.join(tmpDir, 'applications')
    const homesRoot = path.join(tmpDir, 'home')
    const binDir = path.join(tmpDir, 'bin')
    fs.mkdirSync(appsDir, { recursive: true })
    fs.mkdirSync(binDir, { recursive: true })
    // 屏蔽 runuser(非 root 测试环境下强制走本地目录回退分支,且 gio 分支也不执行真实 runuser)
    const runuserStub = path.join(binDir, 'runuser')
    fs.writeFileSync(runuserStub, '#!/bin/sh\nexit 1\n', { mode: 0o755 })

    const desktopContent = '[Desktop Entry]\nName=Scriptman\n'
    fs.writeFileSync(path.join(appsDir, 'scriptman.desktop'), desktopContent)

    const userName = os.userInfo().username
    const homeDir = path.join(homesRoot, userName)
    fs.mkdirSync(path.join(homeDir, 'Desktop'), { recursive: true })

    const install = renderTpl(INSTALL_TPL)
    const installBlock = extractBlock(install, '# BEGIN DESKTOP SHORTCUT (test marker: do not remove)')
      .split('/usr/share/applications').join(appsDir)
      .split('/home/').join(`${homesRoot}/`)

    const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` }
    execFileSync('bash', ['-c', installBlock], { env })

    const desktopLink = path.join(homeDir, 'Desktop', 'scriptman.desktop')
    expect(fs.readFileSync(desktopLink, 'utf8')).toBe(desktopContent)
    expect(fs.statSync(desktopLink).mode & 0o777).toBe(0o755)

    // 预置指向敏感文件的符号链接:安装脚本绝不能覆盖链接目标
    const sentinel = path.join(tmpDir, 'sentinel')
    fs.writeFileSync(sentinel, 'secret')
    fs.rmSync(desktopLink)
    fs.symlinkSync(sentinel, desktopLink)
    execFileSync('bash', ['-c', installBlock], { env })
    expect(fs.readFileSync(sentinel, 'utf8')).toBe('secret')
    expect(fs.lstatSync(desktopLink).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(desktopLink, 'utf8')).toBe(desktopContent)

    const remove = renderTpl(REMOVE_TPL)
    const removeCase = extractBlock(remove, '# BEGIN REMOVE DESKTOP SHORTCUT (test marker: do not remove)')
      .split('/home/').join(`${homesRoot}/`)

    // RPM 升级($1=1)和 deb 升级($1=upgrade)保留图标
    execFileSync('bash', ['-c', removeCase, 'bash', '1'], { env })
    expect(fs.existsSync(desktopLink)).toBe(true)
    execFileSync('bash', ['-c', removeCase, 'bash', 'upgrade'], { env })
    expect(fs.existsSync(desktopLink)).toBe(true)

    // 真正卸载($1=remove / $1=0)删除图标
    execFileSync('bash', ['-c', removeCase, 'bash', 'remove'], { env })
    expect(fs.existsSync(desktopLink)).toBe(false)

    // 中文桌面目录回退(桌面/ 存在且 Desktop/ 不存在)
    fs.rmSync(path.join(homeDir, 'Desktop'), { recursive: true })
    fs.mkdirSync(path.join(homeDir, '桌面'), { recursive: true })
    execFileSync('bash', ['-c', installBlock], { env })
    const zhLink = path.join(homeDir, '桌面', 'scriptman.desktop')
    expect(fs.existsSync(zhLink)).toBe(true)
    execFileSync('bash', ['-c', removeCase, 'bash', '0'], { env })
    expect(fs.existsSync(zhLink)).toBe(false)
  })
})
