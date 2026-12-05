// "Send recipes" on a profile: pick any number of your recipes (search, favourites, ones they don't have yet) and send
// them all at once, with an optional note, without leaving the profile. The picked ones gather in a little fanned
// stack by the Send button; on Send the profile flies them into the person's avatar (screens/Profile.tsx).
import { AnimatePresence, motion } from 'motion/react'
import { Heart, Search, Send, Sparkles, X } from 'lucide-react'
import { useDeferredValue, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { ID, Recipe } from '../../types'
import { useData } from '../../store/data'
import { toast } from '../../store/toast'
import { Sheet } from '../Sheet'
import { RecipeImage } from '../RecipeImage'
import { useCardEnter } from '../RecipeCard'
import { searchRecipes } from '../../lib/search'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { useReduceMotion } from '../../lib/motionPref'
import { LIMITS } from '../../lib/cloud/social'
import { Tick } from './People'

/** At most this many in one go (each is its own share, photo and chat card). */
export const SEND_MAX = 20

type Filter = 'all' | 'favorites' | 'new'

interface Props {
  open: boolean
  onClose: () => void
  /** their short name */
  name: string
  /** recipes they already have from me (marked, and left out by "Not sent yet") */
  sentIds: ReadonlySet<ID>
  /** `from`: where the picked recipes sit in the stack by the button, for the flight to their avatar */
  onSend: (recipes: Recipe[], note: string | null, from: DOMRect[]) => void
}

export function SendRecipesSheet({ open, onClose, name, sentIds, onSend }: Props) {
  return (
    <Sheet open={open} onClose={onClose} title={`Send to ${name}`} size="full" className="pf-pick-sheet">
      <PickBody name={name} sentIds={sentIds} onSend={onSend} />
    </Sheet>
  )
}

function PickBody({ name, sentIds, onSend }: Omit<Props, 'open' | 'onClose'>) {
  const recipesMap = useData((s) => s.recipes)
  const all = useMemo(() => Object.values(recipesMap), [recipesMap])
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query)
  const [filter, setFilter] = useState<Filter>('all')
  const [sel, setSel] = useState<ID[]>([])
  const [note, setNote] = useState('')
  const tray = useRef<HTMLDivElement>(null)
  const reduce = useReduceMotion()
  const enter = useCardEnter()

  const nFav = useMemo(() => all.filter((r) => r.favorite).length, [all])
  const list = useMemo(() => {
    let l = q.trim() ? searchRecipes(all, q) : [...all].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt)
    if (filter === 'favorites') l = l.filter((r) => r.favorite)
    else if (filter === 'new') l = l.filter((r) => !sentIds.has(r.id))
    return l
  }, [all, q, filter, sentIds])
  const picked = sel.map((id) => recipesMap[id]).filter((r): r is Recipe => !!r)

  const toggle = (id: ID) => {
    if (!sel.includes(id) && sel.length >= SEND_MAX) {
      buzz('warning')
      toast({ text: `Up to ${SEND_MAX} recipes at a time`, icon: 'info' })
      return
    }
    buzz('selection')
    setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  }
  const pickFilter = (f: Filter) => {
    if (f === filter) return
    buzz('selection')
    setFilter(f)
  }
  const send = () => {
    if (!picked.length) return
    const from = [...(tray.current?.querySelectorAll<HTMLElement>('[data-tray]') ?? [])].map((el) => el.getBoundingClientRect())
    onSend(picked, note.trim() || null, from)
  }

  const label = picked.length === 0 ? 'Choose recipes' : picked.length === 1 ? 'Send 1 recipe' : `Send ${picked.length} recipes`
  // the stack by the button: the latest picks on top, a few of them fanned out
  const shown = picked.slice(-4)

  return (
    <div className="pf-pick">
      <div className="pf-pick-top">
        <label className="field pf-pick-search">
          <Search size={19} strokeWidth={2.4} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={all.length === 1 ? 'Search 1 recipe' : `Search ${all.length} recipes`}
            enterKeyHint="search"
            type="search"
            aria-label="Search your recipes"
          />
          {query && (
            <button type="button" className="pf-pick-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={14} strokeWidth={3} />
            </button>
          )}
        </label>
        <div className="pf-pick-chips scroll-x" role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'All', null],
              ['favorites', `Favourites${nFav ? ` · ${nFav}` : ''}`, <Heart key="h" size={14} fill="currentColor" strokeWidth={0} />],
              ['new', 'Not sent yet', <Sparkles key="s" size={14} />],
            ] as const
          ).map(([k, text, icon]) => (
            <button key={k} type="button" role="radio" aria-checked={filter === k} className={`chip ${filter === k ? 'on' : ''}`} onClick={() => pickFilter(k)}>
              {icon}
              {text}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 ? (
        <p className="pf-pick-empty muted">
          {all.length === 0
            ? 'No recipes yet. Add one with the + button first.'
            : q.trim()
              ? <>Nothing matches “{q.trim()}”.</>
              : filter === 'favorites'
                ? 'No favourites yet. Tap the heart on a recipe to add it.'
                : `${name} has every one of your recipes already.`}
        </p>
      ) : (
        <div className="pf-pick-grid">
          {list.map((r, i) => (
            <PickCard key={r.id} r={r} on={sel.includes(r.id)} sent={sentIds.has(r.id)} onToggle={() => toggle(r.id)} i={i} enter={enter} />
          ))}
        </div>
      )}

      <div className="pf-pick-foot">
        <AnimatePresence initial={false}>
          {picked.length > 0 && (
            <motion.div
              className="pf-pick-note-wrap"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={spring.settle}
            >
              <textarea
                className="textarea pf-pick-note"
                value={note}
                maxLength={LIMITS.note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={`Add a note for ${name} (optional)`}
                rows={1}
                aria-label="Note"
              />
            </motion.div>
          )}
        </AnimatePresence>
        <div className="pf-pick-bar">
          <div className="pf-tray" ref={tray} aria-hidden>
            <AnimatePresence initial={false}>
              {shown.map((r, i) => (
                <motion.span
                  key={r.id}
                  data-tray
                  className="pf-tray-card"
                  style={{ zIndex: i + 1 }}
                  initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, y: 18, rotate: 0 }}
                  animate={{ opacity: 1, scale: 1, y: 0, x: i * 13, rotate: (i - (shown.length - 1) / 2) * 7 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.5, y: 10, transition: { duration: 0.14 } }}
                  transition={spring.pop}
                >
                  <RecipeImage image={r.image} color={r.imageColor} />
                </motion.span>
              ))}
            </AnimatePresence>
            {picked.length > shown.length && (
              <span className="pf-tray-more" style={{ left: shown.length * 13 + 30 }}>
                +{picked.length - shown.length}
              </span>
            )}
          </div>
          <motion.button
            type="button"
            className="btn btn-primary pf-pick-send"
            disabled={!picked.length}
            onClick={send}
            layout={!reduce}
            transition={spring.settle}
          >
            <Send size={18} />
            {label}
          </motion.button>
        </div>
      </div>
    </div>
  )
}

/** A recipe to pick: a CSS-only card (long lists mount plain buttons), with a tick that draws itself. */
function PickCard({ r, on, sent, onToggle, i, enter }: { r: Recipe; on: boolean; sent: boolean; onToggle: () => void; i: number; enter: 'stagger' | 'fade' | 'none' }) {
  const [cls] = useState(() => (enter === 'stagger' && i < 12 ? 'enter-stagger' : enter === 'fade' ? 'enter-fade' : ''))
  return (
    <button
      type="button"
      className={`pf-pc ${on ? 'on' : ''} ${cls}`}
      style={cls === 'enter-stagger' ? ({ '--i': i * 0.8 } as CSSProperties) : undefined}
      onClick={onToggle}
      aria-pressed={on}
      aria-label={`${r.title}${sent ? ', already sent' : ''}`}
    >
      <span className="pf-pc-img">
        <RecipeImage image={r.image} color={r.imageColor} />
        {sent && <span className="pf-pc-sent">Sent</span>}
        <Tick on={on} />
      </span>
      <span className="pf-pc-title">
        {r.favorite && <Heart size={11} fill="currentColor" strokeWidth={0} className="pf-pc-fav" />}
        {r.title}
      </span>
    </button>
  )
}
