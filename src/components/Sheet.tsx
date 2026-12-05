import { AnimatePresence, animate, motion, useMotionValue, usePresence, useTransform, type AnimationPlaybackControlsWithThen } from 'motion/react'
import { useReduceMotion } from '../lib/motionPref'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { appHeight, rubber, spring, velocityTracker } from '../lib/motion'
import './Sheet.css'

interface Props {
  open: boolean
  onClose: () => void
  title?: ReactNode
  /** Right side of the header, e.g. a Save button. */
  action?: ReactNode
  children: ReactNode
  /** "auto" hugs content (max 92%), "full" is nearly full height. */
  size?: 'auto' | 'full'
  className?: string
}

export function overlayRoot(): HTMLElement {
  return document.getElementById('overlays') ?? document.body
}

/** Bottom sheet: springs up, follows a finger down (from the handle, or from the content when it is scrolled to the top). */
export function Sheet({ open, onClose, ...rest }: Props) {
  useBackHandler(open, onClose)

  useEffect(() => {
    if (open) buzz('light')
  }, [open])

  return createPortal(<AnimatePresence>{open && <Panel key="sheet" onClose={onClose} {...rest} />}</AnimatePresence>, overlayRoot())
}

/** Wide screens (a kitchen display, a laptop): sheets are centered floating cards that fade and scale in. */
function wideScreen(): boolean {
  try {
    return window.matchMedia('(min-width: 900px)').matches
  } catch {
    return false
  }
}
/** how far a card rises as it fades in, on wide screens */
const CARD_RISE = 36

/** Touches that start on these never drag the sheet. */
const NO_DRAG = 'input, textarea, select, [contenteditable], .scroll-x, .swipe, [data-no-drag], input[type="range"]'
/** a flick down faster than this (px/s) dismisses from anywhere */
const FLING = 650

