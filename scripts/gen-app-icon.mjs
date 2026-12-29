#!/usr/bin/env node
/**
 * 生成应用图标 PNG（可复现的图标源）。
 *
 * 图标几何就写在本文件里 —— 改图标改这里，然后重新生成各平台产物：
 *   node scripts/build-icons.mjs
 *
 * 设计语义(Scriptman):宝石蓝(#2F6BDE)圆角方底上叠放的三张脚本卡片 —— 后方两张白/浅薄荷脚本卡
 * 托着前景薄荷绿运行卡 `>_`。蓝底把卡片轮廓在深浅壁纸/任务栏上统一兜住,在 Dock 与任务栏里形态统一。
 * 刻意不用大号播放三角以免看起来像播放器。
 *
 * 不依赖任何图形库:直接按形状算 4×4 超采样抗锯齿,再用内置 zlib 手写 PNG。
 * 留白遵循 Apple 生产模板:1024 画布里主体 824、四周各 100px。
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

const BASE = 1024
const 画布留白 = 100
const 主体比例 = (BASE - 画布留白 * 2) / BASE

function 转颜色(hexStr) {
  return {
    r: parseInt(hexStr.slice(1, 3), 16),
    g: parseInt(hexStr.slice(3, 5), 16),
    b: parseInt(hexStr.slice(5, 7), 16)
  }
}

/** 点 (px,py) 是否落在圆角矩形内 */
function insideRoundRect(px, py, x, y, w, h, r) {
  if (px < x || py < y || px > x + w || py > y + h) return false
  const cx = Math.min(Math.max(px, x + r), x + w - r)
  const cy = Math.min(Math.max(py, y + r), y + h - r)
  const dx = px - cx
  const dy = py - cy
  return dx * dx + dy * dy <= r * r
}

/** 点到线段的最短距离(用于圆头圆角的折线描边) */
function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax
  const vy = by - ay
  const len2 = vx * vx + vy * vy
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / len2))
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

const 圆角层 = (box, hexColor) => ({
  color: 转颜色(hexColor),
  test: (x, y) => insideRoundRect(x, y, box[0], box[1], box[2], box[3], box[4])
})
const 折线层 = (points, width, hexColor) => ({
  color: 转颜色(hexColor),
  test: (x, y) => {
    for (let i = 0; i < points.length - 1; i++) {
      if (distToSegment(x, y, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]) <= width / 2) return true
    }
    return false
  }
})

/** 图层自下而上排列;渲染时从顶层往下命中即停 */
const 图层 = [
  // 主体圆角方底:宝石蓝 #2F6BDE,圆角约为主体宽 22.5%(Apple 网格习惯)
  圆角层([0, 0, 1024, 1024, 230], '#2F6BDE'),
  // 三张卡片包围盒 x∈[202,822],左右蓝边各 202 严格对称(整组右移 6 修齐)
  圆角层([216, 168, 572, 620, 64], '#F5F8FC'),
  圆角层([202, 238, 576, 610, 64], '#C8ECE0'),
  // 前景薄荷绿运行卡
  圆角层([214, 310, 608, 548, 72], '#5DCAA5'),
  // 终端提示符 `>_`:深色 chevron + 光标块(圆头圆角描边,随前景卡同步右移 6)
  折线层([[366, 462], [508, 594], [366, 726]], 86, '#162033'),
  圆角层([552, 696, 176, 56, 28], '#162033')
]

function crc32(buf) {
  let c = ~0
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0 // filter: none
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function render(size) {
  const 逆序图层 = [...图层].reverse() // 顶层在前,命中即停
  const rgba = Buffer.alloc(size * size * 4)
  const SS = 4
  const 子采样总数 = SS * SS
  const 步长 = 1 / SS

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      let 命中数 = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = ((x + (sx + 0.5) * 步长) / size * BASE - 画布留白) / 主体比例
          const py = ((y + (sy + 0.5) * 步长) / size * BASE - 画布留白) / 主体比例
          for (const 层 of 逆序图层) {
            if (层.test(px, py)) {
              r += 层.color.r
              g += 层.color.g
              b += 层.color.b
              命中数++
              break
            }
          }
        }
      }
      const o = (y * size + x) * 4
      // 非预乘 Alpha:只对命中样本求平均色,边缘不会因混入黑底而发暗
      rgba[o] = 命中数 ? Math.round(r / 命中数) : 0
      rgba[o + 1] = 命中数 ? Math.round(g / 命中数) : 0
      rgba[o + 2] = 命中数 ? Math.round(b / 命中数) : 0
      rgba[o + 3] = Math.round((命中数 / 子采样总数) * 255)
    }
  }
  return encodePng(size, rgba)
}

/**
 * 纯 JS 打包 ICNS:现代 macOS 原生支持 ICNS 内直接存 PNG 块(iconutil 产物即如此)。
 * 不再依赖 macOS iconutil,任何系统执行 build-icons.mjs 都能得到一致的 .icns。
 */
function encodeIcns(entries) {
  const chunks = entries.map(({ type, png }) => {
    const header = Buffer.alloc(8)
    header.write(type, 0, 'ascii')
    header.writeUInt32BE(png.length + 8, 4)
    return Buffer.concat([header, png])
  })
  const body = Buffer.concat(chunks)
  const header = Buffer.alloc(8)
  header.write('icns', 0, 'ascii')
  header.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([header, body])
}

// 供 scripts/build-icons.mjs 复用同一套渲染(每个尺寸原生渲染,不从 1024 降采样)
export { render, encodeIcns }

/** 直接 `node scripts/gen-app-icon.mjs <尺寸> <输出>` 时才走 CLI;被 import 时不执行 */
const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  const size = Number(process.argv[2] ?? 1024)
  const out = process.argv[3] ?? `build/icon-${size}.png`
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, render(size))
  console.log(`已生成 ${out}（${size}×${size}）`)
}
