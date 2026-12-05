/*
  The archive's depth, the self-organizing archive (B3o): now and then a holobook lifts out of its slot (a
  glow marks the gap), glides on a curved path to another shelf, turning and tilting into its travel, and
  settles into its new slot with a brief flare. Short hops along a shelf, flights across the nave, little
  shuffles where two or three books trade places, and books rising to hover in front of the shelf or leaving
  their hover. A few at a time, at different depths: calm, never busy.

  Cheap by construction:
  - each moving book is a small sprite painted once (a few per depth class and colour) with its depth blur
    baked in; no live CSS blur;
  - a flight is one Web Animation of transform and opacity, its keyframes sampled once from a 3D path through
    the scene's camera (perspective scale, tilt, turn, bob all precomputed), so it runs on the compositor;
  - the sprites live inside the depth layers, so they take the page and shelf parallax for free;
  - a light scheduler (a timer a couple of times a second) starts the next flight; it pauses everything while
    the tab is hidden or covered, and does nothing at all when motion is reduced.
  The baked shelves keep their books: a moving sprite covers the slot as it leaves, a glow sprite marks the gap,
  and the sprite fades into the baked book where it lands.
*/
import { blit, canvas, css, mix, rand, type RGB, type V3 } from './engine'

export interface OrgSlot {
  /** the book's centre */
  at: V3
  /** the wall it is on (-1 left, 1 right) */
  side: number
}

export interface OrgClass {
  /** world z range of slots in this class */
  z: [number, number]
  /** blur in CSS px, baked into the sprite */
  blur: number
  /** camera depth the sprite is drawn for (scale 1) */
  ref: number
  /** share of the flights */
  weight: number
}

export interface OrgSpec {
  /** focal length (px per world unit at depth 1) */
  f: number
  project(p: V3): [number, number, number] | null
  /** fog 0..1 at a camera depth */
  fog(z: number): number
  /** a slot in world z0..z1, on the given side (or either); with `near`, one on the same shelf close to it;
   *  `low`: on a lower shelf. Always one that is on screen. */
  slot(r: () => number, z0: number, z1: number, side?: number, near?: OrgSlot, low?: boolean): OrgSlot
  /** spots in front of the shelf where books hover, held in a beam */
  hovers: OrgSlot[]
  /** where the walls are (x = +-half) */
  half: number
  /** a holobook's cover, in world units */
  book: { w: number; h: number }
  tones: RGB[]
  classes: OrgClass[]
  /** books in motion: [at least, at most] */
  busy: [number, number]
  /** how far toward the camera a flight across the nave swings (world units) */
  swing: number
  /** the height of a low swoop across the near nave, and the share of flights that swoop */
  low: number
  swoops: number
}

/** A depth layer the sprites can live in: its actors element, its offset from the view, its depth slab. */
export interface OrgLayer {
  el: HTMLElement
  ox: number
  oy: number
  z: [number, number]
}

export interface Organizer {
  setStill(still: boolean): void
  stop(): void
  /** books in motion right now (for checks) */
  moving(): number
}

interface Sprite {
  url: string
  w: number
  h: number
  /** the book's height in CSS px at scale 1 */
  hpx: number
}

const WHITE: RGB = [255, 255, 255]
const S = 2 // sprite pixels per CSS px

