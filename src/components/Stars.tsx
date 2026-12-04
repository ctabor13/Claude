import { Star } from 'lucide-react'
import { motion } from 'motion/react'
import { buzz } from '../lib/haptics'

interface Props {
  value?: number | null
  onChange?: (v: number | null) => void
  size?: number
}

export function Stars({ value = 0, onChange, size = 18 }: Props) {
  const v = value ?? 0
  return (
    <div className="stars" role={onChange ? 'radiogroup' : undefined} aria-label={`${v} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= v
        const star = (
          <Star size={size} strokeWidth={2} className={on ? 'star-on' : undefined} fill={on ? 'var(--gold)' : 'transparent'} color={on ? 'var(--gold)' : 'var(--ink-3)'} />
        )
        return onChange ? (
          <motion.button
            key={n}
            type="button"
            className="star-btn"
            whileTap={{ scale: 0.7 }}
            aria-label={`${n} star${n > 1 ? 's' : ''}`}
            onClick={() => {
              buzz('selection')
              onChange(n === v ? null : n)
            }}
          >
            <motion.span animate={{ scale: on ? [1, 1.3, 1] : 1 }} transition={{ duration: 0.3, delay: on ? (n - 1) * 0.03 : 0 }} style={{ display: 'grid' }}>
              {star}
            </motion.span>
          </motion.button>
        ) : (
          <span key={n} style={{ display: 'grid' }}>{star}</span>
        )
      })}
    </div>
  )
}
