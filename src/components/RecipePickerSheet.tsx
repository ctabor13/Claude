import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, CalendarPlus, Check, Heart, ListChecks, Plus, Search, StickyNote, X } from 'lucide-react'
import { useDeferredValue, useMemo, useState, type CSSProperties } from 'react'
import type { MealSlot, Recipe } from '../types'
import { useData } from '../store/data'
import { Sheet } from './Sheet'
import { RecipeImage } from './RecipeImage'
import { searchRecipes } from '../lib/search'
import { shortMinutes, totalMinutes } from '../lib/format'
import { buzz } from '../lib/haptics'
import { useBackHandler } from '../lib/back'
import { spring } from '../lib/motion'
import { useHold } from './RecipeCard'
import './RecipePickerSheet.css'

export const MEAL_SLOTS: { id: MealSlot; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snack' },
]

export const SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}

/** The meal a recipe naturally belongs to, from its course. null means "no opinion" (usually dinner). */
export function suggestedSlot(r: Recipe): MealSlot | null {
  switch (r.course) {
    case 'breakfast':
      return 'breakfast'
    case 'lunch':
      return 'lunch'
    case 'snack':
    case 'dessert':
    case 'drink':
      return 'snack'
    default:
      return null
  }
}

const NOTE_IDEAS = ['Leftovers', 'Eating out', 'Takeaway', 'Pizza night', 'Freezer meal', 'Fend for yourself']

/** Several recipes picked at once, with where each one's photo is on screen (to fly it to its day). */
export type PickMany = (recipeIds: string[], slot: MealSlot, photo: (recipeId: string) => Element | null) => void

interface Props {
  open: boolean
  onClose: () => void
  onPick: (recipeId: string | null, slot: MealSlot, note?: string) => void
  /** With this, recipes can be picked several at a time (hold one, or "Several"): they go one per free day. */
  onPickMany?: PickMany
  /** the first day several would go on, for the button ("from Tuesday") */
  fromLabel?: string
  title?: string
  defaultSlot?: MealSlot
}

/** Full-height sheet to choose a recipe (or a free-text note) and a meal slot; or several recipes at once. */
export function RecipePickerSheet({ open, onClose, onPick, onPickMany, fromLabel, title = 'Add a meal', defaultSlot }: Props) {
  // Several at once: the recipes ticked so far, in order (null: one at a time). Every opening starts with one.
  const [many, setMany] = useState<string[] | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setMany(null)
  }
  // Back steps out of picking several before it closes the sheet.
  useBackHandler(open && many !== null, () => setMany(null))
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      size="full"
      className="rp-sheet"
      action={
        onPickMany && (
          <button
            type="button"
            className={`btn btn-ghost rp-many-btn ${many ? 'on' : ''}`}
            aria-pressed={!!many}
            onClick={() => {
              buzz('selection')
              setMany(many ? null : [])
            }}
          >
            <ListChecks size={17} strokeWidth={2.4} /> {many ? 'One' : 'Several'}
          </button>
        )
      }
    >
      <PickerBody
        defaultSlot={defaultSlot}
        many={onPickMany ? many : null}
        setMany={onPickMany ? setMany : undefined}
        fromLabel={fromLabel}
        onPick={(id, slot, note) => {
          buzz('success')
          onPick(id, slot, note)
          onClose()
        }}
        onPickMany={(ids, slot, photo) => {
          buzz('success')
          onPickMany?.(ids, slot, photo)
          onClose()
        }}
      />
    </Sheet>
  )
}

