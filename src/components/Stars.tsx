import { Star } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { buzz } from '../lib/haptics'

interface Props {
  value?: number | null
  onChange?: (v: number | null) => void
  size?: number
}

/**
 * Five stars. Tapping one fills the row up to it with a quick ripple of pops (CSS keyframes, re-armed per
 * tap; nothing animates on mount, so a screen that shows a rating opens without a flourish).
 */
export function Stars({ value = 0, onChange, size = 18 }: Props) {
  const v = value ?? 0
  const [pops, setPops] = useState(0)
  return (
    <div className="stars" role={onChange ? 'radiogroup' : undefined} aria-label={`${v} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= v
        const star = (
          <Star size={size} strokeWidth={2} className={on ? 'star-on' : undefined} fill={on ? 'var(--gold)' : 'transparent'} color={on ? 'var(--gold)' : 'var(--ink-3)'} />
        )
        return onChange ? (
          <button
            key={n}
            type="button"
            className="star-btn"
            aria-label={`${n} star${n > 1 ? 's' : ''}`}
            onClick={() => {
              buzz('selection')
              setPops((p) => p + 1)
              onChange(n === v ? null : n)
            }}
          >
            <span
              key={on && pops ? `pop-${pops}` : 'still'}
              className={on && pops ? 'star-pop' : undefined}
              style={{ display: 'grid', '--d': `${(n - 1) * 30}ms` } as CSSProperties}
            >
              {star}
            </span>
          </button>
        ) : (
          <span key={n} style={{ display: 'grid' }}>{star}</span>
        )
      })}
    </div>
  )
}
