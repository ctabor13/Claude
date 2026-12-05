import { AnimatePresence, motion } from 'motion/react'
import { Check, Clock } from 'lucide-react'
import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { Recipe } from '../types'
import { RecipeImage } from './RecipeImage'
import { HeartButton } from './HeartButton'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { shortMinutes, totalMinutes } from '../lib/format'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { LIBRARY, useIsSelected, useSelection } from '../store/selection'

/** How a card arrives: staggered with the first screenful of its list, a quick fade later (filters), or not at all. */
export type CardEnter = 'stagger' | 'fade' | 'none'

interface Props {
  recipe: Recipe
  /** distinguishes several cards of the same recipe on one screen, for the shared-element morph */
  origin: string
  index?: number
  variant?: 'grid' | 'wide' | 'row'
  enter?: CardEnter
  /** part of a main list (the library, a cookbook): a long-press starts selecting several recipes */
  selectable?: boolean
  /** where that selection lives (store/selection.ts): the library, or 'col:<id>' inside a cookbook */
  scope?: string
}

/** Holding a card this long (without moving) starts select mode. */
const HOLD_MS = 440

/**
 * Long-press for a card: fires once the finger has rested HOLD_MS; scrolling (moving more than a few pixels) or
 * lifting first cancels it. `fired` tells the click that follows a long-press to do nothing.
 */
export function useHold(onHold: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    start.current = null
  }
  useEffect(() => cancel, [])
  if (!enabled) return { fired, handlers: {} }
  return {
    fired,
    handlers: {
      onPointerDown: (e: ReactPointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        fired.current = false
        start.current = { x: e.clientX, y: e.clientY }
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          timer.current = null
          fired.current = true
          onHold()
        }, HOLD_MS)
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const s = start.current
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 9) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        // a long-press on Android (or a right-click) would open the system menu over the card
        e.preventDefault()
      },
    },
  }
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
export const RecipeCard = memo(function RecipeCard({ recipe: r, origin, index = 0, variant = 'grid', enter = 'stagger', selectable = false, scope = LIBRARY }: Props) {
  const toggleFavorite = useData((s) => s.toggleFavorite)
  const selecting = useSelection((s) => s.active && s.scope === scope) && selectable
  const selected = useIsSelected(r.id, scope) && selectable
  const hold = useHold(() => {
    buzz('medium')
    useSelection.getState().start(r.id, scope)
  }, selectable)
  const t = shortMinutes(totalMinutes(r))
  const layoutId = `img-${origin}-${r.id}`
  // The entrance is a CSS animation (runs on the compositor, even while the main thread is busy), fixed at mount.
  const [enterClass] = useState(() =>
    enter === 'fade' ? 'enter-fade' : enter === 'stagger' && index < STAGGER_MAX ? 'enter-stagger' : '',
  )
  const style = enterClass === 'enter-stagger' ? ({ '--i': index } as CSSProperties) : undefined
  const open = () => {
    if (hold.fired.current) {
      hold.fired.current = false
      return
    }
    if (selecting) {
      buzz('selection')
      useSelection.getState().toggle(r.id)
      return
    }
    buzz('light')
    nav.openRecipe(r.id, origin)
  }
  const sel = selectable ? ` sel-card${selected ? ' on' : ''}${selecting ? ' selecting' : ''}` : ''
  const mark = selecting && (
    <>
      <span className="sel-check" aria-hidden="true">
        <Check size={17} strokeWidth={3.4} />
      </span>
      <AnimatePresence>
        {selected && (
          <motion.span
            className="sel-ring"
            aria-hidden="true"
            initial={{ opacity: 0, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.03 }}
            transition={{ type: 'spring', stiffness: 700, damping: 34 }}
          />
        )}
      </AnimatePresence>
    </>
  )

  if (variant === 'row') {
    return (
      <div className={`rcard-row ${enterClass}${sel}`} style={style} {...hold.handlers}>
        {mark}
        <button type="button" className="rcard-row-hit press" onClick={open} aria-pressed={selecting ? selected : undefined}>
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
        {!selecting && <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={20} className="icon-btn rcard-row-heart" />}
      </div>
    )
  }

  return (
    <div className={`rcard rcard-${variant} ${enterClass}${sel}`} style={style} {...hold.handlers}>
      {mark}
      <button type="button" className="rcard-hit press" onClick={open} aria-pressed={selecting ? selected : undefined}>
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
      {!selecting && <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} size={18} className="icon-btn glass-lite rcard-heart" />}
    </div>
  )
})
