import { motion } from 'motion/react'
import { Clock } from 'lucide-react'
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Recipe } from '../types'
import { RecipeImage } from './RecipeImage'
import { HeartButton } from './HeartButton'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { shortMinutes, totalMinutes } from '../lib/format'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'

/** How a card arrives: staggered with the first screenful of its list, a quick fade later (filters), or not at all. */
export type CardEnter = 'stagger' | 'fade' | 'none'

interface Props {
  recipe: Recipe
  /** distinguishes several cards of the same recipe on one screen, for the shared-element morph */
  origin: string
  index?: number
  variant?: 'grid' | 'wide' | 'row'
  enter?: CardEnter
}

/**
 * For a list of cards: 'stagger' while the list first appears, 'fade' for cards that arrive later
 * (a filter, a search, a new favourite), so re-filtering never replays the opening cascade.
 */
export function useCardEnter(): CardEnter {
  const first = useRef(true)
  useEffect(() => {
    first.current = false
  }, [])
  // eslint-disable-next-line react-hooks/refs -- read once per render on purpose; cards fix it at mount
  return first.current ? 'stagger' : 'fade'
}

/** only the first screenful staggers; the rest are below the fold anyway */
const STAGGER_MAX = 10

/**
 * Memoised: a list re-renders on every data change (a heart, a rating), and each card holds a shared-
 * element node; only cards whose recipe actually changed should re-render (and be re-measured).
 */
export const RecipeCard = memo(function RecipeCard({ recipe: r, origin, index = 0, variant = 'grid', enter = 'stagger' }: Props) {
  const toggleFavorite = useData((s) => s.toggleFavorite)
  const t = shortMinutes(totalMinutes(r))
  const layoutId = `img-${origin}-${r.id}`
  // The entrance is a CSS animation (runs on the compositor, even while the main thread is busy), fixed at mount.
  const [enterClass] = useState(() =>
    enter === 'fade' ? 'enter-fade' : enter === 'stagger' && index < STAGGER_MAX ? 'enter-stagger' : '',
  )
  const style = enterClass === 'enter-stagger' ? ({ '--i': index } as CSSProperties) : undefined
  const open = () => {
    buzz('light')
    nav.openRecipe(r.id, origin)
  }

  if (variant === 'row') {
    return (
      <div className={`rcard-row ${enterClass}`} style={style}>
        <button type="button" className="rcard-row-hit press" onClick={open}>
          <motion.div layoutId={layoutId} data-origin={layoutId} className="rcard-row-img" style={{ borderRadius: 16 }} transition={spring.morph}>
            <RecipeImage image={r.image} color={r.imageColor} />
          </motion.div>
          <div className="rcard-row-text">
            <h3>{r.title}</h3>
            <p className="faint">
              {[t, r.sourceName, r.cuisine].filter(Boolean).join(' · ')}
            </p>
          </div>
        </button>
        <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={20} className="icon-btn rcard-row-heart" />
      </div>
    )
  }

  return (
    <div className={`rcard rcard-${variant} ${enterClass}`} style={style}>
      <button type="button" className="rcard-hit press" onClick={open}>
        <motion.div layoutId={layoutId} data-origin={layoutId} className="rcard-img" style={{ borderRadius: 19 }} transition={spring.morph}>
          <RecipeImage image={r.image} color={r.imageColor} alt="" />
        </motion.div>
        {t && (
          <span className="rcard-time">
            <Clock size={12} strokeWidth={2.6} />
            {t}
          </span>
        )}
        <div className="rcard-text">
          <h3>{r.title}</h3>
          <p className="faint">{r.sourceName || r.cuisine || ' '}</p>
        </div>
      </button>
      <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={18} className="icon-btn glass-lite rcard-heart" />
    </div>
  )
})
