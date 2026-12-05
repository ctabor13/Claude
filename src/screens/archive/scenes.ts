/*
  The archive's depth, part 2: five directions for what lies behind the shelf (design mockups).
  Each builds world geometry for a View and splits it into three or four pre-blurred depth layers.
*/
import {
  beam, BG, bookTexture, card3, cardLook, CYAN, css, DEEP, ellipseGlow, fillPoly, fogAt, GOLD, glow, LILAC, mix, Proj, rand, ROSE, sky, VIOLET, wall,
  type Built, type Fog, type Item, type Pt, type Rect, type RGB, type V3, type View,
} from './engine'
import { naveHolo } from './naveHolo'

export interface Scene {
  /** the switch letter: ?archive=a */
  key: string
  id: string
  name: string
  /** two plain sentences for people choosing between them */
  blurb: string
  /** layers turn and zoom (the well) rather than slide */
  mode?: 'slide' | 'turn'
  build(v: View): Built
}

// ---------------------------------------------------------------------------
// A. The Overlook: endless stacks seen from a high gallery
// ---------------------------------------------------------------------------

function overlook(v: View): Built {
  const r = rand(7)
  const f = v.wide ? v.h * 0.95 : v.h * 0.8
  // a high gallery: the horizon sits behind the title, so the stacks fill the space behind the shelf
  const pitch = v.wide ? 0.5 : 0.6
  const camY = 17
  const hy = v.wide ? v.ledge - v.volH * 1.32 : Math.max(52, v.ledge - v.volH * 1.35)
  const P = new Proj({ x: 0, y: camY, z: 0, pitch, f, cx: v.vx, cy: hy + f * Math.tan(pitch), near: 0.6 })
  const fog: Fog = { color: [44, 30, 92], density: 0.014 }
  const tex = bookTexture(11, 6, { holo: 0.05 })
  const items: Item[] = []
  const H = 6.6
  const HW = 1.1
  const PERIOD = 6.6
  const SEG = 12
  const GAP = 3.2
  const xs: number[] = []
  for (let k = -16; k < 16; k++) xs.push(k * PERIOD + PERIOD / 2)
  const step = (s: number) => Math.max(0.8, s * 0.1)

  for (const xc of xs) {
    const phase = (r() * 3) | 0
    for (let z0 = 3 + phase * 4.4; z0 < 340; z0 += SEG + GAP) {
      const z1 = z0 + SEG
      // cheap cull: the segment's middle is far outside the view
      const mid = P.pt([xc, H / 2, (z0 + z1) / 2])
      if (mid && (mid[0] < -v.w * 0.9 || mid[0] > v.w * 1.9)) continue
      // the face toward the camera's aisle: books
      const sideX = xc > 0 ? xc - HW : xc + HW
      wall(P, { tex, at: (s, t) => [sideX, H * (1 - t), s], s0: z0, s1: z1, step, texPerUnit: 44, fog, shade: 0.16, phase: r() * 512 }, items)
      // the top of the stack, with lit trim along its long edges
      const top = P.poly([[xc - HW, H, z0], [xc + HW, H, z0], [xc + HW, H, z1], [xc - HW, H, z1]])
      if (top) {
        const fg = fogAt(fog, top.z)
        const trimA = [P.pt([xc - HW, H, z0]), P.pt([xc - HW, H, z1])]
        const trimB = [P.pt([xc + HW, H, z0]), P.pt([xc + HW, H, z1])]
        const k = P.k(top.z)
        items.push({
          z: top.z - 0.4,
          draw(ctx) {
            fillPoly(ctx, top.pts, css(mix([20, 15, 42], fog.color, fg)))
            const w = Math.max(0.6, k * 0.05)
            for (const tr of [trimA, trimB]) if (tr[0] && tr[1]) beam(ctx, [[tr[0][0], tr[0][1]], [tr[1][0], tr[1][1]]], w, LILAC, 0.7 * (1 - fg))
          },
        })
      }
      // the end of the stack, facing us: dark, with a lit catalogue plate
      const end = P.poly([[xc - HW, H, z0], [xc + HW, H, z0], [xc + HW, 0, z0], [xc - HW, 0, z0]])
      if (end) {
        const fg = fogAt(fog, end.z)
        const plate = P.pt([xc, H * 0.82, z0])
        const k = P.k(end.z)
        const tone = [LILAC, CYAN, ROSE, GOLD][(r() * 4) | 0]
        items.push({
          z: end.z - 0.6,
          draw(ctx) {
            fillPoly(ctx, end.pts, css(mix([18, 14, 36], fog.color, fg)))
            if (plate) glow(ctx, plate[0], plate[1], Math.max(2, k * 0.9), tone, 0.5 * (1 - fg))
          },
        })
      }
      // a holographic card hovering over the stack, now and then
      if (r() < 0.22) {
        const it = card3(P, [xc, H + 1.6 + r() * 1.2, z0 + 2 + r() * (SEG - 4)], 1.6, [(r() - 0.5) * 0.8, -0.35, (r() - 0.5) * 0.2], (z) => cardLook(r, 'holo', fogAt(fog, z), fog.color))
        if (it) items.push(it)
      }
    }
  }
  // lanterns down the aisle beneath us, then lamps over the cross aisles
  for (let z = 22; z < 260; z *= 1.28) {
    const p = P.pt([(r() - 0.5) * 1.5, 10 + r() * 2.5, z])
    if (!p) continue
    const fg = fogAt(fog, p[2])
    const k = P.k(p[2])
    const c = r() < 0.45 ? GOLD : LILAC
    items.push({ z: p[2], draw: (ctx) => glow(ctx, p[0], p[1], Math.max(3, k * 1.5), c, 0.6 * (1 - fg)) })
  }
  for (let i = 0; i < 70; i++) {
    const x = (Math.floor(r() * 18) - 9) * PERIOD
    const z = 16 + r() * 250
    const p = P.pt([x, 9 + r() * 2, z])
    if (!p) continue
    const fg = fogAt(fog, p[2])
    const c = r() < 0.3 ? GOLD : r() < 0.5 ? CYAN : LILAC
    const k = P.k(p[2])
    items.push({ z: p[2], draw: (ctx) => glow(ctx, p[0], p[1], Math.max(3, k * 1.3), c, 0.55 * (1 - fg)) })
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    sky(ctx, rc, [
      [hy - 300, [11, 9, 20]],
      [hy - 60, [26, 19, 56]],
      [hy + 4, [50, 35, 100]],
      [hy + 90, [38, 27, 80]],
      [hy + 320, [18, 13, 36]],
      [v.h + 300, [10, 8, 18]],
    ])
    ellipseGlow(ctx, v.vx, hy + 10, v.w * 0.8, 110, VIOLET, 0.22)
    ellipseGlow(ctx, v.vx + v.w * 0.2, hy, v.w * 0.45, 50, ROSE, 0.08)
    // a soft runner of light down the aisle beneath us
    const run = [P.pt([-1.3, 0, 3]), P.pt([1.3, 0, 3]), P.pt([1.3, 0, 360]), P.pt([-1.3, 0, 360])]
    if (run.every(Boolean)) {
      const pts = run.map((p) => [p![0], p![1]] as Pt)
      const g = ctx.createLinearGradient(0, pts[0][1], 0, pts[2][1])
      g.addColorStop(0, css(VIOLET, 0.03))
      g.addColorStop(0.7, css(VIOLET, 0.16))
      g.addColorStop(1, css(LILAC, 0.05))
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      fillPoly(ctx, pts, g)
      ctx.restore()
    }
    // a faint light line down every aisle, converging on the horizon (the one under us stays dark)
    for (let k = -16; k <= 16; k++) {
      if (k === 0) continue
      const x = k * PERIOD
      const pts: Pt[] = []
      let prev: [number, number, number] | null = null
      for (let z = 2; z < 520; z *= 1.08) {
        const p = P.pt([x, 0, z])
        if (!p) continue
        if (prev) {
          const fg = fogAt(fog, (p[2] + prev[2]) / 2)
          beam(ctx, [[prev[0], prev[1]], [p[0], p[1]]], Math.max(0.5, P.k(p[2]) * 0.08), k % 2 ? VIOLET : CYAN, 0.2 * (1 - fg))
        }
        prev = p
        pts.push([p[0], p[1]])
      }
    }
  }

  return {
    items,
    layers: [
      { z: [110, Infinity], blur: [4.5, 6.5], q: 0.5, py: 0.05, px: 10, base, baseBlur: 4 },
      { z: [42, 110], blur: [3.2, 4.4], q: 0.75, py: 0.13, px: 26 },
      { z: [0, 42], blur: [2.5, 3.2], q: 1, py: 0.28, px: 56 },
    ],
  }
}

