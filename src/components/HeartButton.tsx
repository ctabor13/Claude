import { Heart } from 'lucide-react'
import { useState, type CSSProperties } from 'react'
import { buzz } from '../lib/haptics'

interface Props {
  on: boolean
  onToggle: () => void
  size?: number
  className?: string
  label?: string
}

const BITS = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2)

/**
 * Favourite toggle: the heart pops and throws a little ring of confetti dots. Pure CSS keyframes, armed
 * by a tap (a heart that is already on when a card mounts just sits there), so a long list of cards
 * carries no animation machinery.
 */
export function HeartButton({ on, onToggle, size = 22, className = 'icon-btn', label = 'Favourite' }: Props) {
  const [taps, setTaps] = useState(0)
  const [burst, setBurst] = useState(0)
  const r = size * 1.15
  return (
    <button
      type="button"
      className={`heart ${className}`}
      aria-pressed={on}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        if (!on) setBurst((b) => b + 1)
        setTaps((t) => t + 1)
        buzz(on ? 'light' : 'success')
        onToggle()
      }}
    >
      <span key={`icon-${taps}`} className={taps ? (on ? 'heart-icon heart-pop' : 'heart-icon heart-unpop') : 'heart-icon'}>
        <Heart size={size} strokeWidth={2.2} fill={on ? 'var(--heart)' : 'transparent'} color={on ? 'var(--heart)' : 'currentColor'} />
      </span>
      {burst > 0 && (
        <span key={`burst-${burst}`} className="heart-burst" aria-hidden>
          {BITS.map((a, i) => (
            <i
              key={i}
              style={{ background: i % 2 ? 'var(--gold)' : 'var(--heart)', '--dx': `${Math.cos(a) * r}px`, '--dy': `${Math.sin(a) * r}px` } as CSSProperties}
            />
          ))}
        </span>
      )}
    </button>
  )
}
