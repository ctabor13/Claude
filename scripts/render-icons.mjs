#!/usr/bin/env node
// Renders every Mise icon and splash bitmap from one SVG design.
//
//   node scripts/render-icons.mjs              # write public/ + android/app/src/main/res/
//   node scripts/render-icons.mjs --preview=/tmp/icons.png   # also write a contact sheet
//
// Needs Playwright with Chromium (resolved through NODE_PATH or node_modules).
// The design: a cream bowl with a soft-boiled egg and two basil leaves, on a paprika ground.

import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = join(ROOT, 'public')
const RES = join(ROOT, 'android/app/src/main/res')

// Brand (src/styles/tokens.css)
const C = {
  paprika: '#ef5130',
  paprikaHi: '#ff6f4b',
  paprikaLo: '#d63d1c',
  cream: '#fff8ef',
  creamShade: '#f4dfcb',
  rim: '#ffffff',
  saffron: '#ffb81f',
  saffronLo: '#f39a0b',
  basil: '#1f4d36',
  basilHi: '#2f7150',
  bg: '#f5f3f0',
  bgDark: '#100e0c',
}

// ---------------------------------------------------------------------------
// The mark, drawn in a 100x100 box centred on (50,50). All of it sits inside a
// circle of radius ~44 so it survives every launcher mask.
// ---------------------------------------------------------------------------

/** Leaf pointing up from its stem at (0,0). */
const leafPath = (len, w) =>
  `M0 0 C${-w} ${-len * 0.24} ${-w} ${-len * 0.73} 0 ${-len} C${w} ${-len * 0.73} ${w} ${-len * 0.24} 0 0 Z`
const LEAF_L = { t: 'translate(31 50) rotate(-38)', d: leafPath(27, 9), len: 27 }
const LEAF_R = { t: 'translate(60 50) rotate(30)', d: leafPath(39, 12.5), len: 39 }
// Soft-boiled egg half.
const EGG = { t: 'translate(45 41) rotate(-10)', rx: 15, ry: 12.5, yolk: { cx: 0.5, cy: 0.5, r: 7.8 } }
// Bowl: rim band + deep body + foot.
const BODY = 'M13 53 H87 C87 73.5 70.5 87 50 87 C29.5 87 13 73.5 13 53 Z'
const RIM = { x: 8, y: 46.5, w: 84, h: 10, r: 5 }
const FOOT = { x: 37, y: 84, w: 26, h: 6.5, r: 3 }

const rimRect = (grow = 0, fill = '') =>
  `<rect x="${RIM.x - grow}" y="${RIM.y - grow}" width="${RIM.w + grow * 2}" height="${RIM.h + grow * 2}" rx="${RIM.r + grow}"${fill ? ` fill="${fill}"` : ''}/>`

function markColor(id) {
  const leaf = (l, grad) => `
  <g transform="${l.t}">
    <path d="${l.d}" fill="url(#${id}-${grad})"/>
    <path d="M0 -3 V${-l.len + 6}" stroke="#fff" stroke-opacity=".28" stroke-width="1.7" stroke-linecap="round"/>
  </g>`
  return `
  <defs>
    <linearGradient id="${id}-bowl" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${C.cream}"/>
      <stop offset="1" stop-color="${C.creamShade}"/>
    </linearGradient>
    <radialGradient id="${id}-yolk" cx=".38" cy=".34" r=".75">
      <stop offset="0" stop-color="#ffd25e"/>
      <stop offset=".55" stop-color="${C.saffron}"/>
      <stop offset="1" stop-color="${C.saffronLo}"/>
    </radialGradient>
    <linearGradient id="${id}-leaf" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="${C.basil}"/>
      <stop offset="1" stop-color="${C.basilHi}"/>
    </linearGradient>
    <linearGradient id="${id}-leaf2" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#2a6145"/>
      <stop offset="1" stop-color="#3d8a60"/>
    </linearGradient>
  </defs>
  <ellipse cx="50" cy="91.5" rx="27" ry="3.2" fill="#5a1606" opacity=".22"/>
  ${leaf(LEAF_L, 'leaf2')}
  ${leaf(LEAF_R, 'leaf')}
  <g transform="${EGG.t}">
    <ellipse rx="${EGG.rx}" ry="${EGG.ry}" fill="#fffaf2"/>
    <ellipse rx="${EGG.rx}" ry="${EGG.ry}" fill="none" stroke="#e5c6a8" stroke-width="1.3"/>
    <circle cx="${EGG.yolk.cx}" cy="${EGG.yolk.cy}" r="${EGG.yolk.r}" fill="url(#${id}-yolk)"/>
    <circle cx="-2" cy="-2.2" r="2" fill="#fff" opacity=".7"/>
  </g>
  <rect x="${FOOT.x}" y="${FOOT.y}" width="${FOOT.w}" height="${FOOT.h}" rx="${FOOT.r}" fill="${C.creamShade}"/>
  <path d="${BODY}" fill="url(#${id}-bowl)"/>
  <path d="M20 60 C24 72 34 79.5 46 81" stroke="#fff" stroke-opacity=".75" stroke-width="3" stroke-linecap="round" fill="none"/>
  ${rimRect(0, C.rim)}
  <rect x="${RIM.x + 3}" y="${RIM.y + RIM.h - 1}" width="${RIM.w - 6}" height="2.2" rx="1.1" fill="#c9a88a" opacity=".35"/>`
}

