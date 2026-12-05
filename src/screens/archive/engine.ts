/*
  The archive's depth, part 1: a tiny painter for pre-blurred depth layers.

  A scene is built once per screen size: a pinhole camera projects simple world geometry (walls of books,
  ledges, cards, lamps) to "items", each with a depth. A layer takes the items in its depth slab, paints them
  far to near in a few depth buckets and blurs each bucket by its distance (depth of field), into one canvas.
  After that the canvas is only a texture: scrolling moves it with transforms on the compositor.
*/

import type { OrgSpec } from './organize'

export type V3 = [number, number, number]
export type RGB = [number, number, number]
export type Pt = [number, number]

/** What the backdrop sits behind, in the backdrop's own CSS px. */
export interface View {
  w: number
  h: number
  /** centre of the volume in focus (where the eye rests): the archive's vanishing point goes near it */
  vx: number
  vy: number
  /** y of the shelf's lit front edge */
  ledge: number
  /** height of a volume on the shelf */
  volH: number
  /** a wide screen (kitchen display, laptop) */
  wide: boolean
}

/** Something to paint, at a camera-space depth. `draw` gets a context already in view coordinates. */
export interface Item {
  z: number
  draw(ctx: CanvasRenderingContext2D): void
  /** 'glint': painted only into a layer that shimmers (LayerDef.only), never into the plain depth layers */
  tag?: 'glint'
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface LayerDef {
  /** the depth slab (camera-space z) this layer holds */
  z: [number, number]
  /** blur in CSS px at the slab's near and far edge: depth of field grows with distance */
  blur: [number, number]
  /** depth buckets, each blurred on its own (default 3) */
  buckets?: number
  /** canvas px per CSS px (blurred layers need little) */
  q?: number
  /** page scroll: the layer rises py px per px scrolled (over the first PAGE_RANGE px) */
  py: number
  /** shelf scroll: the layer pans from +px to -px across the whole shelf */
  px: number
  /** page scroll: grows to this scale (a descent), around the scene's origin */
  zoom?: number
  /** shelf scroll: turns from +spin to -spin degrees around the scene's origin */
  spin?: number
  /** ambient drift in px (a slow loop; off when motion is reduced) */
  drift?: number
  /** painted first, under the items, blurred by baseBlur */
  base?: (ctx: CanvasRenderingContext2D, r: Rect) => void
  baseBlur?: number
  /** holds only the items with this tag (a glint layer, laid over the depth layer with the same parallax) */
  only?: 'glint'
  /** how a glint layer shimmers: opacity only, on the compositor; steady when motion is reduced */
  shimmer?: 'breathe' | 'flicker'
  /** scanlines cut into the finished layer: [strength 0..1, period in CSS px] */
  scan?: [number, number]
  /** light that blooms: each bucket is added again, blurred by [radius in CSS px] at [strength] */
  bloom?: [number, number]
}

export interface Built {
  layers: LayerDef[]
  items: Item[]
  /** where zoom and spin pivot (default: the volume in focus) */
  origin?: Pt
  /** books that fly between shelves (the self-organizing archive), see organize.ts */
  organizer?: OrgSpec
}

/** How far the page scroll drives the parallax, in px. */
export const PAGE_RANGE = 900

// ---------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------

export const BG: RGB = [11, 10, 18]
export const VIOLET: RGB = [157, 127, 255]
export const LILAC: RGB = [196, 178, 255]
export const DEEP: RGB = [106, 70, 240]
export const CYAN: RGB = [127, 214, 255]
export const ROSE: RGB = [255, 154, 214]
export const GOLD: RGB = [242, 200, 121]

export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const css = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`

export function hsl(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

export interface Fog {
  color: RGB
  /** per world unit of depth */
  density: number
}
/** 0 (clear) .. 1 (all fog) at depth z */
export const fogAt = (fog: Fog, z: number) => 1 - Math.exp(-Math.max(0, z) * fog.density)

/** Seeded random numbers: the same archive every time. */
export function rand(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

export interface Cam {
  x: number
  y: number
  z: number
  /** radians, positive looks down */
  pitch: number
  /** focal length in px */
  f: number
  /** principal point on screen (it may sit off centre, like a shifted lens) */
  cx: number
  cy: number
  near?: number
}

export class Proj {
  c: Cam
  cp: number
  sp: number
  near: number
  constructor(c: Cam) {
    this.c = c
    this.cp = Math.cos(c.pitch)
    this.sp = Math.sin(c.pitch)
    this.near = c.near ?? 0.5
  }
  /** world -> camera space (x right, y up, z forward) */
  cam(p: V3): V3 {
    const rx = p[0] - this.c.x
    const ry = p[1] - this.c.y
    const rz = p[2] - this.c.z
    return [rx, ry * this.cp + rz * this.sp, -ry * this.sp + rz * this.cp]
  }
  scr(q: V3): Pt {
    return [this.c.cx + (this.c.f * q[0]) / q[2], this.c.cy - (this.c.f * q[1]) / q[2]]
  }
  /** screen point and depth, or null behind the near plane */
  pt(p: V3): [number, number, number] | null {
    const q = this.cam(p)
    if (q[2] < this.near) return null
    const s = this.scr(q)
    return [s[0], s[1], q[2]]
  }
  /** polygon clipped to the near plane: screen points and mean depth */
  poly(pts: V3[]): { pts: Pt[]; z: number } | null {
    let cs = pts.map((p) => this.cam(p))
    const n = this.near
    if (cs.every((q) => q[2] < n)) return null
    if (cs.some((q) => q[2] < n)) cs = clipNear(cs, n)
    if (cs.length < 3) return null
    let z = 0
    for (const q of cs) z += q[2]
    return { pts: cs.map((q) => this.scr(q)), z: z / cs.length }
  }
  /** px per world unit at depth z */
  k(z: number) {
    return this.c.f / z
  }
}

function clipNear(cs: V3[], near: number): V3[] {
  const out: V3[] = []
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i]
    const b = cs[(i + 1) % cs.length]
    const ina = a[2] >= near
    const inb = b[2] >= near
    if (ina) out.push(a)
    if (ina !== inb) {
      const t = (near - a[2]) / (b[2] - a[2])
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), near])
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

export function path(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
  ctx.closePath()
}

export function fillPoly(ctx: CanvasRenderingContext2D, pts: Pt[], style: string | CanvasGradient) {
  path(ctx, pts)
  ctx.fillStyle = style
  ctx.fill()
}

/** A soft light: radial falloff, added onto what is under it. */
export function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: RGB, a: number, core = 0.4) {
  if (r < 0.3 || a < 0.004) return
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, css(mix(c, [255, 255, 255], 0.35), a))
  g.addColorStop(core * 0.5, css(c, a * 0.6))
  g.addColorStop(core, css(c, a * 0.22))
  g.addColorStop(1, css(c, 0))
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
  ctx.restore()
}

/** A vertical gradient over the rect, with stops at view y positions. */
export const sky = (ctx: CanvasRenderingContext2D, r: Rect, stops: [number, RGB][]) => {
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h)
  for (const [at, c] of stops) g.addColorStop(Math.max(0, Math.min(1, (at - r.y) / r.h)), css(c))
  ctx.fillStyle = g
  ctx.fillRect(r.x, r.y, r.w, r.h)
}

/** A soft elliptical glow, added onto what is under it. */
export const ellipseGlow = (ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, c: RGB, a: number) => {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  g.addColorStop(0, css(c, a))
  g.addColorStop(0.4, css(c, a * 0.4))
  g.addColorStop(1, css(c, 0))
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = g
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

/** A lit line: a wide faint halo under a thin bright core. */
export function beam(ctx: CanvasRenderingContext2D, pts: Pt[], width: number, c: RGB, a: number) {
  if (a < 0.004 || pts.length < 2) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
  ctx.strokeStyle = css(c, a * 0.22)
  ctx.lineWidth = Math.max(1, width * 5)
  ctx.stroke()
  ctx.strokeStyle = css(mix(c, [255, 255, 255], 0.4), a)
  ctx.lineWidth = Math.max(0.6, width)
  ctx.stroke()
  ctx.restore()
}

/**
 * Maps a vertical strip of a texture (sx .. sx + sw, full height) onto a projected wall strip given by its
 * top-left, top-right and bottom-left corners. Affine, so walls are cut into strips short in depth.
 */
export function texStrip(ctx: CanvasRenderingContext2D, tex: CanvasImageSource & { height: number }, sx: number, sw: number, a: Pt, b: Pt, d: Pt) {
  const th = tex.height
  ctx.save()
  ctx.transform((b[0] - a[0]) / sw, (b[1] - a[1]) / sw, (d[0] - a[0]) / th, (d[1] - a[1]) / th, a[0], a[1])
  ctx.drawImage(tex, sx, 0, sw, th, 0, 0, sw + 0.6, th)
  ctx.restore()
}

export interface WallSpec {
  tex: HTMLCanvasElement
  /** the wall's surface: s along it (world units), t from 0 (top edge) to 1 (bottom edge) */
  at: (s: number, t: number) => V3
  s0: number
  s1: number
  /** strip length starting at s */
  step: (s: number) => number
  /** texture px per world unit along s */
  texPerUnit: number
  fog: Fog
  /** extra darkness 0..1 */
  shade?: number
  /** texture offset in px */
  phase?: number
  /** fades the whole wall (reflections) */
  alpha?: number
  /** z bias added to the strips' depth (keeps a wall behind things on it) */
  bias?: number
  /** a hologram: the texture adds light (gain), dimmed by fog rather than painted over with it */
  light?: number
  /** a panel behind the light (dark glass), fogged; backAlpha makes it see-through */
  back?: RGB
  backAlpha?: number
  tag?: 'glint'
}

/** A textured wall (books on shelves), cut into strips, fogged by depth. Pushes one item per strip. */
export function wall(P: Proj, s: WallSpec, out: Item[]) {
  const TW = s.tex.width
  let at = s.s0
  while (at < s.s1 - 1e-6) {
    const end = Math.min(s.s1, at + Math.max(0.05, s.step(at)))
    let u = ((s.phase ?? 0) + at * s.texPerUnit) % TW
    if (u < 0) u += TW
    const len = (end - at) * s.texPerUnit
    // split where the texture wraps
    const pieces: [number, number, number, number][] = []
    if (u + len <= TW) pieces.push([at, end, u, len])
    else {
      const cut = at + (TW - u) / s.texPerUnit
      pieces.push([at, cut, u, TW - u], [cut, end, 0, len - (TW - u)])
    }
    for (const [sa, sb, su, sl] of pieces) {
      if (sl < 0.5) continue
      const A = P.cam(s.at(sa, 0))
      const B = P.cam(s.at(sb, 0))
      const C = P.cam(s.at(sb, 1))
      const D = P.cam(s.at(sa, 1))
      if (A[2] < P.near || B[2] < P.near || C[2] < P.near || D[2] < P.near) continue
      const a = P.scr(A)
      const b = P.scr(B)
      const c = P.scr(C)
      const d = P.scr(D)
      // off screen by a wide margin: skip
      const minX = Math.min(a[0], b[0], c[0], d[0])
      const maxX = Math.max(a[0], b[0], c[0], d[0])
      if (maxX < -900 || minX > 4000) continue
      const z = (A[2] + B[2] + C[2] + D[2]) / 4
      const fg = fogAt(s.fog, z)
      const shade = s.shade ?? 0
      const over = fg + shade * (1 - fg)
      const overC = mix(BG, s.fog.color, over > 0 ? fg / over : 0)
      const alpha = s.alpha ?? 1
      const light = s.light
      const back = s.back ? css(mix(s.back, s.fog.color, fg), alpha * (s.backAlpha ?? 1)) : null
      out.push({
        z: z + (s.bias ?? 0),
        tag: s.tag,
        draw(ctx) {
          ctx.save()
          // a quick clip to the true quad keeps strips from overlapping where perspective bends them
          path(ctx, [a, b, c, d])
          ctx.clip()
          if (light !== undefined) {
            if (back) {
              ctx.fillStyle = back
              ctx.fill()
            }
            ctx.globalCompositeOperation = 'lighter'
            ctx.globalAlpha = Math.min(1, alpha * light * (1 - fg))
            texStrip(ctx, s.tex, su, sl, a, b, d)
          } else {
            ctx.globalAlpha = alpha
            texStrip(ctx, s.tex, su, sl, a, b, d)
            if (over > 0.01) {
              ctx.fillStyle = css(overC, over)
              ctx.fill()
            }
          }
          ctx.restore()
        },
      })
    }
    at = end
  }
}

// ---------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------

export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** A book spine's colour: mostly violets and indigos, now and then cyan, rose or a warm gold. */
export function spine(r: () => number): RGB {
  const p = r()
  const h = p < 0.62 ? 250 + r() * 38 : p < 0.76 ? 228 + r() * 18 : p < 0.84 ? 188 + r() * 16 : p < 0.93 ? 320 + r() * 20 : 34 + r() * 14
  const warm = p >= 0.93
  return hsl(h, 0.32 + r() * 0.3, (warm ? 0.32 : 0.24) + r() * 0.24)
}

/**
 * Shelves of books: `rows` shelves, rowH px each, 512px wide (tiles sideways). Lit shelf edges, spines with
 * bands, now and then a glowing "holographic" spine. `tint` pulls the spines toward violet (0..1).
 */
export function bookTexture(seed: number, rows: number, opts: { rowH?: number; w?: number; holo?: number; lit?: number; tint?: number } = {}): HTMLCanvasElement {
  const r = rand(seed)
  const rowH = opts.rowH ?? 48
  const W = opts.w ?? 512
  const c = canvas(W, rows * rowH)
  const x = c.getContext('2d')!
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH
    const back = x.createLinearGradient(0, y0, 0, y0 + rowH)
    back.addColorStop(0, 'rgb(9,7,18)')
    back.addColorStop(1, 'rgb(22,17,42)')
    x.fillStyle = back
    x.fillRect(0, y0, W, rowH)
    const floor = y0 + rowH - 5
    let bx = r() * 4
    while (bx < W) {
      if (r() < 0.05) {
        bx += 5 + r() * 16
        continue
      }
      const bw = 4 + r() * 9
      const bh = (rowH - 9) * (0.6 + r() * 0.38)
      const col = mix(spine(r), [70, 52, 140], opts.tint ?? 0)
      const top = floor - bh
      const g = x.createLinearGradient(bx, 0, bx + bw, 0)
      g.addColorStop(0, css(mix(col, BG, 0.45)))
      g.addColorStop(0.45, css(mix(col, [255, 255, 255], 0.12)))
      g.addColorStop(1, css(mix(col, BG, 0.55)))
      x.fillStyle = g
      x.fillRect(bx, top, bw - 0.8, bh)
      if (r() < 0.55) {
        x.fillStyle = css(mix(col, [255, 240, 220], 0.5), 0.55)
        x.fillRect(bx, top + bh * 0.14, bw - 0.8, 1.2)
        x.fillRect(bx, top + bh * 0.82, bw - 0.8, 1)
      }
      if (r() < (opts.holo ?? 0.035)) {
        const hc = [LILAC, CYAN, ROSE][(r() * 3) | 0]
        x.fillStyle = css(hc, 0.55)
        x.fillRect(bx, top, bw - 0.8, bh)
        x.fillStyle = css([255, 255, 255], 0.5)
        x.fillRect(bx + bw * 0.35, top + 2, 1, bh - 4)
      }
      bx += bw
    }
    // the shelf board and its lit front edge
    x.fillStyle = 'rgb(14,11,26)'
    x.fillRect(0, floor, W, 5)
    x.fillStyle = css(LILAC, opts.lit ?? 0.55)
    x.fillRect(0, floor, W, 1.2)
    x.fillStyle = css(VIOLET, (opts.lit ?? 0.55) * 0.35)
    x.fillRect(0, floor + 1.2, W, 2)
  }
  return x.canvas
}

// ---------------------------------------------------------------------------
// Cards: a recipe as a small glass card (photo, title, meta)
// ---------------------------------------------------------------------------

const FOODS: RGB[] = [
  [214, 92, 70], // tomato
  [226, 168, 82], // saffron
  [116, 168, 92], // basil
  [188, 86, 138], // berry
  [232, 210, 170], // cream
  [128, 84, 62], // cocoa
  [240, 140, 90], // apricot
]

export interface CardLook {
  /** 'glass': a full card; 'holo': an emissive outline with faint content */
  kind: 'glass' | 'holo'
  tone: RGB
  food: RGB
  /** fog 0..1 */
  fog: number
  fogColor: RGB
  alpha: number
  seed: number
}

export function cardLook(r: () => number, kind: CardLook['kind'], fog: number, fogColor: RGB, alpha = 1): CardLook {
  const tones = [VIOLET, LILAC, CYAN, ROSE, DEEP]
  return {
    kind,
    tone: tones[(r() * (kind === 'holo' ? 4 : 5)) | 0],
    food: FOODS[(r() * FOODS.length) | 0],
    fog,
    fogColor,
    alpha,
    seed: (r() * 1e9) | 0,
  }
}

/**
 * Draws a card into the parallelogram with corners tl, tr, bl (local card space is 1 x 1.3).
 */
export function drawCard(ctx: CanvasRenderingContext2D, tl: Pt, tr: Pt, bl: Pt, L: CardLook) {
  const r = rand(L.seed)
  ctx.save()
  ctx.transform(tr[0] - tl[0], tr[1] - tl[1], (bl[0] - tl[0]) / 1.3, (bl[1] - tl[1]) / 1.3, tl[0], tl[1])
  ctx.globalAlpha = L.alpha * (1 - L.fog * 0.85)
  const fogC = (c: RGB) => mix(c, L.fogColor, L.fog)
  const rr = (x: number, y: number, w: number, h: number, rad: number) => {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, rad)
  }
  if (L.kind === 'glass') {
    rr(0, 0, 1, 1.3, 0.08)
    const g = ctx.createLinearGradient(0, 0, 0.4, 1.3)
    g.addColorStop(0, css(fogC(mix(L.tone, BG, 0.42)), 0.9))
    g.addColorStop(1, css(fogC(mix(L.tone, BG, 0.72)), 0.9))
    ctx.fillStyle = g
    ctx.fill()
    ctx.lineWidth = 0.014
    ctx.strokeStyle = css(fogC(LILAC), 0.45)
    ctx.stroke()
    // photo
    rr(0.07, 0.07, 0.86, 0.66, 0.05)
    ctx.save()
    ctx.clip()
    const food = fogC(mix(L.food, VIOLET, 0.28))
    const pg = ctx.createRadialGradient(0.5, 0.42, 0.05, 0.5, 0.42, 0.6)
    pg.addColorStop(0, css(mix(food, [255, 255, 255], 0.15)))
    pg.addColorStop(1, css(mix(food, BG, 0.55)))
    ctx.fillStyle = pg
    ctx.fillRect(0.07, 0.07, 0.86, 0.66)
    // a plate with a few things on it
    ctx.beginPath()
    ctx.arc(0.5, 0.42, 0.26, 0, Math.PI * 2)
    ctx.fillStyle = css(fogC([226, 220, 236]), 0.5)
    ctx.fill()
    for (let i = 0; i < 5; i++) {
      ctx.beginPath()
      ctx.arc(0.5 + (r() - 0.5) * 0.3, 0.42 + (r() - 0.5) * 0.28, 0.05 + r() * 0.07, 0, Math.PI * 2)
      ctx.fillStyle = css(fogC(mix(FOODS[(r() * FOODS.length) | 0], VIOLET, 0.2)), 0.85)
      ctx.fill()
    }
    ctx.restore()
    // title and meta
    ctx.fillStyle = css(fogC(mix(LILAC, [255, 255, 255], 0.4)), 0.7)
    ctx.fillRect(0.08, 0.83, 0.5 + r() * 0.3, 0.07)
    ctx.fillStyle = css(fogC(LILAC), 0.35)
    ctx.fillRect(0.08, 0.97, 0.3 + r() * 0.25, 0.05)
    ctx.fillStyle = css(fogC(GOLD), 0.55)
    for (let i = 0; i < 4; i++) ctx.fillRect(0.08 + i * 0.07, 1.12, 0.045, 0.045)
    // the light catching its top edge
    ctx.fillStyle = css([255, 255, 255], 0.35)
    ctx.fillRect(0.12, 0, 0.76, 0.012)
  } else {
    ctx.globalCompositeOperation = 'lighter'
    rr(0, 0, 1, 1.3, 0.08)
    ctx.fillStyle = css(fogC(L.tone), 0.12)
    ctx.fill()
    ctx.lineWidth = 0.05
    ctx.strokeStyle = css(fogC(L.tone), 0.35)
    ctx.stroke()
    ctx.lineWidth = 0.018
    ctx.strokeStyle = css(fogC(mix(L.tone, [255, 255, 255], 0.5)), 0.8)
    ctx.stroke()
    rr(0.1, 0.1, 0.8, 0.6, 0.04)
    ctx.fillStyle = css(fogC(mix(L.food, L.tone, 0.5)), 0.28)
    ctx.fill()
    ctx.fillStyle = css(fogC(mix(L.tone, [255, 255, 255], 0.5)), 0.45)
    ctx.fillRect(0.1, 0.84, 0.6, 0.07)
    ctx.fillRect(0.1, 0.98, 0.36, 0.05)
  }
  ctx.restore()
}

/** A card standing in 3D: centre, size (width), yaw / pitch / roll in radians. Returns its item, or null. */
export function card3(P: Proj, c: V3, size: number, rot: V3, look: (z: number) => CardLook, bias = 0): Item | null {
  const [ya, pa, ro] = rot
  const cy = Math.cos(ya), sy = Math.sin(ya), cp = Math.cos(pa), sp = Math.sin(pa), cr = Math.cos(ro), sr = Math.sin(ro)
  const loc = (x: number, y: number): V3 => {
    // roll, then pitch (about x), then yaw (about y)
    let px = x * cr - y * sr
    let py = x * sr + y * cr
    let pz = 0
    const y2 = py * cp - pz * sp
    pz = py * sp + pz * cp
    py = y2
    const x2 = px * cy + pz * sy
    pz = -px * sy + pz * cy
    px = x2
    return [c[0] + px * size, c[1] + py * size, c[2] + pz * size]
  }
  const tl = P.pt(loc(-0.5, 0.65))
  const tr = P.pt(loc(0.5, 0.65))
  const bl = P.pt(loc(-0.5, -0.65))
  if (!tl || !tr || !bl) return null
  const z = (tl[2] + tr[2] + bl[2]) / 3
  const L = look(z)
  return { z: z + bias, draw: (ctx) => drawCard(ctx, [tl[0], tl[1]], [tr[0], tr[1]], [bl[0], bl[1]], L) }
}

// ---------------------------------------------------------------------------
// Layers: paint, bucket by depth, blur each bucket (depth of field)
// ---------------------------------------------------------------------------

/** Canvas 2D filters (Chromium, Firefox, recent Safari); elsewhere a downsample stands in for the blur. */
const CANVAS_FILTER = (() => {
  try {
    const x = document.createElement('canvas').getContext('2d')
    if (!x || !('filter' in x)) return false
    x.filter = 'blur(2px)'
    return x.filter === 'blur(2px)'
  } catch {
    return false
  }
})()

let scratchCanvas: HTMLCanvasElement | null = null
let softCanvas: HTMLCanvasElement | null = null

function scratch(w: number, h: number): HTMLCanvasElement {
  if (!scratchCanvas) scratchCanvas = document.createElement('canvas')
  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w
    scratchCanvas.height = h
  }
  return scratchCanvas
}

/** Draws src onto dst (both in canvas px), blurred by r canvas px. */
export function blit(dst: CanvasRenderingContext2D, src: HTMLCanvasElement, r: number) {
  dst.save()
  dst.setTransform(1, 0, 0, 1, 0, 0)
  if (r < 0.35) dst.drawImage(src, 0, 0)
  else if (CANVAS_FILTER) {
    dst.filter = `blur(${r.toFixed(2)}px)`
    dst.drawImage(src, 0, 0)
  } else {
    // downsample then scale back up: bilinear smoothing approximates a blur of about r
    const s = Math.max(1, r / 1.1)
    const w = Math.max(1, Math.round(src.width / s))
    const h = Math.max(1, Math.round(src.height / s))
    if (!softCanvas) softCanvas = document.createElement('canvas')
    softCanvas.width = w
    softCanvas.height = h
    const sx = softCanvas.getContext('2d')!
    sx.imageSmoothingQuality = 'high'
    sx.drawImage(src, 0, 0, w, h)
    dst.imageSmoothingQuality = 'high'
    dst.drawImage(softCanvas, 0, 0, w, h, 0, 0, src.width, src.height)
  }
  dst.restore()
}

export interface Pads {
  l: number
  r: number
  t: number
  b: number
}

/** Room a layer needs beyond the view so its parallax never shows an edge. */
export function padsOf(l: LayerDef, v: View): Pads {
  const turn = l.spin ? Math.ceil(Math.hypot(v.w, v.h) * Math.sin((Math.abs(l.spin) * Math.PI) / 180)) + 8 : 0
  const drift = Math.ceil(l.drift ?? 0) + 2
  const x = Math.ceil(Math.abs(l.px)) + drift + turn
  return { l: x, r: x, t: turn + drift, b: Math.ceil(l.py * PAGE_RANGE) + drift + turn }
}

/**
 * Paints one layer into its canvas (sized here), in small steps: it yields after every batch of items and after
 * every blur, so the caller can spread the work over idle time and never hold up a frame for long.
 */
export function* paintSteps(target: HTMLCanvasElement, l: LayerDef, items: Item[], v: View): Generator<void, void, void> {
  const p = padsOf(l, v)
  const q = l.q ?? 1
  const W = Math.max(1, Math.round((v.w + p.l + p.r) * q))
  const H = Math.max(1, Math.round((v.h + p.t + p.b) * q))
  target.width = W
  target.height = H
  const ctx = target.getContext('2d')!
  const fresh = () => {
    const sx = scratch(W, H).getContext('2d')!
    sx.setTransform(1, 0, 0, 1, 0, 0)
    sx.globalAlpha = 1
    sx.globalCompositeOperation = 'source-over'
    sx.clearRect(0, 0, W, H)
    sx.setTransform(q, 0, 0, q, p.l * q, p.t * q)
    return sx
  }
  if (l.base) {
    const sx = fresh()
    l.base(sx, { x: -p.l, y: -p.t, w: v.w + p.l + p.r, h: v.h + p.t + p.b })
    yield
    blit(ctx, scratch(W, H), (l.baseBlur ?? 0) * q)
    yield
  }
  const [z0, z1] = l.z
  const mine = items.filter((i) => i.z >= z0 && i.z < z1 && (l.only ? i.tag === l.only : !i.tag))
  if (!mine.length) return
  let far = z0
  for (const i of mine) if (i.z > far) far = i.z
  far = Math.min(z1, far + 1e-3)
  const near = Math.max(z0, 0.5)
  const n = Math.max(1, l.buckets ?? 3)
  for (let b = n - 1; b >= 0; b--) {
    const lo = b === 0 ? -Infinity : near * (far / near) ** (b / n)
    const hi = b === n - 1 ? Infinity : near * (far / near) ** ((b + 1) / n)
    const part = mine.filter((i) => i.z >= lo && i.z < hi).sort((a, c) => c.z - a.z)
    if (!part.length) continue
    const sx = fresh()
    for (let i = 0; i < part.length; i++) {
      part[i].draw(sx)
      if (i % 160 === 159) yield
    }
    yield
    const t = n === 1 ? 0.5 : b / (n - 1)
    blit(ctx, scratch(W, H), (l.blur[0] + (l.blur[1] - l.blur[0]) * t) * q)
    yield
    if (l.bloom) {
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = l.bloom[1]
      blit(ctx, scratch(W, H), l.bloom[0] * q)
      ctx.restore()
      yield
    }
  }
  if (l.scan) {
    // fine horizontal lines taken out of the light, after the blur, so they read as a projection
    const per = Math.max(2, l.scan[1] * q)
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = `rgba(0,0,0,${l.scan[0]})`
    for (let y = 0; y < H; y += per) ctx.fillRect(0, Math.round(y), W, Math.max(1, Math.round(per / 3)))
    ctx.restore()
  }
}
