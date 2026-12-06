// Shared motion vocabulary: spring presets, gesture maths, and the small registries that let screens
// talk to each other during transitions (parallax under a pushed screen, live shared-element origins).
import { motionValue, type MotionValue, type Transition } from 'motion/react'

/* ------------------------------------------------------------------------------------------------
 * Springs. Pick by job, not by feel-of-the-day, so the whole app moves with one physics.
 * Near-critically damped springs settle fast without wobble; a little bounce is kept for small
 * things that "pop" (icons, badges, toggles).
 * ---------------------------------------------------------------------------------------------- */
export const spring = {
  /** pushed screens sliding in/out, swipe-back release */
  screen: { type: 'spring', stiffness: 460, damping: 44, mass: 0.9, restDelta: 0.5, restSpeed: 10 },
  /** shared-element flight (card image <-> detail hero) */
  morph: { type: 'spring', stiffness: 420, damping: 38, mass: 0.9, restDelta: 0.5, restSpeed: 10 },
  /** bottom sheets */
  sheet: { type: 'spring', stiffness: 440, damping: 40, mass: 0.9, restDelta: 0.5, restSpeed: 10 },
  /** content settling into place (bodies, captions, rows) */
  settle: { type: 'spring', stiffness: 420, damping: 36 },
  /** press feedback (whileTap) */
  press: { type: 'spring', stiffness: 800, damping: 36, mass: 0.6 },
  /** small things that pop: icons, badges, checks */
  pop: { type: 'spring', stiffness: 640, damping: 22 },
  /** sliding pills / selection indicators (layoutId) */
  pill: { type: 'spring', stiffness: 560, damping: 40 },
} as const satisfies Record<string, Transition>

/** Quick fades for chrome that should get out of the way. */
export const fade = {
  in: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
  out: { duration: 0.12, ease: [0.4, 0, 1, 1] },
} as const satisfies Record<string, Transition>

/** iOS-style rubber band: resistance grows with distance. `d` is the overshoot, `dim` the size of the view. */
export function rubber(d: number, dim: number, c = 0.55) {
  const s = Math.sign(d)
  const a = Math.abs(d)
  return s * (1 - 1 / ((a * c) / dim + 1)) * dim
}

/** Width of the app column (the app is a phone-width column, centred on wide screens). */
export function appWidth() {
  return document.querySelector<HTMLElement>('.app')?.clientWidth || Math.min(window.innerWidth, 560)
}

export function appHeight() {
  return document.querySelector<HTMLElement>('.app')?.clientHeight || window.innerHeight
}

/** Velocity tracker for hand-rolled gestures (px/s over the last ~80ms of samples). */
export function velocityTracker() {
  let pts: { t: number; v: number }[] = []
  return {
    reset() {
      pts = []
    },
    add(v: number, t = performance.now()) {
      pts.push({ t, v })
      while (pts.length > 2 && t - pts[0].t > 100) pts.shift()
    },
    get(): number {
      if (pts.length < 2) return 0
      const a = pts[0]
      const b = pts[pts.length - 1]
      // A finger that stopped before lifting has no fling.
      if (performance.now() - b.t > 60) return 0
      const dt = (b.t - a.t) / 1000
      return dt > 0 ? (b.v - a.v) / dt : 0
    },
  }
}

/* ------------------------------------------------------------------------------------------------
 * Layer shifts: the screen under a pushed screen slides a little the other way (parallax).
 * Layer 0 is the tab root; layer n is the nth pushed screen. The screen above writes the offset,
 * the layer below applies it. Motion values, so nothing re-renders while a finger drags.
 * ---------------------------------------------------------------------------------------------- */
const shifts = new Map<number, MotionValue<number>>()
export function layerShift(depth: number): MotionValue<number> {
  let v = shifts.get(depth)
  if (!v) {
    v = motionValue(0)
    shifts.set(depth, v)
  }
  return v
}
/** how far (as a fraction of the width) the layer below travels while a screen slides over it */
export const PARALLAX = 0.28

/* ------------------------------------------------------------------------------------------------
 * Covered layers aren't drawn. Once a screen has fully slid (or faded) over the layer below, that layer gets
 * data-covered (visibility: hidden): a phone's graphics memory then holds the screen in front only, instead of
 * every screen and tab under it (on phones short of it, parts of the screen were left undrawn). The layer comes
 * back the moment the screen in front starts to move away (a swipe back, its exit).
 * ---------------------------------------------------------------------------------------------- */
const layers = new Map<number, HTMLElement>()
export function registerLayer(depth: number, el: HTMLElement | null): void {
  if (el) layers.set(depth, el)
  else layers.delete(depth)
}
export function coverLayer(depth: number, covered: boolean): void {
  const el = layers.get(depth)
  if (el) el.toggleAttribute('data-covered', covered)
}

/* ------------------------------------------------------------------------------------------------
 * Shared-element origins. Every card that can morph into the detail screen carries
 * data-origin={layoutId} on its image. On the way back the detail screen looks it up: if the card is
 * gone (unfavourited, deleted, filtered away) the photo fades out in place instead of vanishing, and
 * the page body rides along with the photo using the card's position.
 * ---------------------------------------------------------------------------------------------- */
export function originEl(layoutId: string | undefined): HTMLElement | null {
  if (!layoutId) return null
  return document.querySelector<HTMLElement>(`[data-origin="${CSS.escape(layoutId)}"]`)
}

/** Runs `cb` when the main thread is idle (or after `timeout` ms at the latest). Returns a cancel function. */
export function onIdle(cb: () => void, timeout = 1000): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const h = window.requestIdleCallback(() => cb(), { timeout })
    return () => window.cancelIdleCallback(h)
  }
  const t = window.setTimeout(cb, Math.min(timeout, 200))
  return () => window.clearTimeout(t)
}
