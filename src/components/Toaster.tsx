import { AnimatePresence, motion } from 'motion/react'
import { CalendarCheck, Check, Info, ShoppingBasket, Trash2 } from 'lucide-react'
import { useToast } from '../store/toast'
import { buzz } from '../lib/haptics'

const ICONS = { check: Check, trash: Trash2, cart: ShoppingBasket, calendar: CalendarCheck, info: Info }

export function Toaster() {
  const { toast, hide } = useToast()
  const Icon = toast?.icon ? ICONS[toast.icon] : null
  return (
    <div className="toaster" aria-live="polite">
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            className="toast"
            initial={{ y: 30, opacity: 0, scale: 0.9 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 500, damping: 32 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={(_, i) => i.offset.y > 30 && hide()}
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
