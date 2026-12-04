// Shared motion vocabulary: spring presets, gesture maths, and the small registries that let screens
// talk to each other during transitions (parallax under a pushed screen, live shared-element origins).
import { motionValue, type MotionValue, type Transition } from 'motion/react'
import { useLayoutEffect } from 'react'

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
 * Shared-element origins. A card registers its layoutId while mounted, so the detail screen knows
 * on the way back whether there is a card to fly home to (it may have been unfavourited, filtered
 * out or deleted meanwhile) and can fade out gracefully instead of vanishing.
 * ---------------------------------------------------------------------------------------------- */
const origins = new Map<string, number>()
export function useOriginRegistration(layoutId: string | undefined) {
  useLayoutEffect(() => {
    if (!layoutId) return
    origins.set(layoutId, (origins.get(layoutId) ?? 0) + 1)
    return () => {
      const n = (origins.get(layoutId) ?? 1) - 1
      if (n > 0) origins.set(layoutId, n)
      else origins.delete(layoutId)
    }
  }, [layoutId])
}
export function originIsLive(layoutId: string | undefined) {
  return !!layoutId && origins.has(layoutId)
}

/** Stagger for lists: only the first screenful animates, and only once per mount of the list. */
export function staggerDelay(index: number, step = 0.03, max = 10) {
  return Math.min(index, max) * step
}

/** True when the user asked the OS for less motion (read live; cheap). */
export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}