function bookSprite(hpx: number, aspect: number, tone: RGB, blur: number, fringe: boolean): Sprite {
  const bw = hpx * aspect
  const pad = Math.ceil(blur * 3 + hpx * 0.62)
  const W = Math.ceil(bw + pad * 2)
  const H = Math.ceil(hpx + pad * 2)
  const c = canvas(W * S, H * S)
  const x = c.getContext('2d')!
  x.scale(S, S)
  x.globalCompositeOperation = 'lighter'
  const cx = W / 2
  const cy = H / 2
  // a halo of its own light: a book in flight glows more than the ones at rest, so it reads against them
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, hpx * 1.05)
  g.addColorStop(0, css(tone, 0.5))
  g.addColorStop(0.45, css(tone, 0.2))
  g.addColorStop(1, css(tone, 0))
  x.fillStyle = g
  x.fillRect(0, 0, W, H)
  const l = cx - bw / 2
  const t = cy - hpx / 2
  // dark-ish inside, bright crisp edges: a hologram, not a lamp
  const body = x.createLinearGradient(0, t, 0, t + hpx)
  body.addColorStop(0, css(tone, 0.07))
  body.addColorStop(1, css(tone, 0.2))
  x.fillStyle = body
  x.fillRect(l, t, bw, hpx)
  const lw = Math.max(0.8, hpx * 0.045)
  x.strokeStyle = css(mix(tone, WHITE, 0.72), 1)
  x.lineWidth = lw
  x.strokeRect(l + lw / 2, t + lw / 2, bw - lw, hpx - lw)
  // the spine, brighter, and a cover with a window and a title
  x.fillStyle = css(mix(tone, WHITE, 0.7), 0.95)
  x.fillRect(l, t, lw * 1.8, hpx)
  x.fillStyle = css(tone, 0.22)
  x.fillRect(l + bw * 0.22, t + hpx * 0.12, bw * 0.66, hpx * 0.36)
  x.fillStyle = css(mix(tone, WHITE, 0.6), 0.8)
  x.fillRect(l + bw * 0.22, t + hpx * 0.6, bw * 0.6, Math.max(0.7, hpx * 0.035))
  x.fillRect(l + bw * 0.22, t + hpx * 0.7, bw * 0.38, Math.max(0.6, hpx * 0.03))
  if (fringe) {
    x.fillStyle = css([127, 214, 255], 0.4)
    x.fillRect(l - lw * 1.6, t + lw, lw, hpx - lw * 2)
    x.fillStyle = css([255, 122, 222], 0.34)
    x.fillRect(l + bw + lw * 0.6, t + lw, lw, hpx - lw * 2)
  }
  const out = canvas(W * S, H * S)
  blit(out.getContext('2d')!, c, blur * S)
  return { url: out.toDataURL(), w: W, h: H, hpx }
}

function glowSprite(hpx: number, tone: RGB, blur: number): Sprite {
  const R = hpx * 0.9 + blur * 2
  const W = Math.ceil(R * 2)
  const c = canvas(W * S, W * S)
  const x = c.getContext('2d')!
  x.scale(S, S)
  x.globalCompositeOperation = 'lighter'
  const g = x.createRadialGradient(W / 2, W / 2, 0, W / 2, W / 2, R)
  g.addColorStop(0, css(mix(tone, WHITE, 0.6), 0.9))
  g.addColorStop(0.25, css(tone, 0.5))
  g.addColorStop(1, css(tone, 0))
  x.fillStyle = g
  x.fillRect(0, 0, W, W)
  // a thin vertical slit of light: the gap the book left
  x.fillStyle = css(WHITE, 0.6)
  x.fillRect(W / 2 - 0.6, W / 2 - hpx * 0.42, 1.2, hpx * 0.84)
  return { url: c.toDataURL(), w: W, h: W, hpx }
}

const easeInOut = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t)
const easeOut = (t: number) => 1 - (1 - t) * (1 - t)
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
function bez(a: V3, b: V3, c: V3, d: V3, t: number): V3 {
  const u = 1 - t
  const k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t
  return [a[0] * k0 + b[0] * k1 + c[0] * k2 + d[0] * k3, a[1] * k0 + b[1] * k1 + c[1] * k2 + d[1] * k3, a[2] * k0 + b[2] * k1 + c[2] * k2 + d[2] * k3]
}

interface Path {
  a: V3
  aOut: V3
  c1: V3
  c2: V3
  bOut: V3
  b: V3
  /** share of the time spent lifting out and settling in (0 when it starts or ends hovering) */
  lift: number
  settle: number
}

function along(p: Path, u: number): V3 {
  if (p.lift && u < p.lift) return lerp3(p.a, p.aOut, easeOut(u / p.lift))
  if (p.settle && u > 1 - p.settle) {
    const s = (u - (1 - p.settle)) / p.settle
    return lerp3(p.bOut, p.b, s * s)
  }
  const s = (u - p.lift) / (1 - p.lift - p.settle)
  return bez(p.aOut, p.c1, p.c2, p.bOut, s)
}

