#!/usr/bin/env node
/**
 * 生成三平台的应用图标产物(任意操作系统均可一次跑完,不依赖 macOS iconutil)。
 *
 *   node scripts/build-icons.mjs
 *
 * 步骤:
 *  1. build/icon.png   1024×1024(Linux 主图与窗口 _NET_WM_ICON),几何源在 gen-app-icon.mjs
 *  2. build/icons/     16~512 常规 hicolor 尺寸集(linux.icon 指向此目录)
 *  3. build/icon.icns  macOS 图标集(纯 JS 按 ICNS PNG chunk 打包各档原生渲染结果)
 *  4. build/icon.ico   Windows:electron-builder 自带的图标转换器,
 *     保证与打包时实际使用的解析逻辑一致
 *
 * 本文件只负责派生,不承载任何视觉决定 —— 改图标的样子去 gen-app-icon.mjs。
 */
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, encodeIcns } from './gen-app-icon.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const buildDir = join(root, 'build')
mkdirSync(buildDir, { recursive: true })

// 1. 主图
writeFileSync(join(buildDir, 'icon.png'), render(1024))
console.log('✓ build/icon.png (1024)')

// 2. Linux 图标集(electron-builder.yml 的 linux.icon 指向 build/icons 目录,不是单张 png)
const ICON_SET_SIZES = [16, 24, 32, 48, 64, 128, 256, 512]
const iconsDir = join(buildDir, 'icons')
mkdirSync(iconsDir, { recursive: true })
for (const size of ICON_SET_SIZES) {
  writeFileSync(join(iconsDir, `${size}x${size}.png`), render(size))
}
console.log('✓ build/icons (16~512)')

// 3. macOS .icns(与 iconutil 一致的现代 PNG 块类型;每档按原尺寸独立渲染,不从 1024 降采样)
const ICNS_PNG_SLOTS = [
  ['ic11', 32],  // 16×16 @2x
  ['ic12', 64],  // 32×32 @2x
  ['ic07', 128], // 128×128
  ['ic08', 256], // 256×256
  ['ic13', 256], // 128×128 @2x
  ['ic09', 512], // 512×512
  ['ic14', 512], // 256×256 @2x
  ['ic10', 1024] // 512×512 @2x
]
writeFileSync(
  join(buildDir, 'icon.icns'),
  encodeIcns(ICNS_PNG_SLOTS.map(([type, size]) => ({ type, png: render(size) })))
)
console.log('✓ build/icon.icns (全尺寸 PNG 块)')

// 4. Windows .ico
// 用 electron-builder 自己的转换器,不自造 ICO 容器 —— 它就是打包时实际用的那个
const require = createRequire(import.meta.url)
const { convertIcon } = require(join(root, 'node_modules/app-builder-lib/out/util/iconConverter.js'))

const result = await convertIcon({
  sources: ['build/icon.png'],
  fallbackSources: [],
  roots: [root],
  format: 'ico',
  outDir: buildDir
})

if (!result || !Array.isArray(result.icons) || result.icons.length === 0) {
  throw new Error('生成 build/icon.ico 失败:convertIcon 未返回产物')
}
const ico = result.icons[0]
console.log(`✓ ${ico.file.replace(root + '/', '')} (size=${ico.size}, fallback=${result.isFallback})`)
