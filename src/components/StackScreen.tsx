import { animate, motion, useMotionValue, useMotionValueEvent, usePresence, useTransform, type AnimationPlaybackControlsWithThen } from 'motion/react'
import { useReduceMotion } from '../lib/motionPref'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { appHeight, appWidth, coverLayer, fade, layerShift, PARALLAX, registerLayer, spring, velocityTracker } from '../lib/motion'
import { useNav } from '../store/nav'

export type ScreenKind = 'slide' | 'up' | 'morph'

interface Props {
  kind?: ScreenKind
  onBack: () => void
  /** allow swiping right anywhere to go back */
  swipe?: boolean
  className?: string
  children: ReactNode
  z: number
  /** 1 for the first pushed screen, 2 for the next... (layer 0 is the tab root) */
  depth: number
}

/** Touches that start here belong to something else (carousels, sliders, swipeable rows). */
const NO_SWIPE = '.scroll-x, .swipe, [data-no-swipe], input[type="range"]'
/** how far (fraction of width) a slow drag must go before release commits */
const COMMIT_AT = 0.36
/** a flick right faster than this (px/s) commits from anywhere */
const FLING = 420

/*
  A pushed screen.
  - slide: comes in from the right over a dimmed, parallaxed layer below; swipe right to go back.
  - up: rises from the bottom (cook mode, editor).
  - morph: stays put while a shared element (the recipe photo) flies in; its background fades in.

  Position lives in motion values and is written as one translate3d, so the screen is always its own
  compositor layer and gestures never re-render React. The transform is a plain style string, not
  motion's x/y: shared-element measurements then include it, so a hero flies home from exactly where
  a half-swiped screen left it.
*/
export function StackScreen({ kind = 'slide', onBack, swipe = true, className = '', children, z, depth }: Props) {
  const [isPresent, safeToRemove] = usePresence()
  useBackHandler(isPresent, onBack)
  const reduce = useReduceMotion()
  const ref = useRef<HTMLDivElement>(null)
  const size = useRef<{ w: number; h: number }>(null!)
  if (!size.current) size.current = { w: appWidth(), h: appHeight() }

  const x = useMotionValue(kind === 'slide' && !reduce ? size.current.w : 0)
  const y = useMotionValue(kind === 'up' && !reduce ? size.current.h : 0)
  /** morph screens: background opacity. Reduced motion: whole-screen opacity. */
  const bg = useMotionValue(kind === 'morph' || reduce ? 0 : 1)
  const shift = layerShift(depth)
  const below = layerShift(depth - 1)
  const transform = useTransform(() => `translate3d(${x.get() + shift.get()}px, ${y.get()}px, 0)`)
  // How much of the layer below this screen covers (0..1): drives the scrim and the parallax.
  const cover = useTransform(() => {
    const { w, h } = size.current
    if (kind === 'up') return 1 - y.get() / h
    const p = 1 - x.get() / w
    return kind === 'morph' || reduce ? p * bg.get() : p
  })
  const scrim = useTransform(cover, (c) => Math.max(0, Math.min(1, c)))
  // While displaced, glass bars inside drop their blur (a moving backdrop-filter is re-blurred every frame).
  useMotionValueEvent(transform, 'change', () => ref.current?.toggleAttribute('data-moving', x.get() + shift.get() !== 0 || y.get() !== 0))

  // Only the owner of this depth moves the layer below (a screen replaced in place hands over).
  const ownsBelow = useRef(true)
  // Fully in front and still: the layer below stops being drawn (lib/motion coverLayer). Any movement shows it again.
  const coverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const covering = useRef(false)
  const uncover = () => {
    clearTimeout(coverTimer.current)
    if (covering.current) {
      covering.current = false
      coverLayer(depth - 1, false)
    }
  }
  const settle = (c: number) => {
    if (c < 0.999 || !present.current || ref.current?.hasAttribute('data-dragging')) return uncover()
    clearTimeout(coverTimer.current)
    coverTimer.current = setTimeout(() => {
      if (!present.current) return
      covering.current = true
      coverLayer(depth - 1, true)
    }, 180)
  }
  useMotionValueEvent(cover, 'change', (c) => {
    if (kind === 'slide' && !reduce && ownsBelow.current) below.set(-Math.max(0, Math.min(1, c)) * PARALLAX * size.current.w)
    settle(c)
  })
  useLayoutEffect(() => {
    registerLayer(depth, ref.current)
    return () => {
      uncover()
      registerLayer(depth, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depth])

  const run = useRef<AnimationPlaybackControlsWithThen | null>(null)
  const go = (a: AnimationPlaybackControlsWithThen) => {
    run.current?.stop()
    run.current = a
    return a
  }

  // Enter.
  useLayoutEffect(() => {
    if (reduce) {
      go(animate(bg, 1, { duration: 0.16 }))
      return
    }
    if (kind === 'slide') go(animate(x, 0, spring.screen))
    else if (kind === 'up') go(animate(y, 0, spring.screen))
    else go(animate(bg, 1, fade.in))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Exit: carry whatever velocity the screen already has (a swipe release, an interrupted entrance).
  const frozen = useRef(false)
  useEffect(() => {
    if (isPresent) return
    uncover()
    ownsBelow.current = useNav.getState().stack.length < depth
    let a: AnimationPlaybackControlsWithThen
    if (reduce) a = go(animate(bg, 0, { duration: 0.14 }))
    else if (kind === 'slide') a = run.current && frozen.current ? run.current : go(animate(x, size.current.w, { ...spring.screen, velocity: x.getVelocity() }))
    else if (kind === 'up') a = go(animate(y, size.current.h, { ...spring.screen, restDelta: 2 }))
    // morph: the shared element and the content run their own exits; the backdrop fades under them.
    else a = go(animate(bg, 0, { duration: 0.26, ease: [0.4, 0, 0.2, 1] }))
    let done = false
    void a.then(() => {
      if (done) return
      done = true
      if (ownsBelow.current) below.set(0)
      safeToRemove?.()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent])

  useEffect(
    () => () => {
      // unmounted without an exit (e.g. the whole stack was cleared): never leave the layer below displaced
      if (ownsBelow.current && kind === 'slide') below.set(0)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // Swipe right to go back: tracks the finger 1:1, decides on release by distance and velocity.
  const present = useRef(isPresent)
  present.current = isPresent
  const backRef = useRef(onBack)
  backRef.current = onBack
  useEffect(() => {
    const el = ref.current
    if (!el || !swipe || kind === 'up') return
    let g: null | { id: number; sx: number; sy: number; base: number; on: boolean; armed: boolean } = null
    let swallowClick = false
    const vt = velocityTracker()

    const down = (e: PointerEvent) => {
      if (!present.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
      if ((e.target as Element | null)?.closest?.(NO_SWIPE)) return
      g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, base: 0, on: false, armed: false }
    }
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      if (!g.on) {
        const dx = e.clientX - g.sx
        const dy = e.clientY - g.sy
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
        // Vertical (or leftward) intent: leave this touch alone for its whole life.
        if (dx <= 0 || Math.abs(dy) * 1.2 > Math.abs(dx)) {
          g = null
          return
        }
        g.on = true
        g.sx = e.clientX // track from here, so the screen doesn't jump by the touch slop
        run.current?.stop()
        g.base = x.get()
        size.current = { w: appWidth(), h: appHeight() }
        vt.reset()
        try {
          el.setPointerCapture(e.pointerId)
        } catch {
          /* pointer already gone */
        }
        el.dataset.dragging = ''
        uncover()
      }
      const w = size.current.w
      const nx = Math.max(0, Math.min(w, g.base + e.clientX - g.sx))
      x.set(nx)
      vt.add(nx, e.timeStamp || performance.now())
      // a tick as the gesture passes the point of no return (and back)
      const armed = nx > w * COMMIT_AT
      if (armed !== g.armed) {
        g.armed = armed
        if (armed) buzz('selection')
      }
    }
    const end = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      const on = g.on
      g = null
      if (!on) return
      delete el.dataset.dragging
      swallowClick = true
      setTimeout(() => (swallowClick = false), 0)
      const v = e.type === 'pointercancel' ? 0 : vt.get()
      const w = size.current.w
      const cur = x.get()
      const commit = e.type !== 'pointercancel' && present.current && (v > FLING || (cur > w * COMMIT_AT && v > -260))
      if (!commit) {
        void go(animate(x, 0, { ...spring.screen, velocity: v })).then(() => settle(cover.get()))
        return
      }
      buzz('light')
      if (kind === 'morph') {
        // The photo flies home from where the finger left it; the page dissolves in place.
        run.current?.stop()
      } else {
        frozen.current = true
        go(animate(x, w, { ...spring.screen, velocity: Math.max(v, 600) }))
      }
      backRef.current()
    }
    const click = (e: MouseEvent) => {
      if (!swallowClick) return
      e.preventDefault()
      e.stopPropagation()
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      el.removeEventListener('click', click, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swipe, kind])

  return (
    <>
      <motion.div className="stack-scrim" style={{ zIndex: z, opacity: scrim }} aria-hidden />
      <motion.div
        ref={ref}
        className={`stack-screen ${kind} ${className}`}
        style={{ transform, zIndex: z + 1, opacity: reduce ? bg : undefined }}
        inert={!isPresent}
        data-leaving={isPresent ? undefined : ''}
      >
        {kind === 'morph' && <motion.div className="stack-bg" style={{ opacity: reduce ? 1 : bg }} />}
        {children}
      </motion.div>
    </>
  )
}
