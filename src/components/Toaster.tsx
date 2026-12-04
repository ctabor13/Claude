import { AnimatePresence, motion } from 'motion/react'
import { useRef } from 'react'
import { CalendarCheck, Check, Info, ShoppingBasket, Sparkles, Trash2 } from 'lucide-react'
import { useToast } from '../store/toast'
import { buzz } from '../lib/haptics'

const ICONS = { check: Check, trash: Trash2, cart: ShoppingBasket, calendar: CalendarCheck, info: Info, sparkles: Sparkles }

export function Toaster() {
  const { toast, hide } = useToast()
  const Icon = toast?.icon ? ICONS[toast.icon] : null
  // The frosted blur is only switched on while the toast is still (a moving backdrop-filter re-blurs every frame).
  const ref = useRef<HTMLDivElement>(null)
  const still = (on: boolean) => ref.current?.toggleAttribute('data-still', on)
  return (
    <div className="toaster" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            ref={ref}
            className="toast"
            initial={{ y: 30, opacity: 0, scale: 0.9 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            onAnimationStart={() => still(false)}
            onAnimationComplete={() => still(true)}
            // Flick it down (or drag it a little way) to dismiss; it follows the finger 1:1 downward.
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.08, bottom: 1 }}
            onDragStart={() => still(false)}
            onDragEnd={(_, i) => (i.offset.y > 26 || i.velocity.y > 320 ? hide() : still(true))}
          >
            {Icon && (
              <span className="toast-icon">
                <Icon size={16} strokeWidth={2.6} />
              </span>
            )}
            <span className="toast-text">{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  buzz('medium')
                  toast.action!.run()
                  hide()
                }}
              >
                {toast.action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
