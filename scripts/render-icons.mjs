#!/usr/bin/env node
// Renders every Igloo Eats icon and splash bitmap from one SVG design.
//
//   node scripts/render-icons.mjs              # write public/ + android/app/src/main/res/
//   node scripts/render-icons.mjs --preview=/tmp/icons.png   # also write a contact sheet
//
// Needs Playwright with Chromium (resolved through NODE_PATH or node_modules).
// The design: a glowing violet glass bowl with a holographic rim and a gold spark, on deep violet.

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
  violet: '#9d7fff',
  violetHi: '#c9b8ff',
  violetDeep: '#5b37e2',
  groundHi: '#3b2596',
  ground: '#21145a',
  groundLo: '#110b2c',
  gold: '#f2c879',
  goldHi: '#fff1cc',
  goldLo: '#d9a443',
  cyan: '#7fd6ff',
  rose: '#ff9ad6',
  bg: '#0b0a12',
  bgDark: '#0b0a12',
  // adaptive icon background layer (values/ic_launcher_background.xml)
  tile: '#1d1250',
}

// ---------------------------------------------------------------------------
// The mark, drawn in a 100x100 box centred on (50,50): a glowing violet glass bowl with a
// holographic rim, and a gold spark rising out of it (the precious thing in the archive).
// All of it sits inside a circle of radius ~44 so it survives every launcher mask.
// ---------------------------------------------------------------------------

const RIM = { cx: 50, cy: 55, rx: 37, ry: 8.5 }
const BODY = `M${RIM.cx - RIM.rx} ${RIM.cy} C${RIM.cx - RIM.rx} 77 ${RIM.cx - 19} 88 50 88 C${RIM.cx + 19} 88 ${RIM.cx + RIM.rx} 77 ${RIM.cx + RIM.rx} ${RIM.cy} Z`
/** Four-point spark centred on (cx, cy): r = arm length, w = waist. */
const spark = (cx, cy, r, w) =>
  `M${cx} ${cy - r} C${cx + w * 0.35} ${cy - w} ${cx + w} ${cy - w * 0.35} ${cx + r} ${cy} C${cx + w} ${cy + w * 0.35} ${cx + w * 0.35} ${cy + w} ${cx} ${cy + r} C${cx - w * 0.35} ${cy + w} ${cx - w} ${cy + w * 0.35} ${cx - r} ${cy} C${cx - w} ${cy - w * 0.35} ${cx - w * 0.35} ${cy - w} ${cx} ${cy - r} Z`
const SPARK = { cx: 50, cy: 33, r: 20, w: 4.4 }
const SPARK2 = { cx: 72, cy: 22, r: 7.5, w: 1.8 }

