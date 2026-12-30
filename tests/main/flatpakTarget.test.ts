import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')

describe('Flatpak 打包与发布契约', () => {
  it('linux.target 含 x64 flatpak,运行时与 BaseApp 钉在维护期内的 25.08', () => {
    const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
    expect(yml).toContain('    - target: flatpak\n      arch: [x64]')
    expect(yml).toContain('\nflatpak:\n')
    expect(yml).toContain('  runtimeVersion: 25.08')
    expect(yml).toContain('  baseVersion: 25.08')
  })

  it('CI Linux 构建前安装 flatpak-builder 并添加 --user flathub 源(flatpak-bundler 用 --user install 拉运行时)', () => {
    const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8')
    expect(yml).toContain('sudo apt-get install -y rpm flatpak flatpak-builder')
    expect(yml).toContain('flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo')
  })
})
