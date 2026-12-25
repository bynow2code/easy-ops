import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(__dirname, '../..')
const METAINFO_REL = 'build/appimage/metainfo/easyops.metainfo.xml'
const SCREENSHOT_REL = 'docs/assets/easy-ops-screenshot-en.png'
const IMAGE_URL = `https://raw.githubusercontent.com/bynow2code/easy-ops/master/${SCREENSHOT_REL}`

describe('AppImageHub 展示截图与 AppStream metainfo 契约', () => {
  it('linux.extraFiles 把 metainfo 精确放到 $APPDIR/usr/share/metainfo/ 下', () => {
    const yml = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8')
    // extraFiles 落在 appOutDir 根,AppImageTarget copyDir(appOutDir, stageDir) 原样进 AppDir 根
    expect(yml).toContain('extraFiles:\n    - from: build/appimage/metainfo/easyops.metainfo.xml\n      to: usr/share/metainfo/easyops.metainfo.xml')
    // 文件名必须匹配 AppImageHub worker.sh 的 *.metainfo.xml 读取分支
    expect(METAINFO_REL.endsWith('.metainfo.xml')).toBe(true)
    // 且不能匹配 AppImageHub 用来跑 appstreamcli convert / appdir-lint validate-tree 的 *appdata.xml 模式
    expect(METAINFO_REL.endsWith('appdata.xml')).toBe(false)
  })

  it('metainfo XML 含 AppImageHub XPath 所需的 type=default 截图 https 地址,且无未转义 &', () => {
    const xml = fs.readFileSync(path.join(ROOT, METAINFO_REL), 'utf8')
    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/)
    expect(xml).toContain('<component type="desktop-application">')
    expect(xml).toContain('<id>com.easyops.app</id>')

    // AppImageHub 取值 xpath: /component/screenshots/screenshot[@type='default'][1]/image[1]
    const screenshotsBlock = xml.match(/<screenshots>([\s\S]*?)<\/screenshots>/)?.[1] ?? ''
    const defaultShot = screenshotsBlock.match(/<screenshot\s+type="default">([\s\S]*?)<\/screenshot>/)?.[1] ?? ''
    const imageText = defaultShot.match(/<image>([^<]+)<\/image>/)?.[1]?.trim() ?? ''
    expect(imageText).toBe(IMAGE_URL)
    expect(/^https?:\/\/[^\s]+$/).toBeTruthy()
    expect(imageText).toMatch(/^https?:\/\/[^\s]+$/)

    // XML 文本里不能有裸 &(只能作为实体 &xxx;)
    const bareAmp = xml.replace(/&[a-zA-Z]+;|&#[0-9]+;/g, '').includes('&')
    expect(bareAmp).toBe(false)
  })

  it('README 默认英文指向该截图,中文 README 保持中文截图不动,图片文件为合法非空 PNG', () => {
    const readmeEn = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
    const readmeZh = fs.readFileSync(path.join(ROOT, 'README.zh.md'), 'utf8')
    expect(readmeEn).toContain(`![EasyOps main interface](./${SCREENSHOT_REL})`)
    expect(readmeZh).toContain('![EasyOps 主界面](./docs/assets/easy-ops-screenshot.png)')
    expect(fs.existsSync(path.join(ROOT, 'docs/assets/easy-ops-screenshot.png'))).toBe(true)

    const png = fs.readFileSync(path.join(ROOT, SCREENSHOT_REL))
    expect(png.length).toBeGreaterThan(20_000)
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  })
})