/** Single-colour silhouette for Android 13 themed icons (alpha only; gaps keep the parts legible). */
function markMono(id, fill = '#fff') {
  const gap = 3
  const eggCut = `<g transform="${EGG.t}"><ellipse rx="${EGG.rx + gap}" ry="${EGG.ry + gap}" fill="#000"/></g>`
  const mask = (name, cuts) => `
    <mask id="${id}-${name}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
      <rect width="100" height="100" fill="#fff"/>${cuts}
    </mask>`
  return `
  <defs>
    ${mask('leaf', rimRect(gap, '#000') + eggCut)}
    ${mask('egg', rimRect(gap, '#000'))}
  </defs>
  <g fill="${fill}">
    <g mask="url(#${id}-leaf)">
      <path transform="${LEAF_L.t}" d="${LEAF_L.d}"/>
      <path transform="${LEAF_R.t}" d="${LEAF_R.d}"/>
    </g>
    <g mask="url(#${id}-egg)">
      <g transform="${EGG.t}">
        <path fill-rule="evenodd" d="M${-EGG.rx} 0 a${EGG.rx} ${EGG.ry} 0 1 0 ${EGG.rx * 2} 0 a${EGG.rx} ${EGG.ry} 0 1 0 ${-EGG.rx * 2} 0 Z
          M${EGG.yolk.cx - EGG.yolk.r - 2.2} ${EGG.yolk.cy} a${EGG.yolk.r + 2.2} ${EGG.yolk.r + 2.2} 0 1 0 ${(EGG.yolk.r + 2.2) * 2} 0 a${EGG.yolk.r + 2.2} ${EGG.yolk.r + 2.2} 0 1 0 ${-(EGG.yolk.r + 2.2) * 2} 0 Z"/>
        <circle cx="${EGG.yolk.cx}" cy="${EGG.yolk.cy}" r="${EGG.yolk.r}"/>
      </g>
    </g>
    <path d="${BODY}"/>
    <rect x="${FOOT.x}" y="${FOOT.y}" width="${FOOT.w}" height="${FOOT.h}" rx="${FOOT.r}"/>
    ${rimRect(0)}
  </g>`
}

/** Place the 100-unit mark so it is `size` units wide, centred at (cx, cy). */
function place(inner, cx, cy, size) {
  const s = size / 100
  return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${s})">${inner}</g>`
}

function ground(id, w, h) {
  return `
  <defs>
    <radialGradient id="${id}-g" cx=".5" cy=".28" r=".85">
      <stop offset="0" stop-color="${C.paprikaHi}"/>
      <stop offset=".55" stop-color="${C.paprika}"/>
      <stop offset="1" stop-color="${C.paprikaLo}"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#${id}-g)"/>`
}

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`

// ---------------------------------------------------------------------------
// Variants (all in a 108-unit canvas, like an Android adaptive icon)
// ---------------------------------------------------------------------------

const MARK_ON_TILE = 78 // mark width on a full tile (rounded square / circle / full bleed)
const MARK_ADAPTIVE = 64 // inside the 66dp adaptive safe zone (mark is ~0.9 of its width tall)

/** Square tile with the design. shape: 'square' | 'rounded' | 'circle'. */
function tile(shape, { inset = 0 } = {}) {
  const S = 108
  const box = S - inset * 2
  const clip =
    shape === 'circle'
      ? `<circle cx="54" cy="54" r="${box / 2}"/>`
      : shape === 'rounded'
        ? `<rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${box * 0.225}"/>`
        : `<rect width="${S}" height="${S}"/>`
  const id = `t${shape}`
  const markSize = (MARK_ON_TILE * box) / S
  return svg(
    S,
    S,
    `<defs><clipPath id="${id}-c">${clip}</clipPath></defs>
     <g clip-path="url(#${id}-c)">${ground(id, S, S)}${place(markColor(id), 54, 53, markSize)}</g>`,
  )
}

