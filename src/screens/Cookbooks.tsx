import {
  AnimatePresence, motion, Reorder, useDragControls, useMotionValueEvent, useScroll, useTransform,
} from 'motion/react'
import {
  ArrowDownUp, ArrowLeft, ArrowUpDown, BookMarked, Check, GripVertical, Heart, LibraryBig, MoreHorizontal, Pencil, Plus,
  Search, Trash2, X,
} from 'lucide-react'
import {
  useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type ReactNode, type Ref,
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
// Model: user cookbooks plus two smart ones
// ---------------------------------------------------------------------------

interface Book {
  id: string
  name: string
  /** background colour (a hex, or a CSS variable for the theme-aware "All recipes") */
  color: string
  /** text/icon colour on top of `color` */
  fg: string
  icon?: string
  collection?: Collection
}

const FAV_COLOR = '#ef5130'
const FAVORITES: Book = { id: 'favorites', name: 'Favourites', color: FAV_COLOR, fg: '#fff' }
const ALL: Book = { id: 'all', name: 'All recipes', color: 'var(--ink)', fg: 'var(--bg)' }

function bookOf(c: Collection): Book {
  return { id: c.id, name: c.name, color: c.color, fg: inkOn(c.color), icon: c.icon, collection: c }
}

/** Readable text colour on a hex background: dark ink on light colours (mustard, orange), white otherwise. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const lum = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return lum > 0.3 ? '#1b1714' : '#fff'
}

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

// ---------------------------------------------------------------------------
// Cover + card
// ---------------------------------------------------------------------------

function Cover({ book, recipes, big }: { book: Book; recipes: Recipe[]; big?: boolean }) {
  const picks = useMemo(() => [...recipes.filter((r) => r.image), ...recipes.filter((r) => !r.image)].slice(0, 4), [recipes])
  const n = picks.length
  return (
    <div className="cb-cover" style={{ background: book.color, color: book.fg }}>
      {n === 0 ? (
        <div className="cb-cover-empty">
          <motion.span
            key={book.icon ?? book.id}
            initial={{ scale: 0.4, rotate: -25, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 520, damping: 18 }}
            style={{ display: 'grid' }}
          >
            <BookIcon book={book} size={big ? 52 : 40} strokeWidth={1.7} />
          </motion.span>
        </div>
      ) : (
        <>
          <div className={`cb-mosaic n${n}`}>
            {picks.map((r) => (
              <div key={r.id} className="cb-tile">
                <RecipeImage image={r.image} color={r.imageColor} />
              </div>
            ))}
          </div>
          <span className="cb-badge" style={{ background: book.color, color: book.fg }}>
            <BookIcon book={book} size={16} strokeWidth={2.4} />
          </span>
        </>
      )}
    </div>
  )
}

interface CardProps {
  book: Book
  recipes: Recipe[]
  index: number
  onMenu?: () => void
  ref?: Ref<HTMLDivElement>
}

function BookCard({ book, recipes, index, onMenu, ref }: CardProps) {
  const press = useLongPress(() => onMenu?.())
  return (
    <motion.div
      ref={ref}
      layout
      className="cb-card"
      initial={{ opacity: 0, y: 18, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.2 } }}
      transition={{ delay: Math.min(index, 12) * 0.04, type: 'spring', stiffness: 380, damping: 32, layout: { type: 'spring', stiffness: 500, damping: 40 } }}
    >
      <motion.button
        type="button"
        className="cb-hit"
        whileTap={{ scale: 0.955 }}
        transition={{ type: 'spring', stiffness: 600, damping: 30 }}
        {...(onMenu ? press.handlers : {})}
        onClick={() => {
          if (press.consume()) return
          buzz('light')
          nav.push({ name: 'collection', id: book.id })
        }}
      >
        <Cover book={book} recipes={recipes} />
        <div className="cb-text">
          <h3>{book.name}</h3>
          <p className="faint">{plural(recipes.length, 'recipe')}</p>
        </div>
      </motion.button>
      {onMenu && (
        <button
          type="button"
          className="cb-more"
          aria-label={`Options for ${book.name}`}
          onClick={() => {
            buzz('light')
            onMenu()
          }}
        >
          <span>
            <MoreHorizontal size={18} strokeWidth={2.6} />
          </span>
        </button>
      )}
    </motion.div>
  )
}

// ---------------------------------------------------------------------------
// Cookbooks tab
// ---------------------------------------------------------------------------

export function Cookbooks() {
  const cols = useSortedCollections()
  const members = useMembers()
  const total = members.all.length

  const [editor, setEditor] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [menu, setMenu] = useState<Collection | null>(null)
  const [confirm, setConfirm] = useState<Collection | null>(null)
  const [arrange, setArrange] = useState(false)

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const [compact, setCompact] = useState(false)
  useMotionValueEvent(scrollY, 'change', (v) => setCompact(v > 56))

  const editing = editor.id ? (cols.find((c) => c.id === editor.id) ?? null) : null
  const ideas = IDEAS.filter((i) => !cols.some((c) => c.name.toLowerCase() === i.name.toLowerCase())).slice(0, 6)

  const openNew = () => {
    buzz('light')
    setEditor({ open: true, id: null })
  }

  return (
    <div className="tab-scroll scroll-y cb" ref={scroller} data-tab-scroll="cookbooks">
      <div className={`cb-bar ${compact ? 'show' : ''}`}>
        <span className="display">Cookbooks</span>
      </div>

      <header className="screen-pad cb-head">
        <div>
          <p className="cb-kicker muted">Your collection</p>
          <h1 className="display cb-title">Cookbooks</h1>
          <p className="cb-sub faint">
            {plural(cols.length, 'cookbook')} · {plural(total, 'recipe')}
          </p>
        </div>
        <motion.button type="button" className="btn cb-new" whileTap={{ scale: 0.92 }} onClick={openNew}>
          <Plus size={18} strokeWidth={2.8} /> New
        </motion.button>
      </header>

      <div className="cb-grid cb-pinned">
        <BookCard book={FAVORITES} recipes={members.favorites} index={0} />
        <BookCard book={ALL} recipes={members.all} index={1} />
      </div>

      <div className="section-title">
        <h2>My cookbooks</h2>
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

      {cols.length === 0 ? (
        <motion.div className="empty cb-empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <div className="art">
            <BookMarked size={38} />
          </div>
          <h3>Make your first cookbook</h3>
          <p>Group recipes your way: weeknight dinners, baking, Mum’s classics.</p>
          <div className="cb-ideas">
            {ideas.map((i) => (
              <motion.button
                key={i.name}
                type="button"
                className="chip"
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  createCookbook(i.name, i.color, i.icon)
                  buzz('success')
                }}
              >
                <span className="cb-idea-dot" style={{ background: i.color, color: inkOn(i.color) }}>
                  <CollectionIcon name={i.icon} size={12} strokeWidth={2.6} />
                </span>
                {i.name}
              </motion.button>
            ))}
          </div>
          <button type="button" className="btn btn-primary" onClick={openNew} style={{ marginTop: 8 }}>
            <Plus size={18} /> New cookbook
          </button>
        </motion.div>
      ) : (
        <div className="cb-grid">
          <AnimatePresence mode="popLayout" initial={true}>
            {cols.map((c, i) => (
              <BookCard key={c.id} book={bookOf(c)} recipes={members[c.id] ?? []} index={i + 2} onMenu={() => setMenu(c)} />
            ))}
            <motion.button
              key="__new"
              layout
              type="button"
              className="cb-add"
              onClick={openNew}
              whileTap={{ scale: 0.95 }}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: Math.min(cols.length + 2, 12) * 0.04, layout: { type: 'spring', stiffness: 500, damping: 40 } }}
            >
              <span className="cb-add-box">
                <Plus size={26} strokeWidth={2.4} />
              </span>
              <span className="cb-add-label">New cookbook</span>
            </motion.button>
          </AnimatePresence>
        </div>
      )}

      <Sheet
        open={!!menu}
        onClose={() => setMenu(null)}
        title={
          menu ? (
            <span className="cb-menu-title">
              <span className="cb-menu-icon" style={{ background: menu.color, color: inkOn(menu.color) }}>
                <CollectionIcon name={menu.icon} size={16} strokeWidth={2.4} />
              </span>
              {menu.name}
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
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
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
  open, collection, onClose, onDelete,
}: {
  open: boolean
  collection: Collection | null
  onClose: () => void
  onDelete?: (c: Collection) => void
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
  const preview: Book = { id: collection?.id ?? '__new', name: trimmed || 'New cookbook', color, fg: inkOn(color), icon }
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
      toast({ text: `Created “${trimmed}”`, icon: 'check', action: { label: 'Add recipes', run: () => nav.push({ name: 'collection', id }) } })
    }
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="full"
      title={isNew ? 'New cookbook' : 'Edit cookbook'}
      action={
        <motion.button type="button" className="btn btn-primary cb-save" whileTap={{ scale: 0.94 }} disabled={!trimmed} onClick={save}>
          {isNew ? 'Create' : 'Save'}
        </motion.button>
      }
    >
      <div className="cb-ed">
        <div className="cb-ed-preview" aria-hidden>
          <motion.div className="cb-ed-card" layout>
            <Cover book={preview} recipes={recipes} big />
            <div className="cb-text">
              <h3 className={trimmed ? '' : 'faint'}>{preview.name}</h3>
              <p className="faint">{plural(recipes.length, 'recipe')}</p>
            </div>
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
            <span className="cb-menu-icon" style={{ background: collection.color, color: inkOn(collection.color) }}>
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
      <span className="cb-menu-icon" style={{ background: c.color, color: inkOn(c.color) }}>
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
  return <CollectionView book={book} />
}

function CollectionView({ book }: { book: Book }) {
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
  const iconY = useTransform(scrollY, [0, 200], [0, 40])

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
      <div className="cbs-scroll scroll-y" ref={scroller}>
        <header className="cbs-band" style={{ background: book.color, color: book.fg }}>
          <motion.div className="cbs-band-art" style={{ y: iconY }} aria-hidden>
            <motion.span
              initial={{ rotate: -40, scale: 0.5, opacity: 0 }}
              animate={{ rotate: -14, scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 260, damping: 18, delay: 0.08 }}
              style={{ display: 'grid' }}
            >
              <BookIcon book={book} size={168} strokeWidth={1.25} />
            </motion.span>
          </motion.div>
          <motion.div className="cbs-band-text" style={{ y: headY, opacity: headFade }}>
            <motion.span
              className="cbs-kicker"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32, delay: 0.05 }}
            >
              <BookIcon book={book} size={14} strokeWidth={2.6} />
              {isAll || isFav ? 'Smart cookbook' : 'Cookbook'}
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

      <div className="cbs-bar" style={{ color: book.fg }}>
        <motion.div className="cbs-bar-bg" style={{ opacity: barBg, background: book.color }} />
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
  const checkInk = book.fg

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
          <span className="cb-menu-icon sm" style={{ background: book.color, color: book.fg }}>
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
