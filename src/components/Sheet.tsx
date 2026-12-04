import { AnimatePresence, motion, useDragControls, type PanInfo } from 'motion/react'
import { createPortal } from 'react-dom'
import { useEffect, type ReactNode } from 'react'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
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

/** Bottom sheet with a springy entrance and drag-down-to-dismiss. */
export function Sheet({ open, onClose, title, action, children, size = 'auto', className }: Props) {
  const controls = useDragControls()
  useBackHandler(open, onClose)

  useEffect(() => {
    if (open) buzz('light')
  }, [open])

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 650) onClose()
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="sheet-layer" key="sheet">
          <motion.div
            className="sheet-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={onClose}
          />
          <motion.div
            className={`sheet ${size === 'full' ? 'sheet-full' : ''} ${className ?? ''}`}
            role="dialog"
            aria-modal="true"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 34, stiffness: 380, mass: 0.9 }}
            drag="y"
            dragListener={false}
            dragControls={controls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.9 }}
            onDragEnd={onDragEnd}
          >
            <div className="sheet-head" onPointerDown={(e) => controls.start(e)}>
              <div className="sheet-grab" />
              {(title || action) && (
                <div className="sheet-titlebar">
                  <h2 className="sheet-title">{title}</h2>
                  {action}
                </div>
              )}
            </div>
            <div className="sheet-body scroll-y">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    overlayRoot(),
  )
}
