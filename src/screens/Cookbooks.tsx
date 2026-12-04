import {
  AnimatePresence, motion, Reorder, useDragControls, useMotionValueEvent, useScroll, useTransform, type MotionValue,
} from 'motion/react'
import {
  ArrowDownUp, ArrowLeft, ArrowRight, ArrowUpDown, BookMarked, Check, GripVertical, Heart, LibraryBig, MoreHorizontal, Pencil,
  Plus, Search, Trash2, X,
} from 'lucide-react'
import {
  memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent, type ReactNode, type Ref,
} from 'react'
import type { Collection, Recipe } from '../types'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { Sheet } from '../components/Sheet'
import { RecipeCard } from '../components/RecipeCard'
import { RecipeImage } from '../components/RecipeImage'
import { COLLECTION_COLORS, COLLECTION_ICONS, CollectionIcon } from '../components/CollectionIcon'
import { searchRecipes, SORTS, sortRecipes, type SortKey } from '../lib/search'
import { plural, shortMinutes, totalMinutes } from '../lib/format'
import { dataOf } from '../lib/backup'
import { buzz } from '../lib/haptics'
import './Cookbooks.css'

// ---------------------------------------------------------------------------
// Model: user cookbooks ("volumes") plus two smart ones
// ---------------------------------------------------------------------------

interface Book {
  id: string
  name: string
  /** the volume's colour (hex): tints its glass, spine and glow */
  color: string
  icon?: string
  smart?: boolean
  collection?: Collection
}

// Fixed hexes (not theme vars) because they also tint glass via color-mix: heart pink and the brand violet.
const FAVORITES: Book = { id: 'favorites', name: 'Favourites', color: '#ff8fc8', smart: true }
const ALL: Book = { id: 'all', name: 'All recipes', color: '#9d7fff', smart: true }

function bookOf(c: Collection): Book {
  return { id: c.id, name: c.name, color: c.color, icon: c.icon, collection: c }
}

/** Readable icon colour on a solid hex chip: dark ink on light colours (gold, mustard), white otherwise. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const lum = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return lum > 0.3 ? '#16121f' : '#fff'
}

/** CSS custom property carrying a volume's colour into its subtree. */
const tint = (color: string) => ({ '--c': color }) as CSSProperties

function BookIcon({ book, size = 20, strokeWidth = 2 }: { book: Pick<Book, 'id' | 'icon'>; size?: number; strokeWidth?: number }) {
  if (book.id === 'all') return <LibraryBig size={size} strokeWidth={strokeWidth} />
  if (book.id === 'favorites') return <Heart size={size} strokeWidth={strokeWidth} fill="currentColor" />
  return <CollectionIcon name={book.icon} size={size} strokeWidth={strokeWidth} />
}

/** Recipes per cookbook id (plus "all" and "favorites"), newest first. */
function useMembers(): Record<string, Recipe[]> {
  const recipes = useData((s) => s.recipes)
  return useMemo(() => {
    const all = Object.values(recipes).sort((a, b) => b.createdAt - a.createdAt)
    const by: Record<string, Recipe[]> = { all, favorites: all.filter((r) => r.favorite) }
    for (const r of all) for (const c of r.collectionIds) (by[c] ??= []).push(r)
    return by
  }, [recipes])
}

function useSortedCollections(): Collection[] {
  const collections = useData((s) => s.collections)
  return useMemo(() => Object.values(collections).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt), [collections])
}

const IDEAS: { name: string; icon: string; color: string }[] = [
  { name: 'Weeknight', icon: 'Zap', color: '#f08a24' },
  { name: 'Baking', icon: 'Croissant', color: '#e7b416' },
  { name: 'Meal prep', icon: 'CookingPot', color: '#1f7a5a' },
  { name: 'Date night', icon: 'Wine', color: '#b4448f' },
  { name: 'Healthy', icon: 'Salad', color: '#5f9e3d' },
  { name: 'Family favourites', icon: 'Users', color: '#3a63c9' },
  { name: 'Desserts', icon: 'Cake', color: '#d64560' },
  { name: 'Soups', icon: 'Soup', color: '#2a8fa3' },
]

function createCookbook(name: string, color: string, icon: string): string {
  const st = useData.getState()
  const top = Math.max(-1, ...Object.values(st.collections).map((c) => c.order))
  const id = st.addCollection(name, color, icon)
  // addCollection uses the count as the order, which can collide after a delete: always put new ones last.
  if (useData.getState().collections[id]?.order !== top + 1) st.updateCollection(id, { order: top + 1 })
  return id
}

/** Deletes a cookbook (its recipes stay) with an Undo toast that restores it and its memberships. */
function deleteCookbook(c: Collection) {
  const st = useData.getState()
  const members = Object.values(st.recipes).filter((r) => r.collectionIds.includes(c.id)).map((r) => r.id)
  st.deleteCollection(c.id)
  buzz('warning')
  toast({
    text: `Deleted “${c.name}”`,
    icon: 'trash',
    action: {
      label: 'Undo',
      run: () => {
        const now = useData.getState()
        const recipes = { ...now.recipes }
        for (const id of members) {
          const r = recipes[id]
          if (r && !r.collectionIds.includes(c.id)) recipes[id] = { ...r, collectionIds: [...r.collectionIds, c.id] }
        }
        now.replaceAll({ ...dataOf(now), recipes, collections: { ...now.collections, [c.id]: c } })
      },
    },
  })
}