function markColor(id, { glow = true } = {}) {
  return `
  <defs>
    <linearGradient id="${id}-body" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${C.violetHi}"/>
      <stop offset=".45" stop-color="${C.violet}"/>
      <stop offset="1" stop-color="${C.violetDeep}"/>
    </linearGradient>
    <linearGradient id="${id}-holo" x1="0" y1="0" x2="1" y2=".35">
      <stop offset="0" stop-color="${C.violet}" stop-opacity="0"/>
      <stop offset=".3" stop-color="${C.cyan}" stop-opacity=".55"/>
      <stop offset=".6" stop-color="${C.rose}" stop-opacity=".45"/>
      <stop offset="1" stop-color="${C.gold}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${id}-rim" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#d9ccff"/>
      <stop offset=".35" stop-color="#bdf0ff"/>
      <stop offset=".65" stop-color="#ffd0ec"/>
      <stop offset="1" stop-color="#ffe9b8"/>
    </linearGradient>
    <radialGradient id="${id}-in" cx=".5" cy=".2" r=".9">
      <stop offset="0" stop-color="#2a1872"/>
      <stop offset="1" stop-color="#140a3a"/>
    </radialGradient>
    <radialGradient id="${id}-spark" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="${C.goldHi}"/>
      <stop offset=".5" stop-color="${C.gold}"/>
      <stop offset="1" stop-color="${C.goldLo}"/>
    </radialGradient>
    <radialGradient id="${id}-glow" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#a68bff" stop-opacity=".75"/>
      <stop offset=".55" stop-color="#7a58ff" stop-opacity=".22"/>
      <stop offset="1" stop-color="#7a58ff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-sglow" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="${C.gold}" stop-opacity=".7"/>
      <stop offset="1" stop-color="${C.gold}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-pool" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="${C.gold}" stop-opacity=".55"/>
      <stop offset="1" stop-color="${C.gold}" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="${id}-bc"><path d="${BODY}"/></clipPath>
  </defs>
  ${glow ? `<ellipse cx="50" cy="66" rx="48" ry="34" fill="url(#${id}-glow)"/>` : ''}
  <circle cx="${SPARK.cx}" cy="${SPARK.cy}" r="17" fill="url(#${id}-sglow)"/>
  <path d="${BODY}" fill="url(#${id}-body)"/>
  <g clip-path="url(#${id}-bc)">
    <rect x="0" y="50" width="100" height="40" fill="url(#${id}-holo)"/>
    <path d="M19 61 C22 74 32 82.5 45 84.5" stroke="#fff" stroke-opacity=".7" stroke-width="3.2" stroke-linecap="round" fill="none"/>
    <ellipse cx="50" cy="90" rx="30" ry="6" fill="#2a0f8a" opacity=".35"/>
  </g>
  <ellipse cx="${RIM.cx}" cy="${RIM.cy}" rx="${RIM.rx - 1}" ry="${RIM.ry - 1}" fill="url(#${id}-in)"/>
  <ellipse cx="50" cy="${RIM.cy + 1}" rx="24" ry="5.5" fill="url(#${id}-pool)"/>
  <ellipse cx="${RIM.cx}" cy="${RIM.cy}" rx="${RIM.rx}" ry="${RIM.ry}" fill="none" stroke="url(#${id}-rim)" stroke-width="3"/>
  <path d="${spark(SPARK.cx, SPARK.cy, SPARK.r, SPARK.w)}" fill="url(#${id}-spark)"/>
  <path d="${spark(SPARK2.cx, SPARK2.cy, SPARK2.r, SPARK2.w)}" fill="${C.goldHi}" opacity=".9"/>
  <path d="M${RIM.cx - RIM.rx} ${RIM.cy} A${RIM.rx} ${RIM.ry} 0 0 0 ${RIM.cx + RIM.rx} ${RIM.cy}" fill="none" stroke="url(#${id}-rim)" stroke-width="3"/>`
}

/** Single-colour silhouette for Android 13 themed icons (alpha only; gaps keep the parts legible). */
function markMono(id, fill = '#fff') {
  return `
  <defs>
    <mask id="${id}-m" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
      <rect width="100" height="100" fill="#fff"/>
      <ellipse cx="${RIM.cx}" cy="${RIM.cy}" rx="${RIM.rx - 3.2}" ry="${RIM.ry - 3}" fill="#000"/>
    </mask>
  </defs>
  <g fill="${fill}">
    <g mask="url(#${id}-m)">
      <path d="${BODY}"/>
      <ellipse cx="${RIM.cx}" cy="${RIM.cy}" rx="${RIM.rx}" ry="${RIM.ry}"/>
    </g>
    <path d="${spark(SPARK.cx, SPARK.cy, SPARK.r, SPARK.w)}"/>
    <path d="${spark(SPARK2.cx, SPARK2.cy, SPARK2.r, SPARK2.w)}"/>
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
    <radialGradient id="${id}-g" cx=".5" cy=".34" r=".8">
      <stop offset="0" stop-color="${C.groundHi}"/>
      <stop offset=".55" stop-color="${C.ground}"/>
      <stop offset="1" stop-color="${C.groundLo}"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#${id}-g)"/>`
}

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`

// ---------------------------------------------------------------------------
// Variants (all in a 108-unit canvas, like an Android adaptive icon)
// ---------------------------------------------------------------------------

const MARK_ON_TILE = 80 // mark width on a full tile (rounded square / circle / full bleed)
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

/** Android 12+ splash icon: 288dp canvas, violet disc well inside the 192dp mask circle. */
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
  const mono = place(markMono('pm', '#3b2596'), 54, 54, MARK_ADAPTIVE)
  const masked = (shape, size, themed = false) => {
    const clip =
      shape === 'circle'
        ? 'border-radius:50%'
        : shape === 'squircle'
          ? 'border-radius:32%'
          : 'border-radius:18%'
    // The launcher shows the middle 72dp of the 108dp layers.
    const layer = themed
      ? `<svg viewBox="18 18 72 72" width="${size}" height="${size}" style="background:#e4dcff">${mono}</svg>`
      : `<svg viewBox="18 18 72 72" width="${size}" height="${size}" style="background:${C.tile}">${fg}</svg>`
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