export function startOrganizer(spec: OrgSpec, layers: OrgLayer[], host: HTMLElement, opts: { still: boolean; seed?: number }): Organizer {
  const r = rand(opts.seed ?? ((Date.now() & 0xffff) + 7))
  let still = opts.still
  let stopped = false
  const aspect = spec.book.w / spec.book.h
  // sprites: per depth class, per tone (and a glow and a flare per class), each painted the first time it is used
  const lazy = <T,>(make: () => T) => {
    let v: T | undefined
    return () => (v ??= make())
  }
  const kit = spec.classes.map((c) => {
    const hpx = (spec.f * spec.book.h) / c.ref
    return {
      books: spec.tones.map((t, i) => lazy(() => bookSprite(hpx, aspect, t, c.blur, i % 3 === 1))),
      glow: lazy(() => glowSprite(hpx, [196, 178, 255], c.blur)),
      flare: lazy(() => glowSprite(hpx * 1.3, [236, 228, 255], c.blur)),
    }
  })
  const sprites = kit.map((k) => ({
    get glow() {
      return k.glow()
    },
    get flare() {
      return k.flare()
    },
    books: k.books.map((b) => ({
      get url() {
        return b().url
      },
      get w() {
        return b().w
      },
      get h() {
        return b().h
      },
      get hpx() {
        return b().hpx
      },
    })),
  }))

  const live = new Set<Animation>()
  const flying = new Set<HTMLElement>()
  let moving = 0
  /** hover spots: who is there (an element and its bob), or null */
  const hovering: ({ el: HTMLElement; bob: Animation; cls: number; layer: OrgLayer; tone: number } | null)[] = spec.hovers.map(() => null)

  const layerFor = (depth: number) => layers.find((l) => depth >= l.z[0] && depth < l.z[1]) ?? layers[0]

  const place = (sp: Sprite, layer: OrgLayer): HTMLElement => {
    const el = document.createElement('div')
    el.className = 'arc-deep-actor'
    el.style.cssText = `left:${-sp.w / 2}px;top:${-sp.h / 2}px;width:${sp.w}px;height:${sp.h}px;transform-origin:${sp.w / 2}px ${sp.h / 2}px;background-image:url(${sp.url})`
    layer.el.appendChild(el)
    return el
  }
  const track = (a: Animation, then?: () => void) => {
    live.add(a)
    a.onfinish = () => {
      live.delete(a)
      if (!stopped) then?.()
    }
    a.oncancel = () => live.delete(a)
    if (!active()) a.pause()
    return a
  }
  const screenAt = (p: V3, layer: OrgLayer) => {
    const q = spec.project(p)
    return q ? { x: q[0] + layer.ox, y: q[1] + layer.oy, d: q[2] } : null
  }
  const fogOpacity = (d: number) => 1 - spec.fog(d) * 0.85

  /** a glow at a slot: the gap a book left (hold) or a flare where one lands */
  const pulse = (at: V3, cls: number, layer: OrgLayer, kind: 'gap' | 'flare', hold: number) => {
    const sp = kind === 'gap' ? sprites[cls].glow : sprites[cls].flare
    const q = screenAt(at, layer)
    if (!q) return
    const s = spec.classes[cls].ref / q.d
    const el = place(sp, layer)
    const T = (sc: number) => `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px) scale(${(s * sc).toFixed(3)})`
    const o = fogOpacity(q.d)
    const frames: Keyframe[] =
      kind === 'gap'
        ? [
          { offset: 0, opacity: 0, transform: T(0.6) },
          { offset: 0.1, opacity: 0.9 * o, transform: T(1.1) },
          { offset: 0.3, opacity: 0.35 * o, transform: T(0.95) },
          { offset: 0.85, opacity: 0.3 * o, transform: T(0.95) },
          { offset: 1, opacity: 0, transform: T(0.8) },
        ]
        : [
          { offset: 0, opacity: 0, transform: T(0.5) },
          { offset: 0.2, opacity: o, transform: T(1.25) },
          { offset: 1, opacity: 0, transform: T(1.05) },
        ]
    track(el.animate(frames, { duration: kind === 'gap' ? hold : 700, easing: 'ease-out', fill: 'both' }), () => el.remove())
  }

  /**
   * One book's flight along a path. from/to: 'slot' (lifts out, settles in), 'hover' (starts or ends in a
   * hover spot). Returns false if the path leaves the view.
   */
  const fly = (p: Path, cls: number, tone: number, dur: number, from: 'slot' | 'hover', to: 'slot' | { hover: number }, el0?: HTMLElement, layer0?: OrgLayer): boolean => {
    const N = 28
    const pts: { x: number; y: number; d: number }[] = []
    const mid = spec.project(along(p, 0.5))
    if (!mid) return false
    const layer = layer0 ?? layerFor(mid[2])
    for (let i = 0; i < N; i++) {
      const u = easeInOut(i / (N - 1))
      const w = along(p, u)
      // a slight floating bob while it cruises
      const cruise = Math.sin(Math.PI * Math.min(1, Math.max(0, (u - p.lift) / (1 - p.lift - p.settle || 1))))
      w[1] += Math.sin(u * Math.PI * 4) * 0.045 * cruise
      const q = screenAt(w, layer)
      if (!q) return false
      pts.push(q)
    }
    const ref = spec.classes[cls].ref
    const span = pts[N - 1].x - pts[0].x
    const turn = Math.sign(span || 1) * Math.min(26, 8 + Math.abs(span) * 0.05)
    const frames: Keyframe[] = pts.map((q, i) => {
      const t = i / (N - 1)
      const prev = pts[Math.max(0, i - 1)]
      const next = pts[Math.min(N - 1, i + 1)]
      const s = ref / q.d
      // tilt into the direction of travel, turn a little mid-flight
      const tilt = Math.max(-15, Math.min(15, ((next.x - prev.x) / Math.max(4, s * sprites[cls].books[tone].hpx)) * 9))
      const yaw = Math.sin(Math.PI * t) * turn
      let o = fogOpacity(q.d)
      if (from === 'slot') o *= Math.min(1, t / 0.08)
      return {
        offset: t,
        opacity: o,
        transform: `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px) perspective(500px) rotateY(${yaw.toFixed(2)}deg) rotate(${tilt.toFixed(2)}deg) scale(${s.toFixed(3)})`,
      }
    })
    // a soft settle: a hair past the slot and back
    if (to === 'slot') {
      const last = frames[N - 1]
      frames.splice(N - 1, 0, { ...last, offset: 0.965, transform: String(last.transform).replace(/scale\(([\d.]+)\)/, (_, v) => `scale(${(Number(v) * 1.04).toFixed(3)})`) })
    }
    const el = el0 ?? place(sprites[cls].books[tone], layer)
    moving++
    flying.add(el)
    if (from === 'slot') pulse(p.a, cls, layer, 'gap', dur + 900)
    track(el.animate(frames, { duration: dur, easing: 'linear', fill: 'both' }), () => {
      moving--
      flying.delete(el)
      if (to === 'slot') {
        pulse(p.b, cls, layer, 'flare', 0)
        // melt into the baked book that is already there
        track(el.animate([{ opacity: frames[frames.length - 1].opacity }, { opacity: 0 }], { duration: 650, easing: 'ease-in', fill: 'both' }), () => el.remove())
      } else {
        hoverAt(to.hover, el, cls, layer, tone)
      }
    })
    return true
  }

  const hoverFrames = (spot: OrgSlot, cls: number, layer: OrgLayer): Keyframe[] | null => {
    const a = screenAt(spot.at, layer)
    const b = screenAt([spot.at[0], spot.at[1] + 0.09, spot.at[2]], layer)
    if (!a || !b) return null
    const s = spec.classes[cls].ref / a.d
    const T = (q: { x: number; y: number }, rot: number) => `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px) perspective(500px) rotateY(0deg) rotate(${rot}deg) scale(${s.toFixed(3)})`
    const o = fogOpacity(a.d)
    return [
      { opacity: o, transform: T(a, -1.5) },
      { opacity: o, transform: T(b, 1.5) },
    ]
  }
  const hoverAt = (i: number, el: HTMLElement, cls: number, layer: OrgLayer, tone: number) => {
    const fr = hoverFrames(spec.hovers[i], cls, layer)
    if (!fr) {
      el.remove()
      return
    }
    const bob = el.animate(fr, { duration: 2600 + r() * 1400, easing: 'ease-in-out', direction: 'alternate', iterations: Infinity, fill: 'both' })
    live.add(bob)
    if (!active() || still) bob.pause()
    hovering[i] = { el, bob, cls, layer, tone }
  }

  const clsOfZ = (z: number) => Math.max(0, spec.classes.findIndex((c) => z >= c.z[0] && z < c.z[1]))
  const pickClass = () => {
    let x = r() * spec.classes.reduce((s, c) => s + c.weight, 0)
    for (let i = 0; i < spec.classes.length; i++) if ((x -= spec.classes[i].weight) <= 0) return i
    return 0
  }
  const out = (s: OrgSlot, by: number, up = 0.08): V3 => [s.at[0] - s.side * by, s.at[1] + up, s.at[2]]
  const tone = () => (r() * spec.tones.length) | 0
  const durFor = (cls: number, base: number) => (base + r() * 1200) * (1 + cls * 0.18)

  const hop = () => {
    const ci = pickClass()
    const c = spec.classes[ci]
    const a = spec.slot(r, c.z[0], c.z[1])
    const b = spec.slot(r, c.z[0], c.z[1], a.side, r() < 0.5 ? a : undefined)
    const up = 0.5 + r() * 0.7
    const aOut = out(a, 0.55)
    const bOut = out(b, 0.55)
    const path: Path = { a: a.at, aOut, c1: [aOut[0] - a.side * 0.5, aOut[1] + up, aOut[2]], c2: [bOut[0] - b.side * 0.5, bOut[1] + up, bOut[2]], bOut, b: b.at, lift: 0.16, settle: 0.14 }
    return fly(path, ci, tone(), durFor(ci, 2600), 'slot', 'slot') ? 1 : 0
  }
  const cross = () => {
    const ci = pickClass()
    const c = spec.classes[ci]
    const a = spec.slot(r, c.z[0], c.z[1])
    const b = spec.slot(r, c.z[0], c.z[1], -a.side)
    const aOut = out(a, 0.6)
    const bOut = out(b, 0.6)
    // across the nave in a high arc, swinging a little toward us
    const lift = 0.9 + r() * 1.4
    const path: Path = {
      a: a.at, aOut, bOut, b: b.at, lift: 0.14, settle: 0.13,
      c1: [a.side * spec.half * 0.25, Math.max(aOut[1], bOut[1]) + lift, aOut[2] - spec.swing],
      c2: [b.side * spec.half * 0.25, Math.max(aOut[1], bOut[1]) + lift, bOut[2] - spec.swing],
    }
    return fly(path, ci, tone(), durFor(ci, 3400), 'slot', 'slot') ? 1 : 0
  }
  /** a book dips low across the near nave, in front of us, to a shelf on the other wall */
  const swoop = () => {
    const c = spec.classes[0]
    const a = spec.slot(r, c.z[0], c.z[1], undefined, undefined, true)
    const b = spec.slot(r, c.z[0], c.z[1], -a.side, undefined, true)
    const aOut = out(a, 0.6)
    const bOut = out(b, 0.6)
    const zc = Math.max(c.z[0] - spec.swing * 2, Math.min(aOut[2], bOut[2]) - spec.swing * 1.6)
    const path: Path = {
      a: a.at, aOut, bOut, b: b.at, lift: 0.14, settle: 0.13,
      c1: [a.side * spec.half * 0.3, spec.low, zc],
      c2: [b.side * spec.half * 0.3, spec.low + 0.35, zc],
    }
    return fly(path, 0, tone(), durFor(0, 3600), 'slot', 'slot') ? 1 : 0
  }
  /** two or three books on one shelf trade places, passing in front of one another */
  const shuffle = () => {
    const ci = Math.min(1, pickClass())
    const c = spec.classes[ci]
    const a = spec.slot(r, c.z[0], c.z[1])
    const n = r() < 0.6 ? 2 : 3
    const slots = [a]
    for (let i = 1; i < n; i++) slots.push(spec.slot(r, c.z[0], c.z[1], a.side, slots[i - 1]))
    const dur = durFor(ci, 2700)
    let ok = 0
    slots.forEach((s, i) => {
      const t = slots[(i + 1) % n]
      const reach = 0.45 + i * 0.45
      const up = [0.55, 0.1, 0.32][i]
      const aOut = out(s, reach)
      const bOut = out(t, reach)
      const path: Path = { a: s.at, aOut, c1: [aOut[0], aOut[1] + up, aOut[2]], c2: [bOut[0], bOut[1] + up, bOut[2]], bOut, b: t.at, lift: 0.18, settle: 0.16 }
      ok += fly(path, ci, tone(), dur + i * 90, 'slot', 'slot') ? 1 : 0
    })
    return ok
  }
  /** a book rises from its slot to hover in a free spot */
  const rise = () => {
    const free = hovering.map((h, i) => (h ? -1 : i)).filter((i) => i >= 0)
    if (!free.length) return 0
    const i = free[(r() * free.length) | 0]
    const spot = spec.hovers[i]
    const ci = clsOfZ(spot.at[2])
    const a = spec.slot(r, spot.at[2] - 3, spot.at[2] + 3, spot.side)
    const aOut = out(a, 0.5)
    const path: Path = { a: a.at, aOut, c1: [aOut[0] - a.side * 0.4, aOut[1] + 0.6, aOut[2]], c2: [spot.at[0], spot.at[1] + 0.5, spot.at[2]], bOut: spot.at, b: spot.at, lift: 0.18, settle: 0 }
    hovering[i] = null
    return fly(path, ci, tone(), durFor(ci, 3000), 'slot', { hover: i }) ? 1 : 0
  }
  /** a hovering book flies off to a slot */
  const leave = () => {
    const taken = hovering.map((h, i) => (h ? i : -1)).filter((i) => i >= 0)
    if (!taken.length) return 0
    const i = taken[(r() * taken.length) | 0]
    const h = hovering[i]!
    const spot = spec.hovers[i]
    const c = spec.classes[h.cls]
    const b = spec.slot(r, c.z[0], c.z[1], r() < 0.6 ? spot.side : -spot.side)
    const bOut = out(b, 0.55)
    const path: Path = { a: spot.at, aOut: spot.at, c1: [spot.at[0] - spot.side * 0.6, spot.at[1] + 0.8, spot.at[2]], c2: [bOut[0] - b.side * 0.5, bOut[1] + 0.7, bOut[2]], bOut, b: b.at, lift: 0, settle: 0.14 }
    h.bob.cancel()
    live.delete(h.bob)
    hovering[i] = null
    if (!fly(path, h.cls, h.tone, durFor(h.cls, 3200), 'hover', 'slot', h.el, h.layer)) h.el.remove()
    return 1
  }

  // books hovering from the start
  const seedHovers = () => {
    spec.hovers.forEach((spot, i) => {
      if (hovering[i] || r() < 0.25) return
      const ci = clsOfZ(spot.at[2])
      const q = spec.project(spot.at)
      if (!q) return
      const layer = layerFor(q[2])
      const t = tone()
      const el = place(sprites[ci].books[t], layer)
      hoverAt(i, el, ci, layer, t)
    })
  }

  function active() {
    return (
      !still && !stopped && document.visibilityState === 'visible' &&
      !host.closest('.tab-pane')?.hasAttribute('inert') && !host.closest('.root-layer')?.hasAttribute('data-shifted')
    )
  }
  let paused = false
  const syncPause = () => {
    const on = active()
    if (on && paused) live.forEach((a) => a.play())
    if (!on && !paused) live.forEach((a) => a.pause())
    paused = !on
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    syncPause()
    if (stopped || still) return
    if (paused) {
      timer = setTimeout(tick, 1200)
      return
    }
    const [lo, hi] = spec.busy
    if (moving < lo || (moving < hi && r() < 0.42)) {
      const room = hi - moving
      const k = r()
      if (k < spec.swoops) swoop()
      else if (k < spec.swoops + (1 - spec.swoops) * 0.34) hop()
      else if (k < spec.swoops + (1 - spec.swoops) * 0.58) cross()
      else if (k < spec.swoops + (1 - spec.swoops) * 0.74 && room >= 2) shuffle()
      else if (k < 0.88) {
        if (!rise()) hop()
      } else if (!leave()) cross()
    }
    timer = setTimeout(tick, 380 + r() * 520)
  }
  const onVis = () => syncPause()
  document.addEventListener('visibilitychange', onVis)

  const begin = () => {
    seedHovers()
    if (still) {
      // reduced motion: the hovering books stay, quite still
      hovering.forEach((h) => h?.bob.pause())
      return
    }
    // a lively start: a few flights already under way
    for (let i = 0; i < spec.busy[0]; i++) if (r() < 0.6) hop()
    tick()
  }
  begin()

  return {
    setStill(s) {
      if (s === still) return
      still = s
      clearTimeout(timer)
      if (s) {
        // land everything at once: flights vanish (their books are already on the shelves), hovers stop bobbing
        live.forEach((a) => {
          if (!hovering.some((h) => h?.bob === a)) a.cancel()
        })
        flying.forEach((el) => el.remove())
        flying.clear()
        moving = 0
        hovering.forEach((h) => h?.bob.pause())
        host.querySelectorAll('.arc-deep-actor').forEach((el) => {
          if (!hovering.some((h) => h?.el === el)) el.remove()
        })
      } else {
        paused = false
        hovering.forEach((h) => h?.bob.play())
        tick()
      }
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
      live.forEach((a) => a.cancel())
      live.clear()
      host.querySelectorAll('.arc-deep-actor').forEach((el) => el.remove())
    },
    moving: () => moving,
  }
}