/** Long-press (and right-click) handlers for a pressable; `consume()` swallows the click that follows a long press. */
function useLongPress(onLong: () => void, ms = 460) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const cb = useRef(onLong)
  cb.current = onLong
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    origin.current = null
  }
  const fire = () => {
    clear()
    fired.current = true
    buzz('medium')
    cb.current()
  }
  return {
    handlers: {
      onPointerDown: (e: ReactPointerEvent) => {
        if (e.button !== 0) return
        fired.current = false
        origin.current = { x: e.clientX, y: e.clientY }
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(fire, ms)
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const o = origin.current
        if (o && Math.hypot(e.clientX - o.x, e.clientY - o.y) > 10) clear()
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerLeave: clear,
      onContextMenu: (e: ReactMouseEvent) => {
        e.preventDefault()
        if (!fired.current) fire()
      },
    },
    consume: () => {
      const f = fired.current
      fired.current = false
      return f
    },
  }
}

const volNo = (n: number) => String(n).padStart(2, '0')
const NONE: Recipe[] = []

// ---------------------------------------------------------------------------
// The volume: a glass slab with a lit spine, a holographic strip of its recipes, an etched icon
// ---------------------------------------------------------------------------

function VolumeFace({ book, recipes, label, sheen, sheenX }: {
  book: Book
  recipes: Recipe[]
  label: string
  /** 0..1, how much holographic sheen (the focused volume gets it) */
  sheen?: MotionValue<number> | number
  sheenX?: MotionValue<string> | string
}) {
  const picks = useMemo(() => recipes.filter((r) => r.image).slice(0, 3), [recipes])
  const n = picks.length
  return (
    <div className="vol" style={tint(book.color)}>
      <span className="vol-spine" />
      <div className="vol-window">
        {n > 0 ? (
          <div className={`vol-strip n${n}`}>
            {picks.map((r) => (
              <div key={r.id} className="vol-thumb">
                <RecipeImage image={r.image} color={r.imageColor} />
              </div>
            ))}
          </div>
        ) : (
          <div className="vol-window-empty">
            <BookIcon book={book} size={30} strokeWidth={1.5} />
          </div>
        )}
        <span className="vol-scan" />
      </div>
      <span className="vol-icon">
        <BookIcon book={book} size={15} strokeWidth={2.4} />
      </span>
      <div className="vol-meta">
        <span className="vol-no">{label}</span>
        <b className="vol-name">{book.name}</b>
        <span className="vol-count">{plural(recipes.length, 'recipe')}</span>
      </div>
      {sheen !== undefined && (
        <motion.span className="vol-sheen" style={{ opacity: sheen, x: sheenX ?? '0%' }} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The shelf: a snapping coverflow. The centred volume is in focus; neighbours recede.
// Scale/tilt/opacity follow the scroll position every frame (compositor-only transforms);
// blur is discrete, set only on the two nearest neighbours each side when the focus changes.
// ---------------------------------------------------------------------------

interface ShelfProps {
  books: Book[]
  members: Record<string, Recipe[]>
  labels: string[]
  onMenu: (b: Book) => void
  onNew: () => void
  revealId: string | null
  /** index of the centred volume; books.length means the empty "new volume" slot */
  onFocus: (i: number) => void
}

/*
  The shelf never re-renders while it scrolls: every volume derives its transforms from the scroll
  motion value, and its depth-of-field bucket is written straight to data-dof. Only the caption
  below (a sibling) re-renders when a different volume reaches the centre.
*/
const Shelf = memo(function Shelf({ books, members, labels, onMenu, onNew, revealId, onFocus }: ShelfProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const step = (w || 132) + 12
  const { scrollX } = useScroll({ container: ref })
  const focusRef = useRef(1)
  const [lifted, setLifted] = useState<string | null>(null)
  const count = books.length + 1 // + the "new volume" slot

  // Size volumes to the screen: about a third of the width.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setW(Math.round(Math.min(168, Math.max(118, el.clientWidth * 0.35))))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Open on "All recipes", with Favourites to the left and your cookbooks to the right.
  const started = useRef(false)
  useLayoutEffect(() => {
    if (started.current || !w || !ref.current) return
    started.current = true
    ref.current.scrollLeft = step
  }, [w, step])

  const onFocusRef = useRef(onFocus)
  onFocusRef.current = onFocus
  useMotionValueEvent(scrollX, 'change', (v) => {
    const i = Math.max(0, Math.min(count - 1, Math.round(v / step)))
    if (i !== focusRef.current) {
      focusRef.current = i
      onFocusRef.current(i)
      buzz('selection')
    }
  })

  // Glide to a volume that was just created.
  useEffect(() => {
    if (!revealId) return
    const i = books.findIndex((b) => b.id === revealId)
    if (i >= 0) setTimeout(() => ref.current?.scrollTo({ left: i * step, behavior: 'smooth' }), 120)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealId])

  // Stable handlers, so memoised volumes never re-render because of the shelf.
  const stepRef = useRef(step)
  stepRef.current = step
  const onMenuRef = useRef(onMenu)
  onMenuRef.current = onMenu
  const onNewRef = useRef(onNew)
  onNewRef.current = onNew
  const open = useCallback((b: Book | null, i: number) => {
    if (i !== focusRef.current) {
      buzz('selection')
      ref.current?.scrollTo({ left: i * stepRef.current, behavior: 'smooth' })
      return
    }
    if (!b) return onNewRef.current()
    buzz('light')
    setLifted(b.id)
    setTimeout(() => nav.push({ name: 'collection', id: b.id }), 170)
    setTimeout(() => setLifted(null), 900)
  }, [])
  const menu = useCallback((b: Book) => onMenuRef.current(b), [])

  return (
    <div className="arc-stage" style={{ '--vol-w': `${w || 132}px`, '--vol-h': `${Math.round((w || 132) * 1.42)}px` } as CSSProperties}>
      <div className="arc-spot" aria-hidden />
      <div className="arc-ledge" aria-hidden />
      <div className="arc-shelf scroll-x" ref={ref}>
        {books.map((b, i) => (
          <Volume
            key={b.id}
            book={b}
            recipes={members[b.id] ?? NONE}
            label={labels[i]}
            index={i}
            step={step}
            scrollX={scrollX}
            lifted={lifted === b.id}
            onOpen={open}
            onMenu={b.collection ? menu : undefined}
          />
        ))}
        <ShelfSlot index={books.length} step={step} scrollX={scrollX} onOpen={open} />
      </div>
    </div>
  )
})

/**
 * Per-item coverflow transforms from the shelf's scroll position (d = distance from centre in volumes).
 * Returns a ref for the item: its depth-of-field bucket (0 = in focus .. 3 = far) is set as data-dof
 * without a React render, so only the nearest neighbours carry blur and reflections.
 */
function useShelfMotion(scrollX: MotionValue<number>, index: number, step: number) {
  const ref = useRef<HTMLDivElement>(null)
  const d = useTransform(scrollX, (v) => (index * step - v) / step)
  const scale = useTransform(d, (x) => 1 - Math.min(Math.abs(x), 3) * 0.12)
  const rotateY = useTransform(d, (x) => Math.max(-38, Math.min(38, -x * 24)))
  const x = useTransform(d, (x) => -Math.max(-3, Math.min(3, x)) * step * 0.1)
  const opacity = useTransform(d, (x) => 1 - Math.min(Math.abs(x), 3) * 0.24)
  const zIndex = useTransform(d, (x) => 20 - Math.min(3, Math.round(Math.abs(x))))
  const sheen = useTransform(d, (x) => Math.max(0, 1 - Math.abs(x) * 1.8))
  const sheenX = useTransform(d, (x) => `${Math.max(-1, Math.min(1, x)) * 45}%`)
  const bucket = useRef(-1)
  const setDof = (x: number) => {
    const b = Math.min(3, Math.round(Math.abs(x)))
    if (b === bucket.current || !ref.current) return
    bucket.current = b
    ref.current.dataset.dof = String(b)
  }
  useMotionValueEvent(d, 'change', setDof)
  useLayoutEffect(() => {
    bucket.current = -1
    setDof(d.get())
  })
  const style = { scale, rotateY, x, opacity, zIndex, transformPerspective: 800 }
  return { ref, style, sheen, sheenX }
}

const Volume = memo(function Volume({ book, recipes, label, index, step, scrollX, lifted, onOpen, onMenu }: {
  book: Book
  recipes: Recipe[]
  label: string
  index: number
  step: number
  scrollX: MotionValue<number>
  lifted: boolean
  onOpen: (b: Book | null, i: number) => void
  onMenu?: (b: Book) => void
}) {
  const m = useShelfMotion(scrollX, index, step)
  const press = useLongPress(() => onMenu?.(book))
  return (
    <motion.div ref={m.ref} className="arc-vol" style={m.style}>
      <motion.button
        type="button"
        className="arc-vol-hit"
        aria-label={`${book.name}, ${plural(recipes.length, 'recipe')}`}
        initial={{ y: 40, opacity: 0 }}
        animate={lifted ? { y: -26, scale: 1.06, opacity: 1 } : { y: 0, scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 30, delay: lifted ? 0 : Math.min(index, 6) * 0.05 }}
        whileTap={{ scale: 0.96 }}
        {...(onMenu ? press.handlers : {})}
        onClick={() => {
          if (press.consume()) return
          onOpen(book, index)
        }}
      >
        <VolumeFace book={book} recipes={recipes} label={label} sheen={m.sheen} sheenX={m.sheenX} />
        <motion.span className="vol-lift" style={tint(book.color)} initial={false} animate={{ opacity: lifted ? 1 : 0 }} transition={{ duration: 0.2 }} />
      </motion.button>
    </motion.div>
  )
})

const ShelfSlot = memo(function ShelfSlot({ index, step, scrollX, onOpen }: {
  index: number
  step: number
  scrollX: MotionValue<number>
  onOpen: (b: Book | null, i: number) => void
}) {
  const m = useShelfMotion(scrollX, index, step)
  return (
    <motion.div ref={m.ref} className="arc-vol" style={m.style}>
      <motion.button type="button" className="arc-vol-hit arc-slot" whileTap={{ scale: 0.95 }} onClick={() => onOpen(null, index)} aria-label="New cookbook">
        <span className="arc-slot-plus">
          <Plus size={24} strokeWidth={2.2} />
        </span>
        <span>New volume</span>
      </motion.button>
    </motion.div>
  )
})

// ---------------------------------------------------------------------------
// Index: every cookbook as a compact glass tile, quick to scan, search and tap
// ---------------------------------------------------------------------------

function IndexRow({ book, count, label, index, onMenu, ref }: {
  book: Book
  count: number
  label: string
  index: number
  onMenu?: () => void
  ref?: Ref<HTMLDivElement>
}) {
  const press = useLongPress(() => onMenu?.())
  return (
    <motion.div
      ref={ref}
      layout="position"
      className="arc-row"
      style={tint(book.color)}
      initial={{ opacity: 0, x: -10 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20, transition: { duration: 0.16 } }}
      transition={{ delay: Math.min(index, 14) * 0.025, type: 'spring', stiffness: 420, damping: 34 }}
    >
      <motion.button
        type="button"
        className="arc-row-hit"
        whileTap={{ scale: 0.98 }}
        {...(onMenu ? press.handlers : {})}
        onClick={() => {
          if (press.consume()) return
          buzz('light')
          nav.push({ name: 'collection', id: book.id })
        }}
      >
        <span className="arc-chip">
          <BookIcon book={book} size={18} strokeWidth={2.2} />
        </span>
        <span className="arc-row-text">
          <i>{label}</i>
          <b>{book.name}</b>
        </span>
        <span className="arc-row-count">
          <b>{count}</b>
          <small>{count === 1 ? 'recipe' : 'recipes'}</small>
        </span>
      </motion.button>
      {onMenu ? (
        <button
          type="button"
          className="arc-row-more"
          aria-label={`Options for ${book.name}`}
          onClick={() => {
            buzz('light')
            onMenu()
          }}
        >
          <MoreHorizontal size={18} strokeWidth={2.4} />
        </button>
      ) : (
        <span className="arc-row-more" aria-hidden />
      )}
    </motion.div>
  )
}

function ShelfSection({ books, members, labels, onMenu, onNew, onEdit, revealId }: {
  books: Book[]
  members: Record<string, Recipe[]>
  labels: string[]
  onMenu: (b: Book) => void
  onNew: () => void
  onEdit: (id: string) => void
  revealId: string | null
}) {
  const [focus, setFocus] = useState(1)
  const focused: Book | null = books[focus] ?? null
  const focusedCount = focused ? (members[focused.id]?.length ?? 0) : 0
  return (
    <>
      <Shelf books={books} members={members} labels={labels} onMenu={onMenu} onNew={onNew} revealId={revealId} onFocus={setFocus} />
      <div className="arc-caption">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={focused?.id ?? '__slot'}
            className="arc-caption-text"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ type: 'spring', stiffness: 500, damping: 36 }}
          >
            <b>{focused ? focused.name : 'An empty shelf slot'}</b>
            <span>{focused ? plural(focusedCount, 'recipe') : 'Room for another cookbook'}</span>
          </motion.div>
        </AnimatePresence>
        <div className="arc-caption-actions">
          {focused?.collection && (
            <button
              type="button"
              className="icon-btn arc-round"
              aria-label={`Edit ${focused.name}`}
              onClick={() => {
                buzz('light')
                onEdit(focused.id)
              }}
            >
              <Pencil size={17} strokeWidth={2.4} />
            </button>
          )}
          <motion.button
            type="button"
            className="btn arc-open"
            whileTap={{ scale: 0.94 }}
            onClick={() => {
              if (!focused) return onNew()
              buzz('light')
              nav.push({ name: 'collection', id: focused.id })
            }}
          >
            {focused ? (
              <>
                Open <ArrowRight size={17} strokeWidth={2.6} />
              </>
            ) : (
              <>
                <Plus size={17} strokeWidth={2.6} /> New
              </>
            )}
          </motion.button>
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Cookbooks tab: The Archive
// ---------------------------------------------------------------------------

export function Cookbooks() {
  const cols = useSortedCollections()
  const members = useMembers()
  const total = members.all.length

  const [editor, setEditor] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [menu, setMenu] = useState<Collection | null>(null)
  const [confirm, setConfirm] = useState<Collection | null>(null)
  const [arrange, setArrange] = useState(false)
  const [reveal, setReveal] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const [compact, setCompact] = useState(false)
  useMotionValueEvent(scrollY, 'change', (v) => setCompact(v > 56))

  const books = useMemo(() => [FAVORITES, ALL, ...cols.map(bookOf)], [cols])
  const labels = useMemo(() => books.map((b, i) => (b.smart ? 'Smart' : `Vol ${volNo(i - 1)}`)), [books])
  const found = q ? books.filter((b) => b.name.toLowerCase().includes(q)) : books
  const editing = editor.id ? (cols.find((c) => c.id === editor.id) ?? null) : null
  const ideas = IDEAS.filter((i) => !cols.some((c) => c.name.toLowerCase() === i.name.toLowerCase())).slice(0, 6)
  const openNew = useCallback(() => {
    buzz('light')
    setEditor({ open: true, id: null })
  }, [])
  const openEdit = useCallback((id: string) => setEditor({ open: true, id }), [])
  const menuFor = useCallback((b: Book) => {
    if (b.collection) setMenu(b.collection)
  }, [])

  return (
    <div className="tab-scroll scroll-y cb" ref={scroller} data-tab-scroll="cookbooks">
      <div className="arc-sky" aria-hidden />
      <div className={`cb-bar ${compact ? 'show' : ''}`}>
        <span className="display">The Archive</span>
      </div>

      <header className="screen-pad cb-head">
        <div>
          <p className="cb-kicker">Your cookbooks</p>
          <h1 className="display cb-title">The Archive</h1>
          <p className="cb-sub">
            {plural(cols.length, 'volume')} · {plural(total, 'recipe')}
          </p>
        </div>
        <motion.button type="button" className="btn cb-new" whileTap={{ scale: 0.92 }} onClick={openNew}>
          <Plus size={18} strokeWidth={2.8} /> New
        </motion.button>
      </header>

      <ShelfSection books={books} members={members} labels={labels} onMenu={menuFor} onNew={openNew} onEdit={openEdit} revealId={reveal} />

      <div className="section-title arc-index-title">
        <h2>Index</h2>
        {cols.length > 1 && (
          <button
            type="button"
            className="link cb-arrange"
            onClick={() => {
              buzz('light')
              setArrange(true)
            }}
          >
            <ArrowUpDown size={15} strokeWidth={2.6} /> Arrange
          </button>
        )}
      </div>

      <div className="screen-pad arc-find-wrap">
        <label className="field arc-find">
          <Search size={18} strokeWidth={2.4} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a cookbook" type="search" enterKeyHint="search" />
          <AnimatePresence>
            {query && (
              <motion.button
                type="button"
                className="cb-clear"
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
        </label>
      </div>

      {found.length > 0 && (
        <div className="arc-index">
          <AnimatePresence mode="popLayout" initial={true}>
            {found.map((b, i) => (
              <IndexRow key={b.id} book={b} count={members[b.id]?.length ?? 0} label={labels[books.indexOf(b)]} index={i} onMenu={b.collection ? () => menuFor(b) : undefined} />
            ))}
          </AnimatePresence>
        </div>
      )}

      {q && found.length === 0 && (
        <div className="arc-nomatch">
          <p className="muted">No cookbook called “{query.trim()}”.</p>
          <motion.button
            type="button"
            className="btn btn-soft"
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              const color = COLLECTION_COLORS[cols.length % COLLECTION_COLORS.length]
              const id = createCookbook(query.trim().slice(0, 40), color, 'BookOpen')
              buzz('success')
              setQuery('')
              setReveal(id)
              toast({ text: `Created “${query.trim()}”`, icon: 'check', action: { label: 'Add recipes', run: () => nav.push({ name: 'collection', id }) } })
            }}
          >
            <Plus size={18} /> Create “{query.trim()}”
          </motion.button>
        </div>
      )}

      {cols.length === 0 && !q && (
        <motion.div className="arc-empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <div className="arc-empty-art">
            <BookMarked size={30} />
          </div>
          <h3 className="display">Start your archive</h3>
          <p className="muted">Shelve recipes your way: weeknight dinners, baking, Mum’s classics. Tap one to create it.</p>
          <div className="cb-ideas">
            {ideas.map((i) => (
              <motion.button
                key={i.name}
                type="button"
                className="chip arc-idea"
                style={tint(i.color)}
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  const id = createCookbook(i.name, i.color, i.icon)
                  buzz('success')
                  setReveal(id)
                }}
              >
                <CollectionIcon name={i.icon} size={14} strokeWidth={2.4} />
                {i.name}
              </motion.button>
            ))}
          </div>
        </motion.div>
      )}

      <Sheet
        open={!!menu}
        onClose={() => setMenu(null)}
        className="cb-sheet"
        title={
          menu ? (
            <span className="cb-menu-title">
              <span className="cb-menu-icon" style={tint(menu.color)}>
                <CollectionIcon name={menu.icon} size={16} strokeWidth={2.4} />
              </span>
              <span className="cb-menu-name">{menu.name}</span>
            </span>
          ) : null
        }
      >
        <div className="menu">
          <MenuRow
            icon={<Pencil size={20} />}
            label="Edit name, colour and icon"
            onClick={() => {
              const id = menu!.id
              setMenu(null)
              setEditor({ open: true, id })
            }}
          />
          <MenuRow
            icon={<Plus size={20} />}
            label="Open and add recipes"
            onClick={() => {
              const id = menu!.id
              setMenu(null)
              nav.push({ name: 'collection', id })
            }}
          />
          <MenuRow
            icon={<Trash2 size={20} />}
            label="Delete cookbook"
            danger
            onClick={() => {
              const c = menu!
              setMenu(null)
              setConfirm(c)
            }}
          />
        </div>
      </Sheet>

      <CookbookEditorSheet
        open={editor.open}
        collection={editing}
        label={editing ? labels[books.findIndex((b) => b.id === editing.id)] : `Vol ${volNo(cols.length + 1)}`}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onCreated={setReveal}
        onDelete={(c) => {
          setEditor((e) => ({ ...e, open: false }))
          setConfirm(c)
        }}
      />
      <DeleteCookbookSheet
        collection={confirm}
        count={confirm ? (members[confirm.id]?.length ?? 0) : 0}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm!
          setConfirm(null)
          deleteCookbook(c)
        }}
      />
      <ArrangeSheet open={arrange} onClose={() => setArrange(false)} cols={cols} members={members} />
    </div>
  )
}

