import { motion, useMotionValue, useTransform, type PanInfo } from 'motion/react'
import type { ReactNode } from 'react'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'

export type ScreenKind = 'slide' | 'up' | 'morph'

interface Props {
  kind?: ScreenKind
  onBack: () => void
  /** allow swiping right anywhere to go back */
  swipe?: boolean
  className?: string
  children: ReactNode
  z: number
}

const spring = { type: 'spring', stiffness: 420, damping: 40, mass: 0.9 } as const

const variants = {
  slide: { initial: { x: '100%' }, animate: { x: 0 }, exit: { x: '100%' } },
  up: { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' } },
  // morph screens keep the container still so a shared element can fly in at full opacity;
  // the background and content animate themselves.
  morph: { initial: { x: 0 }, animate: { x: 0 }, exit: { x: 0 } },
}

/** A pushed screen: animates in over what's below and can be swiped right to go back. */
export function StackScreen({ kind = 'slide', onBack, swipe = true, className = '', children, z }: Props) {
  useBackHandler(true, onBack)
  const x = useMotionValue(0)
  const scrimOpacity = useTransform(x, [0, 420], [1, 0])
  const v = variants[kind]

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const w = window.innerWidth
    if (info.offset.x > Math.min(140, w * 0.3) || info.velocity.x > 520) {
      buzz('light')
      onBack()
    }
  }

  return (
    <>
      {kind !== 'morph' && (
        <motion.div
          className="stack-scrim-wrap"
          style={{ zIndex: z }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          <motion.div className="stack-scrim" style={{ opacity: scrimOpacity }} />
        </motion.div>
      )}
      <motion.div
        className={`stack-screen ${kind === 'morph' ? 'morph' : ''} ${className}`}
        style={{ x, zIndex: z + 1 }}
        initial={v.initial}
        animate={v.animate}
        exit={{ ...v.exit, transition: kind === 'morph' ? { duration: 0.3 } : spring }}
        transition={kind === 'morph' ? { duration: 0.3 } : spring}
        drag={swipe ? 'x' : false}
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0, right: 1 }}
        dragMomentum={false}
        onDragEnd={onDragEnd}
      >
        {kind === 'morph' && (
          <motion.div
            className="stack-bg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.22, delay: 0.04 } }}
            transition={{ duration: 0.22 }}
          />
        )}
        {children}
      </motion.div>
    </>
  )
}
