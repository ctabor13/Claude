import { motion } from 'motion/react'
import { Clock } from 'lucide-react'
import type { Recipe } from '../types'
import { RecipeImage } from './RecipeImage'
import { HeartButton } from './HeartButton'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { shortMinutes, totalMinutes } from '../lib/format'
import { buzz } from '../lib/haptics'

interface Props {
  recipe: Recipe
  /** distinguishes several cards of the same recipe on one screen, for the shared-element morph */
  origin: string
  index?: number
  variant?: 'grid' | 'wide' | 'row'
}

export function RecipeCard({ recipe: r, origin, index = 0, variant = 'grid' }: Props) {
  const toggleFavorite = useData((s) => s.toggleFavorite)
  const t = shortMinutes(totalMinutes(r))
  const open = () => {
    buzz('light')
    nav.openRecipe(r.id, origin)
  }

  if (variant === 'row') {
    return (
      <motion.div
        className="rcard-row"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: Math.min(index, 10) * 0.03, type: 'spring', stiffness: 400, damping: 34 }}
      >
        <motion.button type="button" className="rcard-row-hit" onClick={open} whileTap={{ scale: 0.98 }}>
          <motion.div layoutId={`img-${origin}-${r.id}`} className="rcard-row-img" style={{ borderRadius: 16 }}>
            <RecipeImage image={r.image} color={r.imageColor} />
          </motion.div>
          <div className="rcard-row-text">
            <h3>{r.title}</h3>
            <p className="faint">
              {[t, r.sourceName, r.cuisine].filter(Boolean).join(' · ')}
            </p>
          </div>
        </motion.button>
        <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={20} className="icon-btn rcard-row-heart" />
      </motion.div>
    )
  }

  return (
    <motion.div
      className={`rcard rcard-${variant}`}
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay: Math.min(index, 12) * 0.035, type: 'spring', stiffness: 380, damping: 32 }}
    >
      <motion.button type="button" className="rcard-hit" onClick={open} whileTap={{ scale: 0.965 }} transition={{ type: 'spring', stiffness: 600, damping: 30 }}>
        <motion.div layoutId={`img-${origin}-${r.id}`} className="rcard-img" style={{ borderRadius: 19 }}>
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
      </motion.button>
      <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={18} className="icon-btn glass-lite rcard-heart" />
    </motion.div>
  )
}
