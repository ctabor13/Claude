/*
  The archive's holographic pieces: books made of light instead of paper.

  Everything here is drawn additively ('lighter') onto dark glass, so it reads as projected light: translucent
  book volumes with bright edges, titles as glowing strokes, shelves as thin light rails with emitters that fan
  light upward, empty slots where books have floated out, a sparing cyan and magenta fringe on the violet.
  Glints (tag 'glint') go to their own layer, which shimmers by opacity alone.
*/
import { canvas, css, CYAN, fogAt, glow, hsl, LILAC, mix, rand, VIOLET, beam, type Fog, type Item, type Proj, type Pt, type RGB, type V3 } from './engine'

export const MAGENTA: RGB = [255, 122, 222]
const WHITE: RGB = [255, 255, 255]

/** A hologram's colour: mostly violet and lilac light, now and then cyan or magenta. */
export function holoTone(r: () => number): RGB {
  const p = r()
  if (p < 0.08) return mix(CYAN, LILAC, 0.35)
  if (p < 0.14) return mix(MAGENTA, LILAC, 0.4)
  return hsl(252 + r() * 26, 0.85 + r() * 0.12, 0.62 + r() * 0.1)
}

/**
 * Shelves of holographic books on a transparent ground (512 px wide, tiles sideways), drawn as light: each book
 * a translucent volume, faint inside with a glow rising from the rail, bright edges and cap, a title stroke; now
 * and then the outline of a book that has floated out. `dim` (0..1) lowers the fills and the light washes but
 * keeps every edge as bright.
 */
export function holoTexture(seed: number, rows: number, opts: { rowH?: number; w?: number; dim?: number } = {}): HTMLCanvasElement {
  const r = rand(seed)
  const rowH = opts.rowH ?? 48
  const W = opts.w ?? 512
  const c = canvas(W, rows * rowH)
  const x = c.getContext('2d')!
  x.globalCompositeOperation = 'lighter'
  const dim = opts.dim ?? 1
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH
    const floor = y0 + rowH - 4
    // light projected up from the rail
    const wash = x.createLinearGradient(0, floor, 0, y0 + 2)
    wash.addColorStop(0, css(VIOLET, 0.12 * dim))
    wash.addColorStop(1, css(VIOLET, 0))
    x.fillStyle = wash
    x.fillRect(0, y0, W, rowH - 4)
    // emitters along the rail, each fanning a faint beam upward
    for (let ex = 10 + r() * 24; ex < W; ex += 58 + r() * 22) {
      const bh = rowH * (0.75 + r() * 0.2)
      const spread = 9 + r() * 9
      const g = x.createLinearGradient(0, floor, 0, floor - bh)
      g.addColorStop(0, css(LILAC, 0.16 * dim))
      g.addColorStop(1, css(LILAC, 0))
      x.fillStyle = g
      x.beginPath()
      x.moveTo(ex, floor)
      x.lineTo(ex - spread, floor - bh)
      x.lineTo(ex + spread, floor - bh)
      x.closePath()
      x.fill()
      x.fillStyle = css(WHITE, 0.9)
      x.fillRect(ex - 1, floor - 0.6, 2, 1.6)
    }
    let bx = r() * 4
    while (bx < W) {
      if (r() < 0.16) {
        // the outline of a book that has floated out
        const gw = 8 + r() * 14
        x.strokeStyle = css(LILAC, 0.28)
        x.lineWidth = 1
        x.strokeRect(bx + 0.5, floor - rowH * 0.66, gw - 3, rowH * 0.66 - 0.5)
        bx += gw
        continue
      }
      // books stand apart, each its own slab of light
      const bw = 5 + r() * 8
      const bh = (rowH - 10) * (0.58 + r() * 0.4)
      const top = floor - bh
      const col = holoTone(r)
      const hi = mix(col, WHITE, 0.55)
      const g = x.createLinearGradient(0, top, 0, floor)
      g.addColorStop(0, css(col, 0.03 * dim))
      g.addColorStop(1, css(col, 0.17 * dim))
      x.fillStyle = g
      x.fillRect(bx, top, bw, bh)
      x.fillStyle = css(hi, 0.8)
      x.fillRect(bx, top, 1.5, bh)
      x.fillRect(bx + bw - 1.5, top, 1.5, bh)
      x.fillStyle = css(mix(col, WHITE, 0.75), 1)
      x.fillRect(bx, top, bw, 2)
      x.fillStyle = css(hi, 0.85)
      x.fillRect(bx + bw / 2 - 0.75, top + bh * (0.16 + r() * 0.16), 1.5, bh * (0.26 + r() * 0.3))
      if (r() < 0.35) x.fillRect(bx + 2, top + bh * 0.84, bw - 4, 1.2)
      // a chromatic fringe, sparingly
      if (r() < 0.18) {
        x.fillStyle = css(CYAN, 0.5)
        x.fillRect(bx - 2, top + 1, 1.5, bh - 1)
        x.fillStyle = css(MAGENTA, 0.42)
        x.fillRect(bx + bw + 0.5, top + 1, 1.5, bh - 1)
      }
      bx += bw + 2 + r() * 2.5
    }
    // the shelf: a thin rail of light
    x.fillStyle = css(mix(LILAC, WHITE, 0.5), 0.95)
    x.fillRect(0, floor, W, 1.2)
    x.fillStyle = css(VIOLET, 0.42)
    x.fillRect(0, floor + 1.2, W, 2.5)
  }
  return c
}