function PickerBody({ defaultSlot, onPick, onPickMany, many, setMany, fromLabel }: {
  defaultSlot?: MealSlot
  onPick: Props['onPick']
  onPickMany: PickMany
  many: string[] | null
  setMany?: (ids: string[] | null) => void
  fromLabel?: string
}) {
  const recipesMap = useData((s) => s.recipes)
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query)
  const [slot, setSlot] = useState<MealSlot>(defaultSlot ?? 'dinner')
  // Until the user picks a slot themselves, a recipe's course decides (oats go to breakfast).
  const [touched, setTouched] = useState(!!defaultSlot)
  const [mode, setMode] = useState<'recipes' | 'note'>('recipes')
  const [note, setNote] = useState('')
  // Android back / browser back steps out of the note form before closing the sheet.
  useBackHandler(mode === 'note', () => setMode('recipes'))

  const all = useMemo(() => Object.values(recipesMap), [recipesMap])
  const results = useMemo(() => {
    if (q.trim()) return searchRecipes(all, q)
    const fits = (r: Recipe) => ((suggestedSlot(r) ?? 'dinner') === slot ? 1 : 0)
    return [...all].sort(
      (a, b) =>
        fits(b) - fits(a) ||
        Number(b.favorite) - Number(a.favorite) ||
        (b.timesCooked || 0) - (a.timesCooked || 0) ||
        b.createdAt - a.createdAt,
    )
  }, [all, q, slot])

  const pickRecipe = (r: Recipe) => {
    if (many) {
      buzz('selection')
      setMany?.(many.includes(r.id) ? many.filter((x) => x !== r.id) : [...many, r.id])
      return
    }
    onPick(r.id, touched ? slot : (suggestedSlot(r) ?? slot))
  }
  // Holding a recipe starts picking several, with that one ticked.
  const holdRecipe = setMany
    ? (r: Recipe) => {
        buzz('medium')
        setMany(many ? (many.includes(r.id) ? many : [...many, r.id]) : [r.id])
      }
    : undefined
  const planMany = () => {
    if (!many?.length) return
    const photo = (id: string) => document.querySelector(`.rp-row[data-rid="${CSS.escape(id)}"] .rp-img`)
    onPickMany(many, slot, photo)
  }
  const n = many?.length ?? 0
  const slotWord = n === 1 ? SLOT_LABELS[slot].toLowerCase() : slot === 'lunch' ? 'lunches' : `${slot}s`
  const pickNote = (text: string) => {
    const t = text.trim()
    if (t) onPick(null, slot, t)
  }

  return (
    <div className="rp">
      <div className="rp-top">
        <AnimatePresence initial={false} mode="popLayout">
          {mode === 'recipes' ? (
            <motion.label
              key="search"
              className="field rp-search"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <Search size={19} strokeWidth={2.4} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={all.length === 1 ? 'Search 1 recipe' : `Search ${all.length} recipes`}
                enterKeyHint="search"
                type="search"
                aria-label="Search recipes"
              />
              <AnimatePresence>
                {query && (
                  <motion.button
                    type="button"
                    className="rp-clear"
                    aria-label="Clear search"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    onClick={() => setQuery('')}
                  >
                    <X size={14} strokeWidth={3} />
                  </motion.button>
                )}
              </AnimatePresence>
            </motion.label>
          ) : (
            <motion.button
              key="back"
              type="button"
              className="rp-back"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
              onClick={() => {
                buzz('selection')
                setMode('recipes')
              }}
            >
              <ArrowLeft size={18} strokeWidth={2.6} /> Back to recipes
            </motion.button>
          )}
        </AnimatePresence>

        <div className="seg rp-slots" role="radiogroup" aria-label="Meal">
          {MEAL_SLOTS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={slot === s.id}
              className={slot === s.id ? 'on' : ''}
              onClick={() => {
                buzz('selection')
                setSlot(s.id)
                setTouched(true)
              }}
            >
              {slot === s.id && (
                <motion.span layoutId="rp-slot-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {mode === 'recipes' ? (
          <motion.div
            key="list"
            className="rp-list"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ type: 'spring', stiffness: 500, damping: 40 }}
          >
            {!q.trim() && !many && (
              <motion.button
                type="button"
                className="rp-row rp-row-note"
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  buzz('light')
                  setMode('note')
                }}
              >
                <span className="rp-note-tile">
                  <StickyNote size={22} strokeWidth={2.2} />
                </span>
                <span className="rp-text">
                  <b>Just a note</b>
                  <small className="faint">Leftovers, eating out, takeaway…</small>
                </span>
                <span className="rp-plus">
                  <Plus size={18} strokeWidth={2.6} />
                </span>
              </motion.button>
            )}

            {results.map((r, i) => (
              <RecipeRow key={r.id} recipe={r} index={i} onPick={() => pickRecipe(r)} onHold={holdRecipe && (() => holdRecipe(r))} ticked={many ? many.includes(r.id) : null} />
            ))}

            {results.length === 0 && (
              <div className="rp-empty">
                <p className="muted">
                  {all.length === 0 ? 'No recipes yet. Add one with the + button.' : <>Nothing matches “{q.trim()}”.</>}
                </p>
                {q.trim() && (
                  <button type="button" className="btn btn-soft" onClick={() => pickNote(q)}>
                    <StickyNote size={17} /> Add “{q.trim()}” as a note
                  </button>
                )}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.form
            key="note"
            className="rp-note"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: 'spring', stiffness: 500, damping: 40 }}
            onSubmit={(e) => {
              e.preventDefault()
              pickNote(note)
            }}
          >
            <label className="field rp-search">
              <StickyNote size={19} strokeWidth={2.2} />
              <input
                autoFocus
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What's the plan?"
                enterKeyHint="done"
                maxLength={80}
                aria-label="Meal note"
              />
            </label>
            <p className="rp-ideas-label faint">Quick picks</p>
            <div className="rp-ideas">
              {NOTE_IDEAS.map((idea) => (
                <motion.button key={idea} type="button" className="chip" whileTap={{ scale: 0.92 }} onClick={() => pickNote(idea)}>
                  {idea}
                </motion.button>
              ))}
            </div>
            <button type="submit" className="btn btn-primary btn-block rp-note-submit" disabled={!note.trim()}>
              Add to {SLOT_LABELS[slot].toLowerCase()}
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {many && (
          <motion.div
            key="many"
            className="rp-many"
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            transition={spring.settle}
          >
            <motion.button type="button" className="btn btn-primary btn-block rp-many-go" disabled={!n} whileTap={{ scale: 0.97 }} onClick={planMany}>
              <CalendarPlus size={18} strokeWidth={2.4} />
              {n ? (
                <>
                  Plan{' '}
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.b key={n} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }} transition={spring.pop}>
                      {n}
                    </motion.b>
                  </AnimatePresence>{' '}
                  {slotWord}
                  {fromLabel ? ` from ${fromLabel}` : ''}
                </>
              ) : (
                'Tick the recipes to plan'
              )}
            </motion.button>
            <p className="rp-many-note faint">One a day, on days without a {SLOT_LABELS[slot].toLowerCase()} yet</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function RecipeRow({ recipe: r, index, onPick, onHold, ticked }: {
  recipe: Recipe
  index: number
  onPick: () => void
  onHold?: () => void
  /** picking several: whether this one is ticked (null: picking one at a time) */
  ticked: boolean | null
}) {
  const t = shortMinutes(totalMinutes(r))
  const course = r.course ? r.course.charAt(0).toUpperCase() + r.course.slice(1) : null
  const hold = useHold(() => onHold?.(), !!onHold)
  return (
    // CSS press and entrance (compositor-only), so a long picker list mounts plain buttons
    <button
      type="button"
      data-rid={r.id}
      className={`rp-row ${index < 14 ? 'enter-stagger' : ''} ${ticked ? 'on' : ''}`}
      style={index < 14 ? ({ '--i': index * 0.7 } as CSSProperties) : undefined}
      aria-pressed={ticked ?? undefined}
      {...hold.handlers}
      onClick={() => {
        if (hold.fired.current) {
          hold.fired.current = false
          return
        }
        onPick()
      }}
    >
      <span className="rp-img">
        <RecipeImage image={r.image} color={r.imageColor} />
      </span>
      <span className="rp-text">
        <b>{r.title}</b>
        <small className="faint">
          {r.favorite && <Heart size={11} fill="currentColor" strokeWidth={0} className="rp-fav" />}
          {[t, course, r.cuisine].filter(Boolean).join(' · ') || r.sourceName || ' '}
        </small>
      </span>
      {ticked === null ? (
        <span className="rp-plus">
          <Plus size={18} strokeWidth={2.6} />
        </span>
      ) : (
        <span className={`rp-tick ${ticked ? 'on' : ''}`}>
          <Check size={16} strokeWidth={3.2} />
        </span>
      )}
    </button>
  )
}
