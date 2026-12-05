/*
  The archive behind the Cookbooks shelf: a cathedral hall of holographic books, a step darker than its light so
  the moving books read, the edges bright. Two walls of dark glass carrying shelves of books made of light, a
  pillar of light at every bay, pointed arches and hovering orbs leading to a violet light right behind the
  shelf, all mirrored in a glassy floor; books held in beams in front of the shelves; depth of field and
  parallax by layer (engine.ts); glints that breathe; and books that fly between shelves (organize.ts).

  (It was chosen from a round of design directions: see git history, commits d7f28db, 055c349 and ae62701.)
*/
import {
  beam, card3, cardLook, css, CYAN, ellipseGlow, fillPoly, fogAt, glow, LILAC, mix, Proj, rand, sky, VIOLET, wall,
  type Built, type Fog, type Item, type LayerDef, type Pt, type Rect, type RGB, type V3, type View,
} from './engine'
import { floatingBook, holoTexture, holoTone, MAGENTA, wallGlint } from './holo'
import type { OrgSlot, OrgSpec } from './organize'

/** the dark glass behind the books */
const BACK: RGB = [7, 5, 17]

export function archiveHall(v: View): Built {
  const r = rand(23)
  // a touch wider on a phone, so more of the walls frame the title and the shelf
  const f = v.wide ? v.h * 0.62 : v.h * 0.41
  const pitch = 0.05
  const vpY = v.vy - v.volH * 0.18
  const P = new Proj({ x: 0, y: 4.6, z: -2, pitch, f, cx: v.vx, cy: vpY + f * Math.tan(pitch), near: 0.6 })
  const fog: Fog = { color: [30, 20, 68], density: 0.019 }
  // the shelves' books: fills and washes lowered, edges as bright
  const tex = holoTexture(5, 6, { dim: 0.5 })
  const items: Item[] = []
  const HALF = 6.6
  const BAY = 4.4
  const TIERS: [number, number][] = [[0.3, 4.9], [5.7, 10.3]]
  const TOP = 10.8
  const K = 0.3
  const AR = HALF * (1 + K)
  const AA = Math.acos(K / (1 + K))
  const step = (s: number) => Math.max(0.7, (s + 2) * 0.09)
  const ROWS = 6
  // the world height of each shelf's rail, row k counted from the top of a tier (the texture's rails sit 4px
  // above the bottom of each 48px row)
  const railY = (lo: number, hi: number, k: number) => hi - ((k * 48 + 44) / (ROWS * 48)) * (hi - lo)
  // a pointed arch: each side is an arc centred across the nave (K of the half width past the middle)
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
        wall(P, { tex, at: (s, t) => [x, hi - (hi - lo) * t, s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: 52, fog, light: 1.1, back: BACK, backAlpha: 0.76, phase, bias: 0.3 }, items)
        // mirrored in the glassy floor
        if (lo < 1) wall(P, { tex, at: (s, t) => [x, -(hi - (hi - lo) * t), s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: 52, fog, light: 0.26, phase, bias: 0.4 }, items)
        // a glint: a book that brightens and dims
        if (r() <= 0.55) {
          const row = (r() * ROWS) | 0
          const ry = railY(lo, hi, row)
          const rowW = (hi - lo) / ROWS
          const tone = holoTone(r)
          const s0 = z + 0.5 + r() * (BAY - 1.2)
          const it = wallGlint(P, x - side * 0.02, ry + 0.02, ry + rowW * (0.55 + r() * 0.3), s0, s0 + 0.14 + r() * 0.08, tone, fog)
          if (it) items.push(it)
        }
        // now and then a book lifted out of its slot, held in a beam from the rail
        if (r() <= 0.4) {
          const row = 1 + ((r() * (ROWS - 1)) | 0)
          const ry = railY(lo, hi, row)
          const sc = 1.2 + r() * 0.5
          const c: V3 = [side * (HALF - 0.8 - r() * 2.2), ry + 0.5 + r() * 0.8, z + 0.7 + r() * (BAY - 1.4)]
          items.push(...floatingBook(P, c, side, x - side * 0.05, ry, { t: 0.22 * sc, h: 0.86 * sc, d: 0.56 * sc }, [(r() - 0.5) * 0.9, (r() - 0.5) * 0.6], holoTone(r), fog))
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
            fringe(ctx, [pa[0], pa[1]], [pb[0], pb[1]], Math.max(1, k * 0.09), 0.18 * (1 - fg))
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
      // the arch rib
      const rib = arch(side, z).map((p) => P.pt(p))
      if (rib.every(Boolean)) {
        const pts = rib.map((p) => [p![0], p![1]] as Pt)
        const zz = rib[0]![2]
        const fg = fogAt(fog, zz)
        const k = P.k(zz)
        items.push({ z: zz - 0.5, draw: (ctx) => beam(ctx, pts, Math.max(0.7, k * 0.08), mix(LILAC, VIOLET, 0.5), 0.36 * (1 - fg)) })
      }
    }
    // a hovering orb of light in each bay, with a projected ring and a reflection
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
          glow(ctx, orb[0], orb[1], Math.max(3, k * 1.2), c, 0.45 * (1 - fg))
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
    const k = 0.66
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
    // the glassy floor: a runner of light toward the far end, and light joints converging on it
    const runner = [P.pt([-1.5, 0, 0]), P.pt([1.5, 0, 0]), P.pt([1.5, 0, 400]), P.pt([-1.5, 0, 400])]
    if (runner.every(Boolean)) {
      const pts = runner.map((p) => [p![0], p![1]] as Pt)
      const g = ctx.createLinearGradient(0, pts[0][1], 0, pts[2][1])
      g.addColorStop(0, css(VIOLET, 0.01))
      g.addColorStop(1, css(LILAC, 0.07))
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      fillPoly(ctx, pts, g)
      ctx.restore()
    }
    for (let xx = -6; xx <= 6; xx += 3) {
      const a = P.pt([xx, 0, 0.2])
      const b = P.pt([xx, 0, 300])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.6, VIOLET, 0.12)
    }
    // light seams across the floor at every bay line
    for (let zz = 0; zz < 200; zz += BAY) {
      const a = P.pt([-HALF, 0, zz])
      const b = P.pt([HALF, 0, zz])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.6, VIOLET, 0.09 * (1 - fogAt(fog, zz)))
    }
  }

  const scan: [number, number] = [0.16, 4]
  const bloom: [number, number] = [9, 0.42]
  const mid: LayerDef = { z: [20, 58], blur: [3, 4.2], q: 0.75, py: 0.12, px: 26, scan, bloom }
  const near: LayerDef = { z: [0, 20], blur: [2.2, 2.9], q: 1, py: 0.26, px: 58, scan, bloom }

  // books that fly between the shelves (organize.ts)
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
  const organizer: OrgSpec = {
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
  return {
    items,
    organizer,
    layers: [
      { z: [58, Infinity], blur: [4.2, 6.5], q: 0.5, py: 0.045, px: 10, base, baseBlur: 4, bloom: [8, 0.5] },
      mid,
      // the glints: sparse and blurred, so they get by at a lower resolution
      { ...mid, scan: undefined, only: 'glint', shimmer: 'breathe', q: 0.5 },
      near,
      { ...near, scan: undefined, only: 'glint', shimmer: 'breathe', q: 0.6 },
    ],
  }
}