/**
 * A glint on a wall at x (facing the nave), between heights y0..y1 and depths z0..z1: a book that glows up.
 * Tagged for the shimmer layer.
 */
export function wallGlint(P: Proj, xw: number, y0: number, y1: number, z0: number, z1: number, tone: RGB, fog: Fog): Item | null {
  const a = P.pt([xw, y1, z0])
  const b = P.pt([xw, y1, z1])
  const c = P.pt([xw, y0, z1])
  const d = P.pt([xw, y0, z0])
  if (!a || !b || !c || !d) return null
  const z = (a[2] + b[2] + c[2] + d[2]) / 4
  const fg = fogAt(fog, z)
  const pts: Pt[] = [[a[0], a[1]], [b[0], b[1]], [c[0], c[1]], [d[0], d[1]]]
  const k = P.k(z)
  return {
    z,
    tag: 'glint',
    draw(ctx) {
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
      ctx.closePath()
      ctx.fillStyle = css(tone, 0.4 * (1 - fg))
      ctx.fill()
      ctx.restore()
      beam(ctx, [pts[0], pts[3]], Math.max(0.6, k * 0.02), mix(tone, WHITE, 0.4), 0.8 * (1 - fg))
      glow(ctx, (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2, Math.max(3, k * 0.35), tone, 0.7 * (1 - fg))
    },
  }
}

/**
 * A book of light floating out from the wall: a translucent box (thickness t along the wall, height h, depth d
 * out from it) with bright edges and a title stroke, and the beam that projects it from the shelf's emitter.
 * Returns the body and, tagged as a glint, its brighter outline.
 */
export function floatingBook(
  P: Proj, c: V3, side: number, wallX: number, railY: number, size: { t: number; h: number; d: number }, rot: [number, number], tone: RGB, fog: Fog,
): Item[] {
  const [yaw, roll] = rot
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll)
  const at = (lx: number, ly: number, lz: number): V3 => {
    // roll about the wall's axis (z), then yaw about y
    const x1 = lx * cr - ly * sr
    const y1 = lx * sr + ly * cr
    return [c[0] + x1 * cy + lz * sy, c[1] + y1, c[2] - x1 * sy + lz * cy]
  }
  const { t, h, d } = size
  const corners: V3[] = []
  for (const sx of [-1, 1]) for (const syy of [-1, 1]) for (const sz of [-1, 1]) corners.push(at((sx * d) / 2, (syy * h) / 2, (sz * t) / 2))
  const pr = corners.map((p) => P.pt(p))
  if (pr.some((p) => !p)) return []
  const q = pr.map((p) => [p![0], p![1]] as Pt)
  const z = pr.reduce((s, p) => s + p![2], 0) / 8
  const fg = fogAt(fog, z)
  const k = P.k(z)
  // index = (sx>0)*4 + (sy>0)*2 + (sz>0)
  const faces = [
    [0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5],
  ]
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
  // the spine faces the nave: local x = -side * d/2
  const spineA = P.pt(at((-side * d) / 2, -h * 0.28, 0))
  const spineB = P.pt(at((-side * d) / 2, h * 0.26, 0))
  const emitter = P.pt([wallX, railY, c[2]])
  const lowNear = [P.pt(at((-side * d) / 2, -h / 2, -t / 2)), P.pt(at((-side * d) / 2, -h / 2, t / 2))]
  const out: Item[] = [
    {
      z: z - 0.05,
      draw(ctx) {
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        if (emitter && lowNear[0] && lowNear[1]) {
          const g = ctx.createLinearGradient(emitter[0], emitter[1], lowNear[0][0], lowNear[0][1])
          g.addColorStop(0, css(LILAC, 0.28 * (1 - fg)))
          g.addColorStop(1, css(tone, 0.05 * (1 - fg)))
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.moveTo(emitter[0], emitter[1])
          ctx.lineTo(lowNear[0][0], lowNear[0][1])
          ctx.lineTo(lowNear[1][0], lowNear[1][1])
          ctx.closePath()
          ctx.fill()
        }
        for (const f of faces) {
          ctx.beginPath()
          f.forEach((i, j) => (j ? ctx.lineTo(q[i][0], q[i][1]) : ctx.moveTo(q[i][0], q[i][1])))
          ctx.closePath()
          ctx.fillStyle = css(tone, 0.13 * (1 - fg))
          ctx.fill()
        }
        ctx.restore()
        for (const [i, j] of edges) beam(ctx, [q[i], q[j]], Math.max(0.6, k * 0.016), mix(tone, WHITE, 0.25), 0.7 * (1 - fg))
        if (spineA && spineB) beam(ctx, [[spineA[0], spineA[1]], [spineB[0], spineB[1]]], Math.max(0.6, k * 0.02), mix(tone, WHITE, 0.5), 0.8 * (1 - fg))
      },
    },
    {
      z,
      tag: 'glint',
      draw(ctx) {
        for (const [i, j] of edges) beam(ctx, [q[i], q[j]], Math.max(0.7, k * 0.02), mix(tone, WHITE, 0.4), 0.9 * (1 - fg))
        const cx = q.reduce((s, p) => s + p[0], 0) / 8
        const cyy = q.reduce((s, p) => s + p[1], 0) / 8
        glow(ctx, cx, cyy, Math.max(4, k * 0.8), tone, 0.5 * (1 - fg))
      },
    },
  ]
  return out
}
