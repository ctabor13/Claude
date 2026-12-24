import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'motion/react'
import { ArrowDownUp, ChefHat, Heart, LayoutGrid, ListChecks, MessageCircle, Plus, Rows3, Search, Settings2, X } from 'lucide-react'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { RecipeCard, useCardEnter } from '../components/RecipeCard'
import { SelectionBar } from '../components/SelectionBar'
import { LIBRARY, useSelection } from '../store/selection'
import { RecipeImage } from '../components/RecipeImage'
import { Sheet } from '../components/Sheet'
import { searchRecipes, SORTS, sortRecipes, type SortKey } from '../lib/search'
import { shortMinutes, totalMinutes } from '../lib/format'
import { todayKey } from '../lib/dates'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { firstName, useAccounts, useAuth } from '../lib/cloud'
import { AccountButton } from '../components/Accounts'
import { useUnreadTotal } from '../lib/cloud/social'
import { useHousehold } from '../lib/cloud/household'
import { SearchOnlineRow } from './DiscoverEntry'
import { OrganizeBanner } from '../components/OrganizeDoors'
import './Library.css'

type Filter = { kind: 'all' } | { kind: 'fav' } | { kind: 'quick' } | { kind: 'collection'; id: string } | { kind: 'tag'; tag: string }

function greeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Late night snack?'
  if (h < 11) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export function Library() {
  const recipesMap = useData((s) => s.recipes)
  const collections = useData((s) => s.collections)
  const plan = useData((s) => s.plan)
  const [query, setQuery] = useState('')
  const q = useDeferredValue(query)
  const [filter, setFilter] = useState<Filter>({ kind: 'all' })
  const [sort, setSort] = useState<SortKey>('recent')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [sortOpen, setSortOpen] = useState(false)
  const enter = useCardEnter()

  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)

  // A keyboard (a big screen, a laptop): "/" jumps to the search box from anywhere on the Recipes tab.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      const n = useNav.getState()
      if (n.tab !== 'recipes' || n.stack.length || n.addOpen || document.querySelector('.sheet-layer')) return
      e.preventDefault()
      scroller.current?.scrollTo({ top: 0, behavior: 'smooth' })
      search.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A tag tapped on a recipe page: show just that tag's recipes.
  const libraryTag = useNav((s) => s.libraryTag)
  useEffect(() => {
    if (!libraryTag) return
    setQuery('')
    setFilter({ kind: 'tag', tag: libraryTag })
    useNav.getState().clearLibraryTag()
    scroller.current?.scrollTo({ top: 0 })
  }, [libraryTag])
  const { scrollY } = useScroll({ container: scroller })
  const [compact, setCompact] = useState(false)
  useMotionValueEvent(scrollY, 'change', (v) => setCompact(v > 64))

  const all = useMemo(() => Object.values(recipesMap), [recipesMap])
  const cols = useMemo(() => Object.values(collections).sort((a, b) => a.order - b.order), [collections])

  const results = useMemo(() => {
    let list = all
    if (filter.kind === 'fav') list = list.filter((r) => r.favorite)
    else if (filter.kind === 'quick') list = list.filter((r) => (totalMinutes(r) ?? 999) <= 30)
    else if (filter.kind === 'collection') list = list.filter((r) => r.collectionIds.includes(filter.id))
    else if (filter.kind === 'tag') list = list.filter((r) => r.tags.includes(filter.tag))
    return q.trim() ? searchRecipes(list, q) : sortRecipes(list, sort)
  }, [all, filter, q, sort])

  // "Tonight": today's planned dinner (or the next meal planned today)
  const tonight = useMemo(() => {
    const t = todayKey()
    const order = { dinner: 0, lunch: 1, breakfast: 2, snack: 3 }
    const entry = plan
      .filter((p) => p.date === t && p.recipeId && recipesMap[p.recipeId])
      .sort((a, b) => order[a.slot] - order[b.slot])[0]
    return entry ? { entry, recipe: recipesMap[entry.recipeId!] } : null
  }, [plan, recipesMap])

  const favs = useMemo(() => all.filter((r) => r.favorite), [all])
  const browsing = !q.trim() && filter.kind === 'all'

  // The tag chip appears at the start of a snapping row, and snapping would keep the old chip in view: bring it in.
  const activeTag = filter.kind === 'tag' ? filter.tag : null
  useLayoutEffect(() => {
    if (activeTag) scroller.current?.querySelector('.lib-chips')?.scrollTo({ left: 0 })
  }, [activeTag])

  const chip = (key: string, label: string, f: Filter, dot?: string) => {
    const on = JSON.stringify(f) === JSON.stringify(filter)
    return (
      <button
        key={key}
        type="button"
        className={`chip ${on ? 'on' : ''}`}
        onClick={() => {
          buzz('selection')
          setFilter(on ? { kind: 'all' } : f)
        }}
      >
        {dot && <span className="dot" style={{ background: dot }} />}
        {label}
      </button>
    )
  }

  return (
    <div className="tab-scroll scroll-y lib" ref={scroller} data-tab-scroll="recipes">
      <div className={`lib-bar ${compact ? 'show' : ''}`}>
        <span className="display">Recipes</span>
      </div>

      <header className="screen-pad lib-head">
        <div className="lib-title-row">
          <div>
            <p className="kicker lib-greet">
              <Greeting />
            </p>
            <h1 className="display lib-title">What are we cooking?</h1>
          </div>
          <div className="lib-head-btns">
            <InboxButton />
            <button type="button" className="icon-btn lib-settings" aria-label="Settings" onClick={() => nav.push({ name: 'settings' })}>
              <Settings2 size={22} />
            </button>
            <AccountButton />
          </div>
        </div>

        <label className="field lib-search">
          <Search size={19} strokeWidth={2.4} />
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Escape clears the search first (then, with nothing typed, leaves the box)
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                setQuery('')
              }
            }}
            placeholder="Search recipes, ingredients, tags"
            enterKeyHint="search"
            type="search"
          />
          <AnimatePresence>
            {query && (
              <motion.button
                type="button"
                className="lib-clear"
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
      </header>

      <div className="scroll-x lib-chips">
        {filter.kind === 'tag' && chip('tag', '#' + filter.tag, filter)}
        {chip('fav', 'Favourites', { kind: 'fav' }, 'var(--heart)')}
        {chip('quick', 'Under 30 min', { kind: 'quick' })}
        {cols.map((c) => chip(c.id, c.name, { kind: 'collection', id: c.id }, c.color))}
      </div>

      {/* Tonight and Favourites: one after the other on a phone, side by side on a wide screen */}
      <div className={`lib-feature ${browsing && tonight && favs.length > 0 ? 'both' : ''}`}>
        {browsing && tonight && (
          <section>
            <div className="section-title">
              <h2>Tonight</h2>
              <button
                type="button"
                className="link"
                onClick={() => nav.push({ name: 'cook', id: tonight.recipe.id, servings: tonight.entry.servings ?? undefined })}
              >
                Start cooking
              </button>
            </div>
            <TonightCard id={tonight.recipe.id} slot={tonight.entry.slot} servings={tonight.entry.servings} />
          </section>
        )}

        {browsing && favs.length > 0 && (
          <section>
            <div className="section-title">
              <h2>Favourites</h2>
              <button type="button" className="link" onClick={() => setFilter({ kind: 'fav' })}>
                See all
              </button>
            </div>
            <div className="scroll-x lib-carousel">
              {favs.map((r, i) => (
                <div key={r.id} className="lib-carousel-item">
                  <RecipeCard recipe={r} origin="fav" index={i} enter={enter} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {browsing && <OrganizeBanner from="library" />}

      <section>
        <div className="section-title">
          <h2>{q.trim() ? `${results.length} result${results.length === 1 ? '' : 's'}` : filterTitle(filter, collections)}</h2>
          <div className="lib-tools">
            {results.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Select recipes"
                onClick={() => {
                  buzz('selection')
                  const sel = useSelection.getState()
                  if (sel.active && sel.scope === LIBRARY) sel.clear()
                  else sel.begin(LIBRARY)
                }}
              >
                <ListChecks size={19} />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label="Sort" onClick={() => setSortOpen(true)}>
              <ArrowDownUp size={19} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={view === 'grid' ? 'List view' : 'Grid view'}
              onClick={() => {
                buzz('selection')
                setView(view === 'grid' ? 'list' : 'grid')
              }}
            >
              {view === 'grid' ? <Rows3 size={19} /> : <LayoutGrid size={19} />}
            </button>
          </div>
        </div>

        {results.length === 0 ? (
          <EmptyResults none={all.length === 0} query={q.trim()} filter={filter} onClear={() => { setQuery(''); setFilter({ kind: 'all' }) }} />
        ) : view === 'grid' ? (
          <div className="lib-grid">
            {results.map((r, i) => (
              <RecipeCard key={r.id} recipe={r} origin="grid" index={i} enter={enter} selectable />
            ))}
          </div>
        ) : (
          <div className="lib-list">
            {results.map((r, i) => (
              <RecipeCard key={r.id} recipe={r} origin="grid" index={i} variant="row" enter={enter} selectable />
            ))}
          </div>
        )}
        {q.trim() && <SearchOnlineRow query={q.trim()} />}
      </section>
      <SelectionBar all={results.map((r) => r.id)} />

      <Sheet open={sortOpen} onClose={() => setSortOpen(false)} title="Sort by">
        <div className="menu">
          {SORTS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`menu-item ${sort === s.id ? 'sel' : ''}`}
              onClick={() => {
                buzz('selection')
                setSort(s.id)
                setSortOpen(false)
              }}
            >
              <span className="menu-radio" />
              {s.label}
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  )
}

/** "Good evening", and whose recipes these are when more than one person uses this device. */
function Greeting() {
  const who = useAccounts((r) => (r.accounts.length > 1 ? (r.accounts.find((a) => a.uid === r.active) ?? null) : null))
  const g = greeting()
  if (!who) return <>{g}</>
  // "Good evening, Karen"; "Late night snack, Karen?"
  return <>{g.endsWith('?') ? `${g.slice(0, -1)}, ${firstName(who)}?` : `${g}, ${firstName(who)}`}</>
}

/** Messages and recipes friends sent, with the unread count. Only in builds with accounts. */
function InboxButton() {
  const status = useAuth((s) => s.status)
  // unread messages, plus household invitations waiting for an answer
  const unread = useUnreadTotal() + useHousehold((s) => s.invites.length)
  if (status === 'disabled') return null
  const label = unread ? `Inbox, ${unread} unread` : 'Inbox'
  return (
    <button
      type="button"
      className="icon-btn lib-settings lib-inbox"
      aria-label={label}
      onClick={() => {
        buzz('light')
        nav.push({ name: 'inbox' })
      }}
    >
      <MessageCircle size={22} />
      <AnimatePresence>
        {unread > 0 && (
          <motion.span
            key="badge"
            className="so-badge lib-badge"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0, transition: { duration: 0.14 } }}
            transition={spring.pop}
          >
            <motion.span key={unread} initial={{ y: 6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring.pop}>
              {unread > 99 ? '99+' : unread}
            </motion.span>
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  )
}

/** What an empty list says depends on why it's empty: no recipes at all, a search, or a filter. */
function EmptyResults({ none, query, filter, onClear }: { none: boolean; query: string; filter: Filter; onClear: () => void }) {
  if (none) {
    return (
      <div className="empty">
        <div className="art">
          <ChefHat size={36} />
        </div>
        <h3>Your recipe box is empty</h3>
        <p>Save one from a link, paste a caption, or write down a family favourite.</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            buzz('medium')
            useNav.getState().setAddOpen(true)
          }}
        >
          <Plus size={18} strokeWidth={2.6} /> Add a recipe
        </button>
      </div>
    )
  }
  const [icon, title, body] = query
    ? [<Search size={36} key="i" />, `Nothing matches “${query}”`, 'Try another word: a dish, an ingredient or a tag.']
    : filter.kind === 'fav'
      ? [<Heart size={36} key="i" />, 'No favourites yet', 'Tap the heart on a recipe to keep it here.']
      : [<Search size={36} key="i" />, 'Nothing here yet', 'No recipes fit this filter.']
  return (
    <div className="empty">
      <div className="art">{icon}</div>
      <h3>{title}</h3>
      <p>{body}</p>
      {(query || filter.kind !== 'all') && (
        <button type="button" className="btn btn-soft" onClick={onClear}>
          Show all recipes
        </button>
      )}
    </div>
  )
}

function filterTitle(f: Filter, collections: Record<string, { name: string }>) {
  switch (f.kind) {
    case 'fav':
      return 'Favourites'
    case 'quick':
      return 'Under 30 minutes'
    case 'collection':
      return collections[f.id]?.name ?? 'Cookbook'
    case 'tag':
      return '#' + f.tag
    default:
      return 'All recipes'
  }
}

function TonightCard({ id, slot, servings }: { id: string; slot: string; servings?: number | null }) {
  const r = useData((s) => s.recipes[id])
  if (!r) return null
  const t = shortMinutes(totalMinutes(r))
  return (
    <div className="screen-pad" style={{ paddingTop: 0 }}>
      <motion.button
        type="button"
        className="tonight holo-ring"
        whileTap={{ scale: 0.97 }}
        onClick={() => {
          buzz('light')
          nav.openRecipe(r.id, 'tonight', servings)
        }}
      >
        <motion.div layoutId={`img-tonight-${r.id}`} data-origin={`img-tonight-${r.id}`} className="tonight-img" style={{ borderRadius: 20 }} transition={spring.morph}>
          <RecipeImage image={r.image} color={r.imageColor} eager />
        </motion.div>
        <div className="tonight-text">
          <span className="kicker tonight-kicker">{slot} · {t ?? 'any time'}</span>
          <h3 className="display">{r.title}</h3>
        </div>
      </motion.button>
    </div>
  )
}