function Panel({ onClose, title, action, children, size = 'auto', className }: Omit<Props, 'open'>) {
  const [isPresent, safeToRemove] = usePresence()
  const reduce = useReduceMotion()
  const [wide] = useState(wideScreen)
  const ref = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  /** the sheet's own height: how far it travels, and what the scrim's opacity is measured against */
  const height = useRef(0)
  const y = useMotionValue(reduce ? 0 : wide ? CARD_RISE : appHeight())
  /** reduced motion: the sheet fades instead of sliding; wide: the card fades (and scales) as it rises */
  const fade = useMotionValue(reduce || wide ? 0 : 1)
  const transform = useTransform(() =>
    wide && !reduce ? `translate3d(0, ${y.get()}px, 0) scale(${(0.955 + 0.045 * fade.get()).toFixed(4)})` : `translate3d(0, ${y.get()}px, 0)`,
  )
  const scrim = useTransform(() => {
    const h = height.current || appHeight()
    return Math.max(0, Math.min(1, 1 - y.get() / h)) * fade.get()
  })
  // Blur (backdrop-filter) only while the sheet is still: a moving one would be re-blurred every frame.
  const setMoving = (on: boolean) => ref.current?.toggleAttribute('data-moving', on)

  const run = useRef<AnimationPlaybackControlsWithThen | null>(null)
  const go = (a: AnimationPlaybackControlsWithThen) => {
    run.current?.stop()
    run.current = a
    return a
  }
  const settle = (a: AnimationPlaybackControlsWithThen) => {
    void a.then(() => {
      if (run.current === a) setMoving(false)
    })
    return a
  }

  // Enter: measured, then sprung up from exactly its own height (a short sheet doesn't travel the whole screen).
  useLayoutEffect(() => {
    const el = ref.current!
    height.current = el.offsetHeight
    setMoving(true)
    if (reduce) {
      settle(go(animate(fade, 1, { duration: 0.16 })))
      return
    }
    if (wide) {
      animate(fade, 1, { duration: 0.22, ease: [0.22, 1, 0.36, 1] })
      y.jump(CARD_RISE)
      settle(go(animate(y, 0, spring.sheet)))
      const ro = new ResizeObserver(() => (height.current = el.offsetHeight))
      ro.observe(el)
      return () => ro.disconnect()
    }
    y.jump(height.current)
    settle(go(animate(y, 0, spring.sheet)))
    const ro = new ResizeObserver(() => (height.current = el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Exit: from wherever the sheet is, carrying its velocity (a flick, or a half-finished entrance).
  const flung = useRef(false)
  useEffect(() => {
    if (isPresent) return
    setMoving(true)
    let a: AnimationPlaybackControlsWithThen
    if (reduce) a = go(animate(fade, 0, { duration: 0.12 }))
    else if (wide) {
      // the card sinks a little and fades, or, flung, carries on down as it fades
      if (flung.current && run.current) a = animate(fade, 0, { duration: 0.2 })
      else {
        a = go(animate(fade, 0, { duration: 0.16, ease: [0.4, 0, 1, 1] }))
        animate(y, CARD_RISE, { duration: 0.18, ease: [0.4, 0, 1, 1] })
      }
    } else if (flung.current && run.current) a = run.current
    else a = go(animate(y, height.current + 8, { ...spring.sheet, velocity: y.getVelocity(), restDelta: 2 }))
    void a.then(() => safeToRemove?.())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent])

  // Drag down to dismiss. Hand-rolled on pointer events so the finger moves a motion value directly.
  const present = useRef(isPresent)
  present.current = isPresent
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const el = ref.current
    const body = bodyRef.current
    // (Reduced motion keeps the gesture: the sheet only moves while a finger moves it.)
    if (!el || !body) return
    // At the top of its content, the body leaves downward pulls to the sheet (pan-down = only scrolling
    // further down is native). Touch-action is read when a touch starts, so keep it current as it scrolls.
    let top: boolean | null = null
    const syncTouch = () => {
      const t = body.scrollTop <= 0
      if (t === top) return
      top = t
      body.style.touchAction = t ? 'pan-x pan-down' : ''
    }
    syncTouch()
    body.addEventListener('scroll', syncTouch, { passive: true })

    let g: null | { id: number; sx: number; sy: number; base: number; on: boolean; head: boolean } = null
    let swallowClick = false
    const vt = velocityTracker()
    const down = (e: PointerEvent) => {
      if (!present.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
      const t = e.target as Element
      if (t.closest?.(NO_DRAG)) return
      const head = !body.contains(t)
      if (!head && body.scrollTop > 0) return
      g = { id: e.pointerId, sx: e.clientX, sy: e.clientY, base: 0, on: false, head }
    }
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      if (!g.on) {
        const dx = e.clientX - g.sx
        const dy = e.clientY - g.sy
        // a little more slop on buttons, so a tap that wobbles still taps
        const slop = (e.target as Element).closest?.('button, a, [role="button"]') ? 10 : g.head ? 5 : 8
        if (Math.abs(dx) < slop && Math.abs(dy) < slop) return
        // Sideways, or (in the content) upwards: not ours.
        if (Math.abs(dx) > Math.abs(dy) || (!g.head && dy < 0)) {
          g = null
          return
        }
        g.on = true
        g.sy = e.clientY
        run.current?.stop()
        g.base = y.get()
        vt.reset()
        try {
          el.setPointerCapture(e.pointerId)
        } catch {
          /* pointer already gone */
        }
        setMoving(true)
      }
      const raw = g.base + e.clientY - g.sy
      // Pulled up past its resting place, it resists like a rubber band.
      y.set(raw < 0 ? rubber(raw, 140) : raw)
      vt.add(raw, e.timeStamp || performance.now())
    }
    const end = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      const on = g.on
      g = null
      if (!on) return
      swallowClick = true
      setTimeout(() => (swallowClick = false), 0)
      const v = e.type === 'pointercancel' ? 0 : vt.get()
      const cur = y.get()
      const h = height.current
      const dismiss = e.type !== 'pointercancel' && present.current && (v > FLING || (cur > Math.min(130, h * 0.35) && v > -200))
      if (!dismiss) {
        settle(go(animate(y, 0, { ...spring.sheet, velocity: v })))
        return
      }
      flung.current = true
      go(animate(y, h + 8, { ...spring.sheet, velocity: Math.max(v, 500), restDelta: 2 }))
      closeRef.current()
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
      body.removeEventListener('scroll', syncTouch)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      el.removeEventListener('click', click, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="sheet-layer" data-leaving={isPresent ? undefined : ''}>
      <motion.div className="sheet-scrim" style={{ opacity: scrim }} onClick={onClose} />
      <motion.div
        ref={ref}
        className={`sheet ${size === 'full' ? 'sheet-full' : ''} ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        style={{ transform, opacity: reduce || wide ? fade : undefined }}
      >
        <div className="sheet-head">
          <div className="sheet-grab" />
          {(title || action) && (
            <div className="sheet-titlebar">
              <h2 className="sheet-title">{title}</h2>
              {action}
            </div>
          )}
        </div>
        <div ref={bodyRef} className="sheet-body scroll-y">
          {children}
        </div>
      </motion.div>
    </div>
  )
}

/**
 * Renders its sheet only once it has been opened (then keeps it, so it can animate closed). Screens that
 * hold several sheets wrap each one, so opening the screen doesn't build sheets nobody has asked for.
 */
export function OnDemand({ open, children }: { open: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(open)
  if (open && !seen) setSeen(true)
  return seen ? children : null
}
