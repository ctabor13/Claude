/*
  The Nave, holographic (B1 to B3): the cathedral hall of direction B, with every book and shelf made of light.
  Same camera, bays, arches, violet light at the far end, mirrored floor, depth of field and parallax as B; the
  walls are dark glass carrying projected books, and two extra glint layers shimmer by opacity alone.
*/
import {
  beam, card3, cardLook, css, CYAN, ellipseGlow, fillPoly, fogAt, glow, LILAC, mix, Proj, rand, sky, VIOLET, wall,
  type Built, type Fog, type Item, type LayerDef, type Pt, type Rect, type RGB, type V3, type View,
} from './engine'
import { floatingBook, holoTexture, holoTone, jewel, jewelTexture, MAGENTA, wallGlint, type HoloStyle } from './holo'
import type { OrgSlot, OrgSpec } from './organize'

const BACK: RGB = [12, 9, 27]
const DEEP_BACK: RGB = [7, 5, 17]

/**
 * opts.organize (B3o): the Levitation hall a step darker (lower haze and fills, deeper shadows between the
 * shelves, edges as bright), with books that fly between shelves (organize.ts).
 */
export function naveHolo(v: View, style: HoloStyle, opts: { organize?: boolean } = {}): Built {
  const r = rand(23)
  const org = !!opts.organize
  const signal = style === 'signal'
  // a touch wider than B on a phone, so more of the walls frame the title and the shelf
  const f = v.wide ? v.h * 0.62 : v.h * 0.41
  const pitch = 0.05
  const vpY = v.vy - v.volH * 0.18
  const P = new Proj({ x: 0, y: 4.6, z: -2, pitch, f, cx: v.vx, cy: vpY + f * Math.tan(pitch), near: 0.6 })
  const fog: Fog = org ? { color: [30, 20, 68], density: 0.019 } : { color: [48, 32, 104], density: 0.017 }
  const jewels = style === 'jewel'
  const tex = jewels ? jewelTexture(9, 5) : holoTexture(style === 'signal' ? 13 : 5, 6, style, { dim: org ? 0.5 : 1 })
  const items: Item[] = []
  const HALF = 6.6
  const BAY = 4.4
  const TIERS: [number, number][] = [[0.3, 4.9], [5.7, 10.3]]
  const TOP = 10.8
  const K = 0.3
  const AR = HALF * (1 + K)
  const AA = Math.acos(K / (1 + K))
  const step = (s: number) => Math.max(0.7, (s + 2) * 0.09)
  const ROWS = jewels ? 5 : 6
  const ROW_PX = jewels ? 64 : 48
  const RAIL_PX = 44
  const TEX_UNIT = (ROWS * ROW_PX) / 4.6
  // the world height of each shelf's rail, row k counted from the top of a tier (where the texture's rail sits)
  const railY = (lo: number, hi: number, k: number) => hi - ((k * ROW_PX + RAIL_PX) / (ROWS * ROW_PX)) * (hi - lo)
  // B4: the recipes stand a little in front of the wall, on glass ledges that reach into the nave
  const INSET = jewels ? 0.35 : 0
  const LEDGE = 0.95
  const arch = (side: number, z: number): V3[] => {
    const out: V3[] = []
    const cxw = -side * HALF * K
    for (let i = 0; i <= 14; i++) {
      const a = (AA * i) / 14
      out.push([cxw + side * Math.cos(a) * AR, TOP + Math.sin(a) * AR, z])
    }
    return out
  }
  const fringe = (ctx: CanvasRenderingContext2D, a: Pt, b: Pt, off: number, alpha: number) => {
    beam(ctx, [[a[0] + off, a[1]], [b[0] + off, b[1]]], 0.6, CYAN, alpha)
    beam(ctx, [[a[0] - off, a[1]], [b[0] - off, b[1]]], 0.6, MAGENTA, alpha * 0.85)
  }

  for (let z = 0; z < 240; z += BAY) {
    for (const side of [-1, 1]) {
      const x = side * HALF
      for (const [lo, hi] of TIERS) {
        const phase = r() * 512
        const xp = x - side * INSET
        if (jewels) {
          // the dark glass of the wall behind the shelves
          wall(P, { tex, at: (s, t) => [x, hi - (hi - lo) * t, s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: TEX_UNIT, fog, light: 0, back: BACK, backAlpha: 0.55, phase, bias: 0.6 }, items)
        }
        wall(P, { tex, at: (s, t) => [xp, hi - (hi - lo) * t, s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: jewels ? TEX_UNIT : 52, fog, light: jewels ? 0.9 : signal ? 1.15 : 1.1, back: jewels ? undefined : org ? DEEP_BACK : BACK, backAlpha: signal ? 0.62 : org ? 0.76 : 0.38, phase, bias: 0.3 }, items)
        // mirrored in the glassy floor
        if (lo < 1) wall(P, { tex, at: (s, t) => [xp, -(hi - (hi - lo) * t), s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: jewels ? TEX_UNIT : 52, fog, light: jewels ? 0.5 : org ? 0.26 : 0.42, phase, bias: 0.4 }, items)
        if (jewels) {
          // the glass shelves: thin translucent panes reaching into the nave, a strip of light on the front edge
          for (let row = 0; row < ROWS; row++) {
            const y = railY(lo, hi, row)
            const zi = z + 0.35
            const zo = z + BAY - 0.35
            const inner = x - side * LEDGE
            const pane = P.poly([[x, y, zi], [inner, y, zi], [inner, y, zo], [x, y, zo]])
            const ea = P.pt([inner, y, zi])
            const eb = P.pt([inner, y, zo])
            if (!pane || !ea || !eb) continue
            const fg = fogAt(fog, pane.z)
            const k = P.k(pane.z)
            items.push({
              z: pane.z - 0.25,
              draw(ctx) {
                ctx.save()
                ctx.globalCompositeOperation = 'lighter'
                fillPoly(ctx, pane.pts, css(mix(LILAC, VIOLET, 0.5), 0.07 * (1 - fg)))
                ctx.restore()
                beam(ctx, [[ea[0], ea[1]], [eb[0], eb[1]]], Math.max(0.6, k * 0.03), LILAC, 0.75 * (1 - fg))
              },
            })
          }
        }
        // glints: a book brightening, or a band of light running along a shelf
        const nGlint = signal ? 2 : style === 'levitate' ? 1 : jewels ? 3 : 2
        for (let g = 0; g < nGlint; g++) {
          if (r() > (signal ? 0.6 : 0.55)) continue
          const row = (r() * ROWS) | 0
          const ry = railY(lo, hi, row)
          const rowW = (hi - lo) / ROWS
          const xw = x - side * (INSET + 0.02)
          const tone = jewels ? mix(jewel(r), [255, 255, 255], 0.2) : holoTone(r, style)
          const it = signal
            ? wallGlint(P, xw, ry, ry + 0.06, z + 0.4, z + BAY - 0.4, mix(tone, CYAN, 0.3), fog, 'band')
            : (() => {
              const s0 = z + 0.5 + r() * (BAY - 1.2)
              return wallGlint(P, xw, ry + 0.02, ry + rowW * (0.55 + r() * 0.3), s0, s0 + 0.14 + r() * 0.08, tone, fog, 'book')
            })()
          if (it) items.push(it)
        }
        // B3: books that have lifted out of their slots, held in a beam from the rail
        for (let n = 0; style === 'levitate' && n < (org ? 1 : 2); n++) {
          if (r() > (org ? 0.4 : 0.55)) continue
          const row = 1 + ((r() * (ROWS - 1)) | 0)
          const ry = railY(lo, hi, row)
          const sc = 1.2 + r() * 0.5
          const c: V3 = [side * (HALF - 0.8 - r() * 2.2), ry + 0.5 + r() * 0.8, z + 0.7 + r() * (BAY - 1.4)]
          items.push(...floatingBook(P, c, side, x - side * 0.05, ry, { t: 0.22 * sc, h: 0.86 * sc, d: 0.56 * sc }, [(r() - 0.5) * 0.9, (r() - 0.5) * 0.6], holoTone(r, style), fog))
        }
      }
      // the gallery rail between the tiers
      const ra = P.pt([x - side * 0.5, 5.35, z])
      const rb = P.pt([x - side * 0.5, 5.35, z + BAY])
      if (ra && rb) {
        const fg = fogAt(fog, (ra[2] + rb[2]) / 2)
        const k = P.k(ra[2])
        items.push({ z: (ra[2] + rb[2]) / 2 - 0.2, draw: (ctx) => beam(ctx, [[ra[0], ra[1]], [rb[0], rb[1]]], Math.max(0.6, k * 0.05), LILAC, 0.55 * (1 - fg)) })
      }
      // a pillar of light at the bay line, with a faint chromatic fringe, and its reflection
      const pa = P.pt([x - side * 0.2, 0, z])
      const pb = P.pt([x - side * 0.2, TOP, z])
      const pr = P.pt([x - side * 0.2, -3.8, z])
      if (pa && pb && pr) {
        const fg = fogAt(fog, pa[2])
        const k = P.k(pa[2])
        items.push({
          z: pa[2] - 0.5,
          draw(ctx) {
            beam(ctx, [[pa[0], pa[1]], [pb[0], pb[1]]], Math.max(0.8, k * 0.1), VIOLET, 0.6 * (1 - fg))
            fringe(ctx, [pa[0], pa[1]], [pb[0], pb[1]], Math.max(1, k * 0.09), (signal ? 0.3 : 0.18) * (1 - fg))
            const g = ctx.createLinearGradient(0, pa[1], 0, pr[1])
            g.addColorStop(0, css(VIOLET, 0.32 * (1 - fg)))
            g.addColorStop(1, css(VIOLET, 0))
            ctx.save()
            ctx.globalCompositeOperation = 'lighter'
            ctx.fillStyle = g
            const w = Math.max(1, k * 0.3)
            ctx.fillRect(pa[0] - w / 2, pa[1], w, pr[1] - pa[1])
            ctx.restore()
          },
        })
      }
      // the arch rib (doubled in Signal, like a pair of light rails)
      for (const dz of signal ? [-0.18, 0.18] : [0]) {
        const rib = arch(side, z + dz).map((p) => P.pt(p))
        if (rib.every(Boolean)) {
          const pts = rib.map((p) => [p![0], p![1]] as Pt)
          const zz = rib[0]![2]
          const fg = fogAt(fog, zz)
          const k = P.k(zz)
          items.push({ z: zz - 0.5, draw: (ctx) => beam(ctx, pts, Math.max(0.7, k * 0.08), mix(LILAC, VIOLET, 0.5), (signal ? 0.3 : 0.36) * (1 - fg)) })
        }
      }
    }
    // a hovering orb of light in each bay (in place of a lantern), with a projected ring and a reflection
    const orb = P.pt([0, 12.2, z + BAY / 2])
    const shine = P.pt([0, -12.2, z + BAY / 2])
    const ring: Pt[] = []
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2
      const p = P.pt([Math.cos(a) * 0.75, 12.2, z + BAY / 2 + Math.sin(a) * 0.75])
      if (p) ring.push([p[0], p[1]])
    }
    if (orb && shine) {
      const fg = fogAt(fog, orb[2])
      const k = P.k(orb[2])
      const c = r() < 0.3 ? mix(CYAN, LILAC, 0.5) : LILAC
      items.push({
        z: orb[2] - 0.6,
        draw(ctx) {
          glow(ctx, orb[0], orb[1], Math.max(3, k * 1.2), c, (org ? 0.45 : 0.7) * (1 - fg))
          if (ring.length > 20) beam(ctx, ring, Math.max(0.5, k * 0.02), c, 0.45 * (1 - fg))
          glow(ctx, shine[0], shine[1], Math.max(3, k * 1.5), c, 0.2 * (1 - fg))
        },
      })
    }
    // now and then a recipe card drifting down the nave
    if (r() < 0.35) {
      const it = card3(P, [(r() - 0.5) * 7, 6 + r() * 5, z + r() * BAY], 1.1, [(r() - 0.5) * 1.2, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5], (zz) => cardLook(r, 'holo', fogAt(fog, zz), fog.color, 0.9))
      if (it) items.push(it)
    }
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    const k = org ? 0.66 : 1
    const dk = (c: RGB): RGB => [c[0] * k, c[1] * k, c[2] * k]
    sky(ctx, rc, [
      [vpY - 420, dk([9, 7, 20])],
      [vpY - 120, dk([22, 16, 50])],
      [vpY, dk([62, 44, 124])],
      [vpY + 70, dk([28, 20, 62])],
      [v.h + 200, dk([9, 7, 18])],
    ])
    ellipseGlow(ctx, v.vx, vpY, v.w * 0.5, v.w * 0.42, VIOLET, 0.34 * k)
    ellipseGlow(ctx, v.vx, vpY - 6, 70, 80, LILAC, 0.16 * k)
    if (signal) ellipseGlow(ctx, v.vx, vpY + 4, v.w * 0.3, 26, CYAN, 0.08)
    // the glassy floor: a runner of light toward the far end, and light joints converging on it
    const runner = [P.pt([-1.5, 0, 0]), P.pt([1.5, 0, 0]), P.pt([1.5, 0, 400]), P.pt([-1.5, 0, 400])]
    if (runner.every(Boolean)) {
      const pts = runner.map((p) => [p![0], p![1]] as Pt)
      const g = ctx.createLinearGradient(0, pts[0][1], 0, pts[2][1])
      g.addColorStop(0, css(VIOLET, 0.01))
      g.addColorStop(1, css(LILAC, org ? 0.07 : 0.12))
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      fillPoly(ctx, pts, g)
      ctx.restore()
    }
    for (let xx = -6; xx <= 6; xx += signal ? 1.5 : 3) {
      const a = P.pt([xx, 0, 0.2])
      const b = P.pt([xx, 0, 300])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.6, VIOLET, signal ? 0.18 : 0.12)
    }
    // light seams across the floor at every bay line
    for (let zz = 0; zz < 200; zz += BAY) {
      const a = P.pt([-HALF, 0, zz])
      const b = P.pt([HALF, 0, zz])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.6, VIOLET, (signal ? 0.16 : 0.09) * (1 - fogAt(fog, zz)))
    }
  }

  const scan: [number, number] | undefined = signal ? [0.34, 3] : style === 'levitate' ? [0.16, 4] : undefined
  const shimmer: LayerDef['shimmer'] = signal ? 'flicker' : 'breathe'
  const bloom: [number, number] = [jewels ? 11 : 9, signal ? 0.55 : jewels ? 0.5 : org ? 0.42 : 0.65]
  const mid: LayerDef = { z: [20, 58], blur: jewels ? [3.4, 4.5] : [3, 4.2], q: 0.75, py: 0.12, px: 26, scan, bloom }
  const near: LayerDef = { z: [0, 20], blur: jewels ? [2.9, 3.5] : [2.2, 2.9], q: 1, py: 0.26, px: 58, scan, bloom }
  // B3o: books that fly between the shelves
  let organizer: OrgSpec | undefined
  if (org) {
    // a holobook in flight is drawn a little larger than the ones at rest (more so on a small screen)
    const BOOK = v.wide ? { w: 0.56, h: 0.8 } : { w: 0.66, h: 0.95 }
    // the walls come into view at this depth (the camera stands at z = -2)
    const zVis = Math.max(5, (HALF * f) / (v.w / 2) - 2 + 0.6)
    const inBay = (z: number) => {
      const b = Math.floor(z / BAY) * BAY
      return Math.min(b + BAY - 0.6, Math.max(b + 0.6, z))
    }
    const onScreen = (p: V3) => {
      const q = P.pt(p)
      return !!q && q[0] > -10 && q[0] < v.w + 10 && q[1] > 6 && q[1] < v.h * 0.8
    }
    const slot = (rr: () => number, z0: number, z1: number, side?: number, near?: OrgSlot, low?: boolean): OrgSlot => {
      if (near) return { at: [near.at[0], near.at[1], inBay(near.at[2] + (0.55 + rr() * 1.1) * (rr() < 0.5 ? -1 : 1))], side: near.side }
      const sd = side ?? (rr() < 0.5 ? -1 : 1)
      let best: OrgSlot | null = null
      for (let i = 0; i < 8; i++) {
        // on a phone the upper tier shows more (above the shelf, around the title)
        const [lo, hi] = TIERS[low || rr() < (v.wide ? 0.5 : 0.35) ? 0 : 1]
        const row = low ? 2 + ((rr() * (ROWS - 2)) | 0) : (rr() * ROWS) | 0
        best = { at: [sd * (HALF - 0.12), railY(lo, hi, row) + 0.36, inBay(z0 + rr() * Math.max(0.1, z1 - z0))], side: sd }
        if (onScreen(best.at)) break
      }
      return best!
    }
    const hr = rand(71)
    const hovers: OrgSlot[] = (v.wide ? [7, 11, 15, 20, 26] : [zVis + 1, zVis + 5, zVis + 10]).map((z, i) => {
      const sd = i % 2 ? 1 : -1
      const [lo, hi] = TIERS[hr() < 0.5 ? 0 : 1]
      return { at: [sd * (HALF - 1.5 - hr() * 1.1), railY(lo, hi, (hr() * ROWS) | 0) + 0.85, z], side: sd }
    })
    organizer = {
      f,
      project: (p) => P.pt(p),
      fog: (d) => fogAt(fog, d),
      slot,
      hovers,
      half: HALF,
      book: BOOK,
      tones: [mix(VIOLET, LILAC, 0.3), LILAC, [176, 150, 255], mix(CYAN, LILAC, 0.4), mix(MAGENTA, LILAC, 0.45)],
      classes: [
        { z: [zVis, 17], blur: 2.4, ref: zVis + 2, weight: v.wide ? 0.5 : 0.66 },
        { z: [17, 32], blur: 3.3, ref: 19, weight: v.wide ? 0.35 : 0.28 },
        { z: [32, 55], blur: 4.4, ref: 34, weight: v.wide ? 0.15 : 0.06 },
      ],
      busy: v.wide ? [8, 12] : [4, 7],
      swing: v.wide ? 2 : 3,
      low: 1.5,
      swoops: v.wide ? 0.12 : 0.32,
    }
  }
  return {
    items,
    organizer,
    layers: [
      { z: [58, Infinity], blur: [4.2, 6.5], q: 0.5, py: 0.045, px: 10, base, baseBlur: 4, bloom: [8, 0.5] },
      mid,
      // the glints: sparse and blurred, so they get by at a lower resolution
      { ...mid, scan: undefined, only: 'glint', shimmer, q: 0.5 },
      near,
      { ...near, scan: undefined, only: 'glint', shimmer, q: 0.6 },
    ],
  }
}