// ---------------------------------------------------------------------------
// B. The Nave: a cathedral library hall fading into violet fog
// ---------------------------------------------------------------------------

function nave(v: View): Built {
  const r = rand(23)
  const f = v.wide ? v.h * 0.62 : v.h * 0.47
  const pitch = 0.05
  const vpY = v.vy - v.volH * 0.18
  const P = new Proj({ x: 0, y: 4.6, z: -2, pitch, f, cx: v.vx, cy: vpY + f * Math.tan(pitch), near: 0.6 })
  const fog: Fog = { color: [48, 32, 100], density: 0.017 }
  const tex = bookTexture(5, 6, { holo: 0.04 })
  const items: Item[] = []
  const HALF = 6.6
  const BAY = 4.4
  const TIERS: [number, number][] = [[0.3, 4.9], [5.7, 10.3]]
  const TOP = 10.8
  // a pointed arch: each side is an arc centred across the nave (K of the half width past the middle)
  const K = 0.3
  const AR = HALF * (1 + K)
  const AA = Math.acos(K / (1 + K))
  const APEX = TOP + AR * Math.sin(AA)
  const step = (s: number) => Math.max(0.7, (s + 2) * 0.09)
  const arch = (side: number, z: number): V3[] => {
    const out: V3[] = []
    const cxw = -side * HALF * K
    for (let i = 0; i <= 14; i++) {
      const a = (AA * i) / 14
      out.push([cxw + side * Math.cos(a) * AR, TOP + Math.sin(a) * AR, z])
    }
    return out
  }

  for (let z = 0; z < 240; z += BAY) {
    for (const side of [-1, 1]) {
      const x = side * HALF
      for (const [lo, hi] of TIERS) {
        const phase = r() * 512
        wall(P, { tex, at: (s, t) => [x, hi - (hi - lo) * t, s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: 52, fog, shade: 0.1, phase, bias: 0.3 }, items)
        // the same books mirrored in the polished floor
        if (lo < 1) wall(P, { tex, at: (s, t) => [x, -(hi - (hi - lo) * t), s], s0: z + 0.4, s1: z + BAY - 0.4, step, texPerUnit: 52, fog, shade: 0.35, phase, alpha: 0.32, bias: 0.4 }, items)
      }
      // the gallery rail between the tiers
      const ra = P.pt([x - side * 0.5, 5.35, z])
      const rb = P.pt([x - side * 0.5, 5.35, z + BAY])
      if (ra && rb) {
        const fg = fogAt(fog, (ra[2] + rb[2]) / 2)
        const k = P.k(ra[2])
        items.push({ z: (ra[2] + rb[2]) / 2 - 0.2, draw: (ctx) => beam(ctx, [[ra[0], ra[1]], [rb[0], rb[1]]], Math.max(0.6, k * 0.05), LILAC, 0.5 * (1 - fg)) })
      }
      // a lit pilaster at the bay line, and its reflection in the floor
      const pa = P.pt([x - side * 0.2, 0, z])
      const pb = P.pt([x - side * 0.2, TOP, z])
      const pr = P.pt([x - side * 0.2, -3.8, z])
      if (pa && pb && pr) {
        const fg = fogAt(fog, pa[2])
        const k = P.k(pa[2])
        items.push({
          z: pa[2] - 0.5,
          draw(ctx) {
            beam(ctx, [[pa[0], pa[1]], [pb[0], pb[1]]], Math.max(0.8, k * 0.12), VIOLET, 0.55 * (1 - fg))
            const g = ctx.createLinearGradient(0, pa[1], 0, pr[1])
            g.addColorStop(0, css(VIOLET, 0.3 * (1 - fg)))
            g.addColorStop(1, css(VIOLET, 0))
            ctx.save()
            ctx.globalCompositeOperation = 'lighter'
            ctx.fillStyle = g
            const w = Math.max(1, k * 0.32)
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
        items.push({ z: zz - 0.5, draw: (ctx) => beam(ctx, pts, Math.max(0.7, k * 0.09), mix(LILAC, VIOLET, 0.5), 0.34 * (1 - fg)) })
      }
    }
    // a hanging lamp in the middle of each bay
    const lamp = P.pt([0, 12.4, z + BAY / 2])
    const hook = P.pt([0, APEX - 0.4, z + BAY / 2])
    const shine = P.pt([0, -12.4, z + BAY / 2])
    if (lamp && hook && shine) {
      const fg = fogAt(fog, lamp[2])
      const k = P.k(lamp[2])
      const c = mix(GOLD, LILAC, 0.35 + r() * 0.3)
      items.push({
        z: lamp[2] - 0.6,
        draw(ctx) {
          ctx.strokeStyle = css(LILAC, 0.18 * (1 - fg))
          ctx.lineWidth = Math.max(0.5, k * 0.02)
          ctx.beginPath()
          ctx.moveTo(hook[0], hook[1])
          ctx.lineTo(lamp[0], lamp[1])
          ctx.stroke()
          glow(ctx, lamp[0], lamp[1], Math.max(3, k * 1.6), c, 0.75 * (1 - fg))
          glow(ctx, shine[0], shine[1], Math.max(3, k * 1.9), c, 0.22 * (1 - fg))
        },
      })
    }
    // now and then a card drifting down the nave
    if (r() < 0.5) {
      const it = card3(P, [(r() - 0.5) * 7, 6 + r() * 5, z + r() * BAY], 1.1, [(r() - 0.5) * 1.2, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5], (zz) => cardLook(r, 'holo', fogAt(fog, zz), fog.color, 0.9))
      if (it) items.push(it)
    }
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    sky(ctx, rc, [
      [vpY - 420, [10, 8, 20]],
      [vpY - 120, [24, 18, 50]],
      [vpY, [62, 44, 120]],
      [vpY + 70, [30, 22, 62]],
      [v.h + 200, [10, 8, 18]],
    ])
    ellipseGlow(ctx, v.vx, vpY, v.w * 0.5, v.w * 0.42, VIOLET, 0.34)
    ellipseGlow(ctx, v.vx, vpY - 6, 70, 80, LILAC, 0.16)
    // the polished floor: a runner of light toward the far end, and faint joints converging on it
    const runner = [P.pt([-1.5, 0, 0]), P.pt([1.5, 0, 0]), P.pt([1.5, 0, 400]), P.pt([-1.5, 0, 400])]
    if (runner.every(Boolean)) {
      const pts = runner.map((p) => [p![0], p![1]] as Pt)
      const g = ctx.createLinearGradient(0, pts[0][1], 0, pts[2][1])
      g.addColorStop(0, css(VIOLET, 0.01))
      g.addColorStop(1, css(LILAC, 0.12))
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      fillPoly(ctx, pts, g)
      ctx.restore()
    }
    for (let x = -6; x <= 6; x += 2) {
      const a = P.pt([x, 0, 0.2])
      const b = P.pt([x, 0, 300])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.6, VIOLET, 0.14)
    }
  }

  return {
    items,
    layers: [
      { z: [58, Infinity], blur: [4.2, 6.5], q: 0.5, py: 0.045, px: 10, base, baseBlur: 4 },
      { z: [20, 58], blur: [3.2, 4.4], q: 0.75, py: 0.12, px: 26 },
      { z: [0, 20], blur: [2.5, 3.2], q: 1, py: 0.26, px: 58 },
    ],
  }
}

// ---------------------------------------------------------------------------
// C. Drift: recipe cards floating in deep violet space
// ---------------------------------------------------------------------------

function driftScene(v: View): Built {
  const r = rand(41)
  const f = v.wide ? v.h * 1.1 : v.h * 0.9
  const P = new Proj({ x: 0, y: 0, z: 0, pitch: 0, f, cx: v.vx, cy: v.vy, near: 0.5 })
  const fog: Fog = { color: [40, 28, 86], density: 0.0085 }
  const items: Item[] = []
  // the shelf's own zone, which near cards keep clear of
  const shelfTop = v.ledge - v.volH * 1.05
  const shelfBottom = v.ledge + v.volH * 0.35
  const bands: [number, number, number][] = [
    [62, 170, v.wide ? 160 : 90],
    [26, 62, v.wide ? 40 : 22],
    [9, 26, v.wide ? 10 : 5],
  ]
  // two arms of a spiral, winding away behind the shelf: a stream of recipes you never reach
  for (let arm = 0; arm < 2; arm++) {
    const n = v.wide ? 120 : 80
    for (let i = 0; i < n; i++) {
      const u = i / n + r() * 0.012
      const z = 8 + u * 150
      const a = arm * Math.PI + u * Math.PI * 2.6 + 0.6
      // an ellipse shaped like the screen, so the arms sweep in from every edge
      const rad = (1 - u * 0.35) * (0.8 + r() * 0.45) * (v.wide ? 9 : 5.2)
      const x = Math.cos(a) * rad * (v.wide ? 1.7 : 0.8) + (r() - 0.5) * 1.6
      const y = Math.sin(a) * rad * (v.wide ? 1 : 1.5) - (v.wide ? 0 : 1.2) + (r() - 0.5) * 1.6
      const sy = v.vy - (f * y) / z
      const sx = v.vx + (f * x) / z
      // keep the near ones out of the shelf itself
      if (z < 26 && sy > shelfTop && sy < shelfBottom && Math.abs(sx - v.vx) < v.volH * 1.3) continue
      const it = card3(P, [x, y, z], 1.05 + r() * 0.5, [(r() - 0.5) * 1.2, (r() - 0.5) * 0.8, a + Math.PI / 2 + (r() - 0.5) * 0.8], (zz) =>
        cardLook(r, r() < 0.3 ? 'holo' : 'glass', fogAt(fog, zz), fog.color, z < 26 ? 0.75 : 0.95),
      )
      if (it) items.push(it)
    }
  }
  // a few big soft cards just behind the shelf, at the edges of the screen
  for (let i = 0; i < (v.wide ? 8 : 5); i++) {
    const z = 6 + r() * 3
    const left = i % 2 === 0
    const sx = left ? v.w * (-0.06 + r() * 0.14) : v.w * (0.92 + r() * 0.14)
    const sy = v.h * (0.08 + r() * 0.8)
    const it = card3(P, [((sx - v.vx) * z) / f, -((sy - v.vy) * z) / f, z], 1.3, [(r() - 0.5) * 1.2, (r() - 0.5) * 0.8, (r() - 0.5) * 1], (zz) =>
      cardLook(r, 'glass', fogAt(fog, zz), fog.color, 0.55),
    )
    if (it) items.push(it)
  }
  for (const [z0, z1, n] of bands) {
    for (let i = 0; i < n; i++) {
      const z = z0 + (z1 - z0) * r()
      let sx = 0
      let sy = 0
      for (let tries = 0; tries < 12; tries++) {
        sx = -0.15 * v.w + r() * v.w * 1.3
        sy = -0.1 * v.h + r() * v.h * 1.45
        const inShelf = sy > shelfTop && sy < shelfBottom && Math.abs(sx - v.vx) < v.volH * (z0 < 26 ? 1.4 : 0.6)
        if (!inShelf || z0 >= 62) break
      }
      const x = ((sx - v.vx) * z) / f
      const y = -((sy - v.vy) * z) / f
      const size = z0 >= 62 ? 1.2 + r() * 0.8 : 1 + r() * 0.5
      const it = card3(P, [x, y, z], size, [(r() - 0.5) * 1.3, (r() - 0.5) * 0.9, (r() - 0.5) * 0.8], (zz) =>
        cardLook(r, r() < 0.25 ? 'holo' : 'glass', fogAt(fog, zz), fog.color, z0 < 26 ? 0.9 : 1),
      )
      if (it) items.push(it)
    }
  }
  // star dust far behind the cards
  for (let i = 0; i < (v.wide ? 220 : 120); i++) {
    const sx = -0.15 * v.w + r() * v.w * 1.3
    const sy = -0.1 * v.h + r() * v.h * 1.45
    const c = [LILAC, CYAN, ROSE, VIOLET][(r() * 4) | 0]
    const a = 0.25 + r() * 0.5
    const rad = 1.2 + r() * 2.2
    items.push({ z: 170 + r() * 50, draw: (ctx) => glow(ctx, sx, sy, rad, c, a) })
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    sky(ctx, rc, [
      [rc.y, [10, 8, 20]],
      [v.vy - 120, [22, 16, 46]],
      [v.vy + 60, [28, 20, 58]],
      [v.h * 0.8, [16, 12, 32]],
      [rc.y + rc.h, [10, 8, 18]],
    ])
    // nebula: a few great clouds, then many small puffs that the blur melts together
    ellipseGlow(ctx, v.vx, v.vy, v.w * 0.75, v.h * 0.32, VIOLET, 0.32)
    ellipseGlow(ctx, v.vx - v.w * 0.45, v.vy - v.h * 0.22, v.w * 0.6, v.h * 0.25, DEEP, 0.28)
    ellipseGlow(ctx, v.vx + v.w * 0.5, v.vy + v.h * 0.35, v.w * 0.7, v.h * 0.3, ROSE, 0.1)
    ellipseGlow(ctx, v.vx + v.w * 0.35, v.vy - v.h * 0.3, v.w * 0.4, v.h * 0.18, CYAN, 0.07)
    const n = rand(9)
    for (let i = 0; i < 160; i++) {
      const a = n() * Math.PI * 2
      const d = Math.pow(n(), 0.7) * v.h * 0.7
      const x = v.vx + Math.cos(a) * d * 1.2
      const y = v.vy + Math.sin(a) * d * 0.7
      const c = [VIOLET, DEEP, LILAC, ROSE][(n() * 4) | 0]
      ellipseGlow(ctx, x, y, 30 + n() * 90, 18 + n() * 50, c, 0.05 + n() * 0.06)
    }
  }

  return {
    items,
    layers: [
      { z: [60, Infinity], blur: [4.6, 6.5], q: 0.5, py: 0.06, px: 12, base, baseBlur: 14, drift: 5 },
      { z: [24, 60], blur: [3.4, 4.4], q: 0.75, py: 0.15, px: 30, drift: 8 },
      { z: [0, 24], blur: [3.2, 3.8], q: 1, py: 0.32, px: 64, drift: 11 },
    ],
  }
}

// ---------------------------------------------------------------------------
// D. The Well: a round archive shaft, looking straight down
// ---------------------------------------------------------------------------

function well(v: View): Built {
  const r = rand(77)
  const f = v.wide ? v.h * 0.62 : v.h * 0.55
  // looking straight down: x right, y up the screen, z the depth below us
  const P = new Proj({ x: 0, y: 0, z: 0, pitch: 0, f, cx: v.vx, cy: v.vy, near: 0.4 })
  const fog: Fog = { color: [46, 30, 96], density: 0.03 }
  const tex = bookTexture(31, 4, { holo: 0.05, tint: 0.3 })
  const items: Item[] = []
  const R = 5.2
  const LEVEL = 2.8
  const BOOKS = 2.1
  for (let k = 0; k < 44; k++) {
    const z0 = 1.2 + k * LEVEL
    const rotate = r() * Math.PI * 2
    const screenR = (f * R) / z0
    const n = Math.max(18, Math.min(84, Math.round((Math.PI * 2 * screenR) / 22)))
    const arc = (Math.PI * 2 * R) / n
    // the wall of books: s runs round the shaft (arc length), t down the level
    const at = (s: number, t: number): V3 => {
      const a = rotate + s / R
      return [Math.cos(a) * R, Math.sin(a) * R, z0 + t * BOOKS]
    }
    const near = Math.max(0, (12 - z0) / 12)
    wall(P, { tex, at, s0: 0, s1: Math.PI * 2 * R, step: () => arc, texPerUnit: tex.height / BOOKS, fog, shade: 0.05 + near * 0.4, phase: r() * 512, bias: 0.2 }, items)
    // the walkway ring under the books, and its lit rail
    const zr = z0 + BOOKS + 0.15
    const ring: Pt[] = []
    const inner: Pt[] = []
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2
      const o = P.pt([Math.cos(a) * R, Math.sin(a) * R, zr])
      const p = P.pt([Math.cos(a) * (R - 0.9), Math.sin(a) * (R - 0.9), zr])
      if (o) ring.push([o[0], o[1]])
      if (p) inner.push([p[0], p[1]])
    }
    if (ring.length > 60 && inner.length > 60) {
      const fg = fogAt(fog, zr)
      const k2 = P.k(zr)
      const railC = [LILAC, VIOLET, LILAC, ROSE][(r() * 4) | 0]
      const lamps: [Pt, RGB][] = []
      const m = 6 + ((r() * 4) | 0)
      for (let i = 0; i < m; i++) {
        const a = rotate + (i / m) * Math.PI * 2
        const p = P.pt([Math.cos(a) * (R - 0.9), Math.sin(a) * (R - 0.9), zr - 0.3])
        if (p) lamps.push([[p[0], p[1]], [GOLD, LILAC, ROSE, CYAN][(r() * 4) | 0]])
      }
      items.push({
        z: zr - 0.1,
        draw(ctx) {
          ctx.beginPath()
          ring.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
          for (let i = inner.length - 1; i >= 0; i--) ctx.lineTo(inner[i][0], inner[i][1])
          ctx.closePath()
          ctx.fillStyle = css(mix([20, 15, 40], fog.color, fg))
          ctx.fill('evenodd')
          beam(ctx, inner, Math.max(0.6, k2 * 0.06), railC, 0.45 * (1 - fg))
          for (const [p, c] of lamps) glow(ctx, p[0], p[1], Math.max(2.5, k2 * 0.7), c, 0.6 * (1 - fg))
        },
      })
    }
    // now and then a catwalk across the shaft
    if (k % 5 === 3) {
      const a = r() * Math.PI
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const w = 0.5
      const bridge = P.poly([
        [-R * ca - w * sa, -R * sa + w * ca, zr],
        [R * ca - w * sa, R * sa + w * ca, zr],
        [R * ca + w * sa, R * sa - w * ca, zr],
        [-R * ca + w * sa, -R * sa - w * ca, zr],
      ])
      const e1 = [P.pt([-R * ca - w * sa, -R * sa + w * ca, zr]), P.pt([R * ca - w * sa, R * sa + w * ca, zr])]
      const e2 = [P.pt([-R * ca + w * sa, -R * sa - w * ca, zr]), P.pt([R * ca + w * sa, R * sa - w * ca, zr])]
      if (bridge && e1[0] && e1[1] && e2[0] && e2[1]) {
        const fg = fogAt(fog, zr)
        const k2 = P.k(zr)
        items.push({
          z: zr - 0.8,
          draw(ctx) {
            fillPoly(ctx, bridge.pts, css(mix([22, 16, 44], fog.color, fg)))
            for (const e of [e1, e2]) beam(ctx, [[e[0]![0], e[0]![1]], [e[1]![0], e[1]![1]]], Math.max(0.6, k2 * 0.05), VIOLET, 0.55 * (1 - fg))
          },
        })
      }
    }
  }
  // cards drifting down the shaft, never landing
  for (let i = 0; i < (v.wide ? 26 : 18); i++) {
    const z = 4 + Math.pow(r(), 1.4) * 70
    const a = r() * Math.PI * 2
    const d = Math.sqrt(r()) * (R - 1.6)
    const it = card3(P, [Math.cos(a) * d, Math.sin(a) * d, z], 0.9, [(r() - 0.5) * 1.4, (r() - 0.5) * 1.4, r() * Math.PI * 2], (zz) => cardLook(r, r() < 0.5 ? 'holo' : 'glass', fogAt(fog, zz), fog.color, 0.85), -1)
    if (it) items.push(it)
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    ctx.fillStyle = css(BG)
    ctx.fillRect(rc.x, rc.y, rc.w, rc.h)
    const g = ctx.createRadialGradient(v.vx, v.vy, 0, v.vx, v.vy, Math.hypot(v.w, v.h) * 0.75)
    g.addColorStop(0, css([120, 92, 220]))
    g.addColorStop(0.05, css([70, 50, 140]))
    g.addColorStop(0.2, css([40, 28, 84]))
    g.addColorStop(0.55, css([20, 15, 40]))
    g.addColorStop(1, css([10, 8, 18]))
    ctx.fillStyle = g
    ctx.fillRect(rc.x, rc.y, rc.w, rc.h)
    glow(ctx, v.vx, v.vy, 70, LILAC, 0.7, 0.3)
    glow(ctx, v.vx, v.vy, 200, VIOLET, 0.35, 0.5)
  }

  return {
    items,
    origin: [v.vx, v.vy],
    layers: [
      { z: [26, Infinity], blur: [4, 6.5], q: 0.55, py: 0, px: 0, zoom: 1.05, spin: 3, base, baseBlur: 4 },
      { z: [9, 26], blur: [3.2, 4.4], q: 0.75, py: 0, px: 0, zoom: 1.16, spin: 6 },
      { z: [0, 9], blur: [2.5, 3.2], q: 1, py: 0, px: 0, zoom: 1.38, spin: 10 },
    ],
  }
}

// ---------------------------------------------------------------------------
// E. Horizon: rows of glowing shelves to the edge of the world
// ---------------------------------------------------------------------------

function horizonScene(v: View): Built {
  const r = rand(5)
  const f = v.wide ? v.h * 0.85 : v.h * 0.72
  const pitch = v.wide ? 0.26 : 0.3
  const hy = v.wide ? v.ledge - v.volH * 1.05 : v.ledge - v.volH * 1.08
  const camY = 6.5
  const P = new Proj({ x: 0, y: camY, z: 0, pitch, f, cx: v.vx, cy: hy + f * Math.tan(pitch), near: 0.6 })
  const fog: Fog = { color: [52, 34, 104], density: 0.0125 }
  const tex = bookTexture(19, 1, { rowH: 56, holo: 0.06 })
  const items: Item[] = []
  const L = 6
  const ROW = 8
  const TIER = 1.1
  for (let j = 0; j < 38; j++) {
    const z = 10 + j * ROW
    // cases either side of an open aisle that runs from the shelf to the horizon
    const off = (j % 2) * 2.2 + r() * 0.5
    for (let i = -12; i < 12; i++) {
      const side = i < 0 ? -1 : 1
      const n = i < 0 ? -1 - i : i
      const inner = 1.5 + off + n * 7.4
      const x0 = side > 0 ? inner : -inner - L
      const x1 = x0 + L
      const midp = P.pt([(x0 + x1) / 2, 1, z])
      if (!midp || midp[0] < -v.w * 0.7 || midp[0] > v.w * 1.7) continue
      if (r() < 0.07) continue
      // a glass case of one to three shelves
      const p = r()
      const tiers = p < 0.5 ? 3 : p < 0.85 ? 2 : 1
      const nearShade = Math.max(0, (34 - z) / 34) * 0.3
      for (let t = 0; t < tiers; t++) {
        const y0 = 0.5 + t * TIER
        const y1 = y0 + 0.85
        const phase = r() * 512
        const step = () => L / 3
        wall(P, { tex, at: (s, tt) => [x0 + s, y1 - (y1 - y0) * tt, z], s0: 0, s1: L, step, texPerUnit: 512 / 7.5, fog, shade: 0.18 + nearShade, phase }, items)
        // the bottom shelf, mirrored in the glassy floor
        if (t === 0) wall(P, { tex, at: (s, tt) => [x0 + s, -(y1 - (y1 - y0) * tt), z], s0: 0, s1: L, step, texPerUnit: 512 / 7.5, fog, shade: 0.4, phase, alpha: 0.3 }, items)
        // the glass ledge: a pale slab and its lit front edge, like the shelf in front of you
        const slab = P.poly([[x0 - 0.15, y0, z], [x1 + 0.15, y0, z], [x1 + 0.15, y0, z + 0.9], [x0 - 0.15, y0, z + 0.9]])
        const ea = P.pt([x0 - 0.15, y0, z - 0.02])
        const eb = P.pt([x1 + 0.15, y0, z - 0.02])
        const ra = P.pt([x0 - 0.15, -y0, z - 0.02])
        const rb = P.pt([x1 + 0.15, -y0, z - 0.02])
        if (slab && ea && eb && ra && rb) {
          const fg = fogAt(fog, ea[2])
          const k = P.k(ea[2])
          const bottom = t === 0
          items.push({
            z: ea[2] - 0.05,
            draw(ctx) {
              fillPoly(ctx, slab.pts, css(mix(LILAC, fog.color, fg), 0.12))
              beam(ctx, [[ea[0], ea[1]], [eb[0], eb[1]]], Math.max(0.8, k * 0.07), mix(LILAC, VIOLET, 0.4), 1 - fg)
              if (bottom) beam(ctx, [[ra[0], ra[1]], [rb[0], rb[1]]], Math.max(0.6, k * 0.045), VIOLET, 0.3 * (1 - fg))
            },
          })
        }
      }
      // the case's glass uprights
      const top = 0.5 + (tiers - 1) * TIER + 1.05
      const posts = [x0 - 0.15, x1 + 0.15].map((x) => [P.pt([x, 0, z]), P.pt([x, top, z])])
      if (posts.every((q) => q[0] && q[1])) {
        const fg = fogAt(fog, z)
        const k = P.k(posts[0][0]![2])
        items.push({
          z: posts[0][0]![2] - 0.04,
          draw(ctx) {
            for (const [a, b] of posts) beam(ctx, [[a![0], a![1]], [b![0], b![1]]], Math.max(0.5, k * 0.03), VIOLET, 0.35 * (1 - fg))
          },
        })
      }
    }
  }

  // recipe cards hovering down the aisle, always a little further on
  for (let z = 12; z < 260; z *= 1.22) {
    const it = card3(P, [(r() - 0.5) * 1.6, 2.2 + r() * 1.6, z], 0.9, [(r() - 0.5) * 0.9, -0.2 + (r() - 0.5) * 0.3, (r() - 0.5) * 0.4], (zz) => cardLook(r, 'holo', fogAt(fog, zz), fog.color, 0.8))
    if (it) items.push(it)
  }

  const base = (ctx: CanvasRenderingContext2D, rc: Rect) => {
    sky(ctx, rc, [
      [rc.y, [9, 8, 18]],
      [hy - 200, [20, 15, 42]],
      [hy - 14, [70, 46, 128]],
      [hy, [96, 66, 160]],
      [hy + 16, [52, 36, 100]],
      [hy + 160, [20, 15, 40]],
      [rc.y + rc.h, [10, 8, 18]],
    ])
    ellipseGlow(ctx, v.vx, hy, v.w * 1.1, 46, ROSE, 0.16)
    ellipseGlow(ctx, v.vx, hy, v.w * 0.7, 120, VIOLET, 0.3)
    // a faint runner of light down the open aisle
    const run = [P.pt([-1.1, 0, 2]), P.pt([1.1, 0, 2]), P.pt([1.1, 0, 420]), P.pt([-1.1, 0, 420])]
    if (run.every(Boolean)) {
      const pts = run.map((p) => [p![0], p![1]] as Pt)
      const g = ctx.createLinearGradient(0, pts[0][1], 0, pts[2][1])
      g.addColorStop(0, css(VIOLET, 0.02))
      g.addColorStop(0.8, css(VIOLET, 0.14))
      g.addColorStop(1, css(LILAC, 0.2))
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      fillPoly(ctx, pts, g)
      ctx.restore()
    }
    // the floor's grid, converging on the horizon
    for (let x = -80; x <= 80; x += 3.7) {
      const a = P.pt([x, 0, 1])
      const b = P.pt([x, 0, 420])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.5, VIOLET, 0.12)
    }
    for (let z = 3; z < 400; z += ROW) {
      const a = P.pt([-200, 0, z])
      const b = P.pt([200, 0, z])
      if (a && b) beam(ctx, [[a[0], a[1]], [b[0], b[1]]], 0.5, VIOLET, 0.16 * (1 - fogAt(fog, z)))
    }
  }

  return {
    items,
    layers: [
      { z: [64, Infinity], blur: [4, 6], q: 0.5, py: 0.05, px: 10, base, baseBlur: 5 },
      { z: [24, 64], blur: [3.2, 4.4], q: 0.75, py: 0.13, px: 26 },
      { z: [0, 24], blur: [2.5, 3.2], q: 1, py: 0.28, px: 58 },
    ],
  }
}

export const SCENES: Scene[] = [
  {
    key: 'a',
    id: 'overlook',
    name: 'The Overlook',
    blurb:
      'You look down from a high gallery over an archive that never ends: rows of book stacks run off under hanging lanterns until they melt into violet haze. Recipe cards hover over the stacks, and each depth drifts past at its own speed as you scroll.',
    build: overlook,
  },
  {
    key: 'b',
    id: 'nave',
    name: 'The Nave',
    blurb:
      'A cathedral of cookbooks: two storeys of books, glowing pillars and pointed arches march toward a violet light right behind your shelf, all mirrored in a polished floor. Lanterns hang down the middle, and the near arches slide faster than the far ones as you scroll or swipe.',
    build: nave,
  },
  {
    key: 'b3o',
    id: 'nave-organize',
    name: 'The Self-Organizing Archive',
    blurb:
      'Levitation a step darker, with crisp bright edges, and alive: every few moments a holobook lifts out of its slot, glides on a curving path to another shelf and settles in with a soft flare, while others hover in their beams. Short hops, flights across the nave and little shuffles where books trade places run a few at a time at different depths, so the archive seems to quietly tidy itself.',
    build: (v) => naveHolo(v, 'levitate', { organize: true }),
  },
  {
    key: 'b1',
    id: 'nave-lumen',
    name: 'Lumen',
    blurb:
      'The same cathedral hall, but every book is a slim volume of violet light standing on a thin rail, with bright edges, a glowing title stroke and a soft glow rising from emitters below. It is the cleanest of the four: glassy and quiet, with a few books slowly brightening and dimming as if the archive were breathing.',
    build: (v) => naveHolo(v, 'lumen'),
  },
  {
    key: 'b2',
    id: 'nave-signal',
    name: 'Signal',
    blurb:
      'The hall becomes a data archive: books drawn as wireframes full of fine data lines, emitters fanning beams up every shelf, scanlines across the projection and a little more cyan in the violet. Bands of light flicker along the shelves now and then, so it feels the most digital and alive of the four.',
    build: (v) => naveHolo(v, 'signal'),
  },
  {
    key: 'b3',
    id: 'nave-levitate',
    name: 'Levitation',
    blurb:
      'Light volumes like Lumen with faint scanlines, but here and there a book has lifted out of its slot and hangs in front of the shelf, held in a beam from the rail below. The floating books glow softly up and down, which gives the hall the most depth and a sense of the archive reaching out to you.',
    build: (v) => naveHolo(v, 'levitate'),
  },
  {
    key: 'b4',
    id: 'nave-jewel',
    name: 'Jewel Glass',
    blurb:
      'The cathedral is lined with futuristic glass shelves, thin edge-lit panes with a strip of light along the front, holding glowing recipe volumes and cards in amber, rose, teal, lime and violet. Each one casts a soft coloured bloom on the glass beneath it, and the colours fade back into the violet haze with distance, like jewels in an endless archive.',
    build: (v) => naveHolo(v, 'jewel'),
  },
  {
    key: 'c',
    id: 'drift',
    name: 'Drift',
    blurb:
      'Your shelf floats in deep space while a spiral of recipe cards winds away behind it, the nearest big and soft, the farthest just glints in a violet nebula. The cards bob very slowly on their own, and every depth glides at its own speed when you scroll or swipe.',
    build: driftScene,
  },
  {
    key: 'd',
    id: 'well',
    name: 'The Well',
    blurb:
      'You look straight down a round archive shaft: ring after ring of book-lined galleries falls away to a glowing core, with catwalks and stray cards in between. Scrolling down feels like descending as the near rings open up around you, and swiping the shelf slowly turns the shaft.',
    mode: 'turn',
    build: well,
  },
  {
    key: 'e',
    id: 'horizon',
    name: 'Horizon',
    blurb:
      'Your shelf is the front of a field of glowing glass bookcases that runs to a violet horizon, with an open aisle leading the eye straight past the volume in focus. It is the calmest of the five: wide and very deep, with rows sliding past one another as you scroll.',
    build: horizonScene,
  },
]

export const sceneByKey = (k: string | null | undefined): Scene | null => SCENES.find((s) => s.key === k || s.id === k) ?? null