function MenuRow({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      className={`menu-item ${danger ? 'danger' : ''}`}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <span className="menu-icon">{icon}</span>
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// New / edit cookbook
// ---------------------------------------------------------------------------

function CookbookEditorSheet({
  open, collection, label, onClose, onDelete, onCreated,
}: {
  open: boolean
  collection: Collection | null
  /** catalogue label shown on the preview, e.g. "Vol 03" */
  label: string
  onClose: () => void
  onDelete?: (c: Collection) => void
  onCreated?: (id: string) => void
}) {
  const collections = useData((s) => s.collections)
  const members = useMembers()
  const [name, setName] = useState('')
  const [color, setColor] = useState(COLLECTION_COLORS[0])
  const [icon, setIcon] = useState('BookOpen')
  const input = useRef<HTMLInputElement>(null)

  // Fill the form each time the sheet opens.
  useEffect(() => {
    if (!open) return
    if (collection) {
      setName(collection.name)
      setColor(collection.color)
      setIcon(collection.icon && COLLECTION_ICONS[collection.icon] ? collection.icon : 'BookOpen')
      return
    }
    const list = Object.values(collections)
    const used = new Set(list.map((c) => c.color.toLowerCase()))
    setName('')
    setColor(COLLECTION_COLORS.find((c) => !used.has(c)) ?? COLLECTION_COLORS[list.length % COLLECTION_COLORS.length])
    setIcon('BookOpen')
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 420)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const trimmed = name.trim()
  const isNew = !collection
  const ideas = IDEAS.filter((i) => !Object.values(collections).some((c) => c.name.toLowerCase() === i.name.toLowerCase()))
  const preview: Book = { id: collection?.id ?? '__new', name: trimmed || 'New cookbook', color, icon }
  const recipes = collection ? (members[collection.id] ?? []) : []

  const save = () => {
    if (!trimmed) return
    if (collection) {
      useData.getState().updateCollection(collection.id, { name: trimmed, color, icon })
      buzz('success')
      toast({ text: 'Cookbook saved', icon: 'check' }, 1800)
    } else {
      const id = createCookbook(trimmed, color, icon)
      buzz('success')
      onCreated?.(id)
      toast({ text: `Created “${trimmed}”`, icon: 'check', action: { label: 'Add recipes', run: () => nav.push({ name: 'collection', id }) } })
    }
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="full"
      className="cb-sheet"
      title={isNew ? 'New cookbook' : 'Edit cookbook'}
      action={
        <motion.button type="button" className="btn btn-primary cb-save" whileTap={{ scale: 0.94 }} disabled={!trimmed} onClick={save}>
          {isNew ? 'Create' : 'Save'}
        </motion.button>
      }
    >
      <div className="cb-ed">
        <div className="cb-ed-preview arc-stage-mini" aria-hidden style={tint(color)}>
          <motion.div
            key={icon}
            className="cb-ed-vol"
            initial={{ y: -10, rotateY: -14, scale: 0.97 }}
            animate={{ y: 0, rotateY: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 380, damping: 22 }}
            style={{ transformPerspective: 800 }}
          >
            <VolumeFace book={preview} recipes={recipes} label={label} sheen={0.85} sheenX="10%" />
          </motion.div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <label className="label" htmlFor="cb-name">Name</label>
          <div className="field cb-ed-field">
            <input
              id="cb-name"
              ref={input}
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Weeknight dinners"
              enterKeyHint="done"
              autoComplete="off"
            />
            {name && (
              <button type="button" className="cb-clear" aria-label="Clear name" onClick={() => setName('')}>
                <X size={14} strokeWidth={3} />
              </button>
            )}
          </div>
        </form>

        {isNew && !trimmed && ideas.length > 0 && (
          <div className="scroll-x cb-ed-ideas">
            {ideas.map((i) => (
              <button
                key={i.name}
                type="button"
                className="chip"
                onClick={() => {
                  buzz('selection')
                  setName(i.name)
                  setColor(i.color)
                  setIcon(i.icon)
                }}
              >
                {i.name}
              </button>
            ))}
          </div>
        )}

        <span className="label cb-ed-label">Colour</span>
        <div className="cb-swatches" role="radiogroup" aria-label="Colour">
          {COLLECTION_COLORS.map((c) => {
            const on = c === color
            return (
              <motion.button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={c}
                className="cb-swatch"
                style={{ background: c, color: inkOn(c) }}
                whileTap={{ scale: 0.85 }}
                onClick={() => {
                  buzz('selection')
                  setColor(c)
                }}
              >
                {on && (
                  <motion.span layoutId="cb-swatch-ring" className="cb-swatch-ring" style={{ borderColor: c }} transition={{ type: 'spring', stiffness: 600, damping: 38 }} />
                )}
                <AnimatePresence>
                  {on && (
                    <motion.span className="cb-swatch-check" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 700, damping: 24 }}>
                      <Check size={18} strokeWidth={3.2} />
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
            )
          })}
        </div>

        <span className="label cb-ed-label">Icon</span>
        <div className="cb-icons" role="radiogroup" aria-label="Icon">
          {Object.keys(COLLECTION_ICONS).map((k) => {
            const on = k === icon
            return (
              <motion.button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={k}
                className={`cb-icon ${on ? 'on' : ''}`}
                style={on ? { color: inkOn(color) } : undefined}
                whileTap={{ scale: 0.82 }}
                onClick={() => {
                  buzz('selection')
                  setIcon(k)
                }}
              >
                {on && <motion.span layoutId="cb-icon-pill" className="cb-icon-pill" style={{ background: color }} transition={{ type: 'spring', stiffness: 600, damping: 38 }} />}
                <CollectionIcon name={k} size={21} strokeWidth={on ? 2.4 : 2} />
              </motion.button>
            )
          })}
        </div>

        {collection && onDelete && (
          <button type="button" className="btn btn-ghost btn-block cb-ed-delete" onClick={() => onDelete(collection)}>
            <Trash2 size={18} /> Delete cookbook
          </button>
        )}
      </div>
    </Sheet>
  )
}

function DeleteCookbookSheet({
  collection, count, onClose, onConfirm,
}: {
  collection: Collection | null
  count: number
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Sheet open={!!collection} onClose={onClose} title="Delete cookbook?">
      {collection && (
        <div className="cb-del">
          <div className="cb-del-book">
            <span className="cb-menu-icon" style={tint(collection.color)}>
              <CollectionIcon name={collection.icon} size={18} strokeWidth={2.4} />
            </span>
            <b>{collection.name}</b>
          </div>
          <p className="muted">
            {count > 0
              ? `The ${plural(count, 'recipe')} in it stay in your library. Only the cookbook goes.`
              : 'It’s empty, so nothing else changes.'}
          </p>
          <motion.button type="button" className="btn btn-block cb-danger" whileTap={{ scale: 0.96 }} onClick={onConfirm}>
            <Trash2 size={18} /> Delete cookbook
          </motion.button>
          <button type="button" className="btn btn-soft btn-block" onClick={onClose}>
            Keep it
          </button>
        </div>
      )}
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// Arrange (drag to reorder)
// ---------------------------------------------------------------------------

function ArrangeSheet({ open, onClose, cols, members }: { open: boolean; onClose: () => void; cols: Collection[]; members: Record<string, Recipe[]> }) {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    if (open) setIds(cols.map((c) => c.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const byId = useMemo(() => Object.fromEntries(cols.map((c) => [c.id, c])), [cols])

  const done = () => {
    const { collections, updateCollection } = useData.getState()
    ids.forEach((id, i) => {
      if (collections[id] && collections[id].order !== i) updateCollection(id, { order: i })
    })
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={done}
      title="Arrange cookbooks"
      action={
        <button type="button" className="btn btn-ghost cb-done" onClick={done}>
          Done
        </button>
      }
    >
      <p className="faint cb-hint">Drag the handles to change the order.</p>
      <Reorder.Group axis="y" values={ids} onReorder={setIds} className="cb-reorder">
        {ids.map((id) =>
          byId[id] ? <ArrangeRow key={id} c={byId[id]} count={members[id]?.length ?? 0} /> : null,
        )}
      </Reorder.Group>
    </Sheet>
  )
}

function ArrangeRow({ c, count }: { c: Collection; count: number }) {
  const controls = useDragControls()
  return (
    <Reorder.Item
      value={c.id}
      dragListener={false}
      dragControls={controls}
      className="cb-rrow"
      whileDrag={{ scale: 1.03, boxShadow: 'var(--shadow-3)', zIndex: 2 }}
      onDragStart={() => buzz('selection')}
      onDragEnd={() => buzz('light')}
      transition={{ type: 'spring', stiffness: 600, damping: 40 }}
    >
      <span className="cb-menu-icon" style={tint(c.color)}>
        <CollectionIcon name={c.icon} size={18} strokeWidth={2.4} />
      </span>
      <span className="cb-rrow-text">
        <b>{c.name}</b>
        <span className="faint">{plural(count, 'recipe')}</span>
      </span>
      <span
        className="cb-grip"
        aria-label={`Drag to move ${c.name}`}
        onPointerDown={(e) => {
          e.preventDefault()
          controls.start(e)
        }}
      >
        <GripVertical size={20} />
      </span>
    </Reorder.Item>
  )
}

// ---------------------------------------------------------------------------
// Collection screen (pushed)
// ---------------------------------------------------------------------------

export function CollectionScreen({ id }: { id: string }) {
  const col = useData((s) => s.collections[id])
  // Keep showing the last known cookbook while the screen slides out after a delete.
  const last = useRef(col)
  if (col) last.current = col
  const c = col ?? last.current
  const cols = useSortedCollections()
  const book = id === 'favorites' ? FAVORITES : id === 'all' ? ALL : c ? bookOf(c) : null
  if (!book) {
    return (
      <div className="cbs-missing">
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} />
        </button>
        <div className="empty">
          <div className="art">
            <BookMarked size={36} />
          </div>
          <h3>This cookbook is gone</h3>
          <p>It may have been deleted. Your recipes are still in your library.</p>
        </div>
      </div>
    )
  }
  const n = cols.findIndex((x) => x.id === id)
  const label = book.smart ? 'Smart volume' : n >= 0 ? `Vol ${volNo(n + 1)}` : 'Cookbook'
  return <CollectionView book={book} label={label} />
}

function CollectionView({ book, label }: { book: Book; label: string }) {
  const members = useMembers()
  const recipes = members[book.id] ?? []
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query)
  const [sort, setSort] = useState<SortKey>('recent')
  const [sheet, setSheet] = useState<null | 'sort' | 'add' | 'edit'>(null)
  const [confirm, setConfirm] = useState<Collection | null>(null)

  const list = useMemo(() => (q.trim() ? searchRecipes(recipes, q) : sortRecipes(recipes, sort)), [recipes, q, sort])

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [96, 150], [0, 1])
  const headY = useTransform(scrollY, [0, 200], [0, 70])
  const headFade = useTransform(scrollY, [0, 130], [1, 0])
  const iconY = useTransform(scrollY, [0, 200], [0, 50])

  const isAll = book.id === 'all'
  const isFav = book.id === 'favorites'
  const sortLabel = SORTS.find((s) => s.id === sort)?.label ?? 'Sort'

  const openAdd = () => {
    buzz('light')
    if (isAll) useNav.getState().setAddOpen(true)
    else setSheet('add')
  }

  return (
    <>
      <div className="cbs-scroll scroll-y" ref={scroller} style={tint(book.color)}>
        <header className="cbs-band" style={tint(book.color)}>
          <span className="cbs-glow" aria-hidden />
          <motion.div className="cbs-band-text" style={{ y: headY, opacity: headFade }}>
            <motion.span
              className="cbs-kicker"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32, delay: 0.05 }}
            >
              <BookIcon book={book} size={13} strokeWidth={2.6} />
              {label}
            </motion.span>
            <motion.h1
              className="display cbs-title"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32, delay: 0.09 }}
            >
              {book.name}
            </motion.h1>
            <motion.p
              className="cbs-count"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32, delay: 0.13 }}
            >
              {plural(recipes.length, 'recipe')}
            </motion.p>
          </motion.div>
          <motion.div className="cbs-artifact" style={{ y: iconY }} aria-hidden>
            <motion.div
              initial={{ y: 60, rotateY: -50, opacity: 0 }}
              animate={{ y: 0, rotateY: -18, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 200, damping: 20, delay: 0.06 }}
              style={{ transformPerspective: 700 }}
            >
              <VolumeFace book={book} recipes={recipes} label={label} sheen={0.7} sheenX="-15%" />
            </motion.div>
          </motion.div>
        </header>

        <div className="cbs-body">
          {recipes.length > 6 && (
            <label className="field cbs-search">
              <Search size={18} strokeWidth={2.4} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${book.name}`}
                enterKeyHint="search"
                type="search"
              />
              <AnimatePresence>
                {query && (
                  <motion.button
                    type="button"
                    className="cb-clear"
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
            </label>
          )}

          {recipes.length > 0 && (
            <div className="cbs-tools">
              <motion.button type="button" className="btn btn-soft cbs-add" whileTap={{ scale: 0.95 }} onClick={openAdd}>
                <Plus size={18} strokeWidth={2.6} /> {isAll ? 'New recipe' : isFav ? 'Add favourites' : 'Add recipes'}
              </motion.button>
              {!q.trim() && (
                <button
                  type="button"
                  className="cbs-sort"
                  onClick={() => {
                    buzz('light')
                    setSheet('sort')
                  }}
                >
                  <ArrowDownUp size={16} strokeWidth={2.4} />
                  {sortLabel}
                </button>
              )}
            </div>
          )}

          {recipes.length === 0 ? (
            <motion.div className="empty cbs-empty" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
              <div className="art" style={isAll ? undefined : { background: `color-mix(in srgb, ${book.color} 16%, transparent)`, color: book.color }}>
                <BookIcon book={book} size={36} />
              </div>
              <h3>{isFav ? 'No favourites yet' : isAll ? 'No recipes yet' : 'Nothing in here yet'}</h3>
              <p>
                {isFav
                  ? 'Tap the heart on any recipe and it lands here.'
                  : isAll
                    ? 'Paste a link, snap a page or type one in.'
                    : 'Pick from the recipes you already have, or save new ones here from any recipe.'}
              </p>
              <motion.button type="button" className="btn btn-primary" whileTap={{ scale: 0.95 }} onClick={openAdd} style={{ marginTop: 6 }}>
                <Plus size={18} strokeWidth={2.6} /> {isAll ? 'Add a recipe' : isFav ? 'Choose favourites' : 'Add recipes'}
              </motion.button>
            </motion.div>
          ) : list.length === 0 ? (
            <div className="empty">
              <div className="art">
                <Search size={34} />
              </div>
              <h3>No matches</h3>
              <p>Nothing in {book.name} matches “{q.trim()}”.</p>
            </div>
          ) : (
            <div className="cbs-grid">
              {list.map((r, i) => (
                <RecipeCard key={r.id} recipe={r} origin={`col-${book.id}`} index={i} />
              ))}
            </div>
          )}
          <div style={{ height: 'calc(var(--safe-bottom) + 48px)' }} />
        </div>
      </div>

      <div className="cbs-bar" style={tint(book.color)}>
        <motion.div className="cbs-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn cbs-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="cbs-bar-title" style={{ opacity: barBg }}>
          {book.name}
        </motion.h2>
        {book.collection && (
          <button
            type="button"
            className="icon-btn cbs-btn"
            aria-label="Edit cookbook"
            onClick={() => {
              buzz('light')
              setSheet('edit')
            }}
          >
            <Pencil size={19} strokeWidth={2.4} />
          </button>
        )}
      </div>

      <Sheet open={sheet === 'sort'} onClose={() => setSheet(null)} title="Sort by">
        <div className="menu">
          {SORTS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`menu-item ${sort === s.id ? 'sel' : ''}`}
              onClick={() => {
                buzz('selection')
                setSort(s.id)
                setSheet(null)
              }}
            >
              <span className="menu-radio" />
              {s.label}
            </button>
          ))}
        </div>
      </Sheet>

      {!isAll && <AddRecipesSheet open={sheet === 'add'} onClose={() => setSheet(null)} book={book} />}

      {book.collection && (
        <>
          <CookbookEditorSheet
            open={sheet === 'edit'}
            collection={book.collection}
            label={label}
            onClose={() => setSheet(null)}
            onDelete={(c) => {
              setSheet(null)
              setConfirm(c)
            }}
          />
          <DeleteCookbookSheet
            collection={confirm}
            count={recipes.length}
            onClose={() => setConfirm(null)}
            onConfirm={() => {
              const c = confirm!
              setConfirm(null)
              nav.pop()
              deleteCookbook(c)
            }}
          />
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Add recipes to a cookbook (or to favourites)
// ---------------------------------------------------------------------------

function AddRecipesSheet({ open, onClose, book }: { open: boolean; onClose: () => void; book: Book }) {
  const recipesMap = useData((s) => s.recipes)
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query)
  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  const all = useMemo(() => Object.values(recipesMap).sort((a, b) => a.title.localeCompare(b.title)), [recipesMap])
  const shown = useMemo(() => (q.trim() ? searchRecipes(all, q) : all), [all, q])
  const isFav = book.id === 'favorites'
  const has = (r: Recipe) => (isFav ? r.favorite : r.collectionIds.includes(book.id))
  const count = all.filter(has).length
  const check = book.color
  const checkInk = inkOn(book.color)

  const toggle = (r: Recipe) => {
    buzz('selection')
    const st = useData.getState()
    if (isFav) st.toggleFavorite(r.id)
    else st.setRecipeCollections(r.id, has(r) ? r.collectionIds.filter((c) => c !== book.id) : [...r.collectionIds, book.id])
  }

  return (
    <Sheet open={open} onClose={onClose} size="full" title={isFav ? 'Choose favourites' : 'Add recipes'}>
      <div className="cbs-pick-head">
        <span className="cbs-pick-book">
          <span className="cb-menu-icon sm" style={tint(book.color)}>
            <BookIcon book={book} size={13} strokeWidth={2.6} />
          </span>
          {book.name}
        </span>
        <span className="faint cbs-pick-count">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.b key={count} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }}>
              {count}
            </motion.b>
          </AnimatePresence>{' '}
          selected
        </span>
      </div>
      {all.length > 5 && (
        <label className="field cbs-pick-search">
          <Search size={18} strokeWidth={2.4} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${all.length} recipes`} type="search" enterKeyHint="search" />
          {query && (
            <button type="button" className="cb-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={14} strokeWidth={3} />
            </button>
          )}
        </label>
      )}
      {all.length === 0 ? (
        <p className="faint cbs-pick-none">No recipes yet. Add one with the + button first.</p>
      ) : shown.length === 0 ? (
        <p className="faint cbs-pick-none">No recipes match “{q.trim()}”.</p>
      ) : (
        <ul className="cbs-pick">
          {shown.map((r) => {
            const on = has(r)
            const t = shortMinutes(totalMinutes(r))
            return (
              <li key={r.id}>
                <motion.button type="button" className={`cbs-pick-row ${on ? 'on' : ''}`} aria-pressed={on} whileTap={{ scale: 0.98 }} onClick={() => toggle(r)}>
                  <span className="cbs-pick-img">
                    <RecipeImage image={r.image} color={r.imageColor} />
                  </span>
                  <span className="cbs-pick-text">
                    <b>{r.title}</b>
                    <span className="faint">{[t, r.sourceName || r.cuisine].filter(Boolean).join(' · ') || ' '}</span>
                  </span>
                  <span className="cbs-pick-check" style={on ? { background: check, color: checkInk, boxShadow: 'none' } : undefined}>
                    <AnimatePresence initial={false}>
                      {on && (
                        <motion.span initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 650, damping: 22 }} style={{ display: 'grid' }}>
                          <Check size={16} strokeWidth={3.2} />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </span>
                </motion.button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="cbs-pick-foot">
        <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={onClose}>
          Done
        </motion.button>
      </div>
    </Sheet>
  )
}
