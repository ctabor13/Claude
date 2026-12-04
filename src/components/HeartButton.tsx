import { AnimatePresence, motion } from 'motion/react'
import { Heart } from 'lucide-react'
import { useState } from 'react'
import { buzz } from '../lib/haptics'

interface Props {
  on: boolean
  onToggle: () => void
  size?: number
  className?: string
  label?: string
}

const BITS = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2)

/** Favourite toggle with a pop and a little burst of confetti dots. */
export function HeartButton({ on, onToggle, size = 22, className = 'icon-btn', label = 'Favourite' }: Props) {
  const [burst, setBurst] = useState(0)
  return (
    <button
      type="button"
      className={`heart ${className}`}
      aria-pressed={on}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        if (!on) setBurst((b) => b + 1)
        buzz(on ? 'light' : 'success')
        onToggle()
      }}
    >
      <motion.span
        key={on ? 'on' : 'off'}
        initial={{ scale: on ? 0.4 : 1 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 600, damping: 14 }}
        style={{ display: 'grid' }}
      >
        <Heart
          size={size}
          strokeWidth={2.2}
          fill={on ? 'var(--paprika)' : 'transparent'}
          color={on ? 'var(--paprika)' : 'currentColor'}
        />
      </motion.span>
      <AnimatePresence>
        {burst > 0 && (
          <motion.span key={burst} className="heart-burst" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 0.6, delay: 0.25 }}>
            {BITS.map((a, i) => (
              <motion.i
                key={i}
                initial={{ x: 0, y: 0, scale: 1 }}
                animate={{ x: Math.cos(a) * size * 1.15, y: Math.sin(a) * size * 1.15, scale: 0 }}
                transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                style={{ background: i % 2 ? 'var(--saffron)' : 'var(--paprika)' }}
              />
            ))}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  )
}