/** Adaptive icon foreground: transparent, mark inside the safe zone. */
const adaptiveForeground = () => svg(108, 108, place(markColor('af'), 54, 54, MARK_ADAPTIVE))
const adaptiveMonochrome = () => svg(108, 108, place(markMono('am'), 54, 54, MARK_ADAPTIVE))

/** Maskable PWA icon: full bleed, mark inside the 80% safe circle. */
const maskable = () => svg(108, 108, ground('mk', 108, 108) + place(markColor('mk'), 54, 53.5, 64))

/** Android 12+ splash icon: 288dp canvas, paprika disc well inside the 192dp mask circle. */
function splashIcon() {
  const S = 288
  const d = 176
  return svg(
    S,
    S,
    `<defs><clipPath id="si-c"><circle cx="144" cy="144" r="${d / 2}"/></clipPath></defs>
     <g clip-path="url(#si-c)"><g transform="translate(${144 - d / 2} ${144 - d / 2})">${ground('si', d, d)}</g></g>
     ${place(markColor('si'), 144, 146, d * 0.74)}`,
  )
}

/** Legacy (Android <= 11) full-screen splash bitmap: brand background + the icon disc. */
function splashScreen(w, h) {
  const d = Math.round(Math.min(w, h) * 0.42)
  const cx = w / 2
  const cy = h / 2
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${C.bg}"/>
     <defs><clipPath id="ss-c"><circle cx="${cx}" cy="${cy}" r="${d / 2}"/></clipPath></defs>
     <g clip-path="url(#ss-c)"><g transform="translate(${cx - d / 2} ${cy - d / 2})">${ground('ss', d, d)}</g></g>
     ${place(markColor('ss'), cx, cy + d * 0.01, d * 0.74)}`,
  )
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

async function render(page, svgText, w, h, out) {
  await page.setViewportSize({ width: w, height: h })
  await page.setContent(
    `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block;width:${w}px;height:${h}px}</style></head><body>${svgText}</body></html>`,
  )
  const buf = recompressPng(
    await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } }),
  )
  if (out) {
    await mkdir(dirname(out), { recursive: true })
    await writeFile(out, buf)
  }
  return buf
}

// Chromium writes PNGs with fast compression; re-deflating the pixel data at level 9 is
// lossless and roughly halves the files (smaller APK and service-worker precache).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(bytes) {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function recompressPng(buf) {
  const chunks = []
  const idat = []
  for (let off = 8; off < buf.length; ) {
    const len = buf.readUInt32BE(off)
    const type = buf.toString('latin1', off + 4, off + 8)
    const data = buf.subarray(off + 8, off + 8 + len)
    off += 12 + len
    if (type !== 'IDAT') chunks.push({ type, data })
    else if (idat.push(data) === 1) chunks.push({ type })
  }
  const packed = deflateSync(inflateSync(Buffer.concat(idat)), { level: 9, memLevel: 9 })
  const parts = [buf.subarray(0, 8)]
  for (const { type, data = packed } of chunks) {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(type, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
    parts.push(head, data, crc)
  }
  return Buffer.concat(parts)
}

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
const SPLASH = {
  'drawable': [480, 320],
  'drawable-port-mdpi': [320, 480],
  'drawable-port-hdpi': [480, 800],
  'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600],
  'drawable-port-xxxhdpi': [1280, 1920],
  'drawable-land-mdpi': [480, 320],
  'drawable-land-hdpi': [800, 480],
  'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960],
  'drawable-land-xxxhdpi': [1920, 1280],
}

async function main() {
  const preview = process.argv.find((a) => a.startsWith('--preview='))?.slice('--preview='.length)
  const browser = await chromium.launch()
  const page = await browser.newPage()
  try {
    // PWA / web
    const rounded = tile('rounded')
    const favicon = rounded.replace('width="108" height="108" ', '')
    await writeFile(join(PUBLIC, 'favicon.svg'), favicon + '\n')
    await render(page, rounded, 192, 192, join(PUBLIC, 'icon-192.png'))
    await render(page, rounded, 512, 512, join(PUBLIC, 'icon-512.png'))
    await render(page, maskable(), 512, 512, join(PUBLIC, 'icon-maskable-512.png'))
    await render(page, tile('square'), 180, 180, join(PUBLIC, 'apple-touch-icon.png'))

    // Android launcher icons
    for (const [dpi, k] of Object.entries(DENSITIES)) {
      const dir = join(RES, `mipmap-${dpi}`)
      await render(page, tile('rounded', { inset: 4.5 }), 48 * k, 48 * k, join(dir, 'ic_launcher.png'))
      await render(page, tile('circle', { inset: 4.5 }), 48 * k, 48 * k, join(dir, 'ic_launcher_round.png'))
      await render(page, adaptiveForeground(), 108 * k, 108 * k, join(dir, 'ic_launcher_foreground.png'))
      await render(page, adaptiveMonochrome(), 108 * k, 108 * k, join(dir, 'ic_launcher_monochrome.png'))
      await render(page, splashIcon(), 288 * k, 288 * k, join(RES, `drawable-${dpi}`, 'splash_icon.png'))
    }

    // Android splash bitmaps (Android 11 and older)
    for (const [dir, [w, h]] of Object.entries(SPLASH)) {
      await render(page, splashScreen(w, h), w, h, join(RES, dir, 'splash.png'))
    }

    if (preview) await renderPreview(page, resolve(preview))
  } finally {
    await browser.close()
  }
  console.log('Icons written to public/ and android/app/src/main/res/')
}

/** Contact sheet: launcher masks at several sizes, on light and dark wallpapers. */
async function renderPreview(page, out) {
  const fg = adaptiveForeground().replace(/^<svg[^>]*>|<\/svg>$/g, '')
  const mono = place(markMono('pm', C.basil), 54, 54, MARK_ADAPTIVE)
  const masked = (shape, size, themed = false) => {
    const clip =
      shape === 'circle'
        ? 'border-radius:50%'
        : shape === 'squircle'
          ? 'border-radius:32%'
          : 'border-radius:18%'
    // The launcher shows the middle 72dp of the 108dp layers.
    const layer = themed
      ? `<svg viewBox="18 18 72 72" width="${size}" height="${size}" style="background:#d9e6dc">${mono}</svg>`
      : `<svg viewBox="18 18 72 72" width="${size}" height="${size}" style="background:${C.paprika}">${fg}</svg>`
    return `<div style="width:${size}px;height:${size}px;overflow:hidden;${clip};display:inline-block;margin:8px;vertical-align:middle">${layer}</div>`
  }
  const row = (bg) =>
    `<div style="background:${bg};padding:14px">${[192, 96, 64, 48, 36]
      .map((s) => masked('circle', s) + masked('squircle', s))
      .join('')}${masked('circle', 96, true)}${masked('circle', 48, true)}</div>`
  const img = (svgText, size) => `<div style="display:inline-block;margin:8px;width:${size}px;height:${size}px">${svgText.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)}</div>`
  const html = `<div style="font:12px sans-serif;width:1200px">
    ${row('#2b2b2b')}${row('#e9e4dc')}
    <div style="background:#fff;padding:14px">${img(tile('rounded'), 180)}${img(maskable(), 180)}${img(tile('square'), 90)}${img(tile('rounded', { inset: 4.5 }), 48)}${img(tile('circle', { inset: 4.5 }), 48)}${img(splashIcon(), 200)}</div>
    <div style="background:${C.bgDark};padding:14px">${img(splashIcon(), 200)}${img(splashScreen(320, 480), 240)}</div>
  </div>`
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.setContent(`<!doctype html><body style="margin:0">${html}</body>`)
  const el = await page.$('body > div')
  await el.screenshot({ path: out })
  console.log(`Preview: ${out}`)
}

await main()
