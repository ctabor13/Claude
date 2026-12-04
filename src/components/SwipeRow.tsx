import { animate, motion, useMotionValue, useTransform, type PanInfo } from 'motion/react'
import { useRef, useState, type ReactNode } from 'react'
import { buzz } from '../lib/haptics'
import './SwipeRow.css'

/* ------------------------------------------------------------------------------------------------
 * SwipeRow: a row that follows the finger horizontally and reveals a coloured action underneath.
 * Past ~35% of its width the action arms (icon pops, haptic tick); releasing commits it.
 * Shared with the planner (Plan.tsx imports it).
 * ---------------------------------------------------------------------------------------------- */

export interface SwipeAction {
  icon: ReactNode
  label: string
  tone: 'basil' | 'danger'
  /** Slide the row off-screen before committing (delete). Otherwise it springs back (check). */
  dismiss?: boolean
  onCommit: () => void
}

const SWIPE_THRESHOLD = 0.35

export function SwipeRow({
  children,
  onRight,
  onLeft,
  className = '',
}: {
  children: ReactNode
  /** action for a swipe to the right (revealed on the left edge) */
  onRight?: SwipeAction
  /** action for a swipe to the left (revealed on the right edge) */
  onLeft?: SwipeAction
  className?: string
}) {
  const x = useMotionValue(0)
  const ref = useRef<HTMLDivElement>(null)
  const width = useRef(0)
  const armedRef = useRef<-1 | 0 | 1>(0)
  const [armed, setArmed] = useState<-1 | 0 | 1>(0)
  const dragged = useRef(false)

  const w = () => width.current || ref.current?.offsetWidth || 360
  const progress = (v: number) => Math.min(1, Math.abs(v) / (w() * SWIPE_THRESHOLD))
  // Each background only paints the strip the row has uncovered, so translucent (glass) rows never show it through.
  const rightClip = useTransform(x, (v) => `inset(0 calc(100% - ${Math.max(0, v)}px) 0 0)`)
  const leftClip = useTransform(x, (v) => `inset(0 0 0 calc(100% - ${Math.max(0, -v)}px))`)
  const rightIcon = useTransform(x, (v) => (v > 0 ? 0.55 + 0.45 * progress(v) : 0.55))
  const leftIcon = useTransform(x, (v) => (v < 0 ? 0.55 + 0.45 * progress(v) : 0.55))

  const arm = (a: -1 | 0 | 1) => {
    if (a === armedRef.current) return
    armedRef.current = a
    setArmed(a)
    if (a) buzz('selection')
  }

  const onDragEnd = (_: unknown, info: PanInfo) => {
    setTimeout(() => (dragged.current = false), 60)
    const v = x.get()
    const dir = v > 0 ? 1 : -1
    const action = v > 0 ? onRight : v < 0 ? onLeft : undefined
    const flung = Math.abs(info.velocity.x) > 800 && Math.sign(info.velocity.x) === dir && Math.abs(v) > 48
    if (!action || (progress(v) < 1 && !flung)) {
      arm(0)
      return // the drag constraints spring it back
    }
    if (action.dismiss) {
      armedRef.current = dir
      setArmed(dir)
      animate(x, dir * (w() + 24), { type: 'spring', stiffness: 520, damping: 48, velocity: info.velocity.x, restDelta: 2 }).then(
        action.onCommit,
      )
    } else {
      arm(0)
      animate(x, 0, { type: 'spring', stiffness: 560, damping: 32, velocity: info.velocity.x })
      action.onCommit()
    }
  }

  return (
    <div ref={ref} className={`swipe ${className}`} data-swipe="">
      {onRight && (
        <motion.div className={`swipe-bg swipe-bg-r tone-${onRight.tone} ${armed === 1 ? 'armed' : ''}`} style={{ clipPath: rightClip }} aria-hidden>
          <motion.span className="swipe-icon" style={{ scale: rightIcon }}>
            <motion.span animate={{ scale: armed === 1 ? 1.22 : 1 }} transition={{ type: 'spring', stiffness: 700, damping: 14 }}>
              {onRight.icon}
            </motion.span>
          </motion.span>
          <span className="swipe-label">{onRight.label}</span>
        </motion.div>
      )}
      {onLeft && (
        <motion.div className={`swipe-bg swipe-bg-l tone-${onLeft.tone} ${armed === -1 ? 'armed' : ''}`} style={{ clipPath: leftClip }} aria-hidden>
          <span className="swipe-label">{onLeft.label}</span>
          <motion.span className="swipe-icon" style={{ scale: leftIcon }}>
            <motion.span animate={{ scale: armed === -1 ? 1.22 : 1 }} transition={{ type: 'spring', stiffness: 700, damping: 14 }}>
              {onLeft.icon}
            </motion.span>
          </motion.span>
        </motion.div>
      )}
      <motion.div
        className="swipe-fg"
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: onLeft ? 1 : 0.06, right: onRight ? 1 : 0.06 }}
        dragMomentum={false}
        dragTransition={{ bounceStiffness: 600, bounceDamping: 38 }}
        onDragStart={() => {
          dragged.current = true
          width.current = ref.current?.offsetWidth ?? 360
        }}
        onDrag={() => {
          const v = x.get()
          arm(progress(v) >= 1 ? (v > 0 && onRight ? 1 : v < 0 && onLeft ? -1 : 0) : 0)
        }}
        onDragEnd={onDragEnd}
        onClickCapture={(e) => {
          // a drag that ends over the row must not also count as a tap
          if (dragged.current) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        {children}
      </motion.div>
    </div>
  )
}
