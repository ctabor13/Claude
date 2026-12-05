// Discover: search recipe sites online (lib/discover), open a result to read the whole recipe, save it to the box.
// One stack route: { name: 'discover', query? } is the search; { name: 'discover', open } is one result's preview.
// Loaded lazily (screens/DiscoverEntry.tsx). The preview is styled with the recipe page's own .d-* classes.
import { AnimatePresence, motion, useMotionValueEvent, useScroll, useTransform } from 'motion/react'
import {
  ArrowLeft, ArrowUpRight, BookmarkCheck, BookmarkPlus, Check, ChevronDown, CirclePlay, CloudOff, Cookie, Drumstick,
  ExternalLink, Globe, History, Leaf, LoaderCircle, Minus, Music2, Pin, RotateCw, Salad, Search, SearchX, Share2, Smartphone, Soup,
  Timer, Utensils, X,
} from 'lucide-react'
import { Fragment, memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Ingredient, Recipe } from '../types'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { openExternal } from '../lib/platform'
import { openRecipeBrowser } from '../lib/browser'
import { hostname, minutesLabel, plural, totalMinutes } from '../lib/format'
import { draftToRecipe, keepImageLocally } from '../lib/importRecipe'
import { fileNew } from '../lib/organize/autofile'
import { friendlyMessage, useAuth } from '../lib/cloud'
import { sendToPhone, sendToPhoneAvailable } from '../lib/cloud/links'
import type { ParsedRecipe } from '../lib/parse'
import {
  addRecent, appendMerged, appFetcher, cachedRecipe, cachedSearch, clearRecents, ELSEWHERE, getRecents, historyFor,
  isNative, loadRecipe, logOutcome, MEALDB_NAME, mergeResults, pendingStatuses, PreviewError, rememberSearch, searchLog,
  searchOnline, statusLabel, tally, WP_SITES, type DiscoverResult, type Elsewhere, type PreviewProblem,
  type SearchLogEntry, type SourceState, type SourceStatus,
} from '../lib/discover'
import { canonicalUrl } from '../lib/discover/merge'
import { RecipeImage } from '../components/RecipeImage'
import { useCardEnter, type CardEnter } from '../components/RecipeCard'
import { IngredientRow } from './RecipeDetail'
import './RecipeDetail.css'
import './Discover.css'

export default function Discover({ query, open }: { query?: string; open?: DiscoverResult }) {
  return open ? <Preview result={open} /> : <SearchScreen initial={query} />
}

/** Recipes in my box by their page, so results I already saved say so. */
function useSavedPages(): Map<string, string> {
  const recipes = useData((s) => s.recipes)
  return useMemo(() => {
    const m = new Map<string, string>()
    for (const r of Object.values(recipes)) if (r.sourceUrl) m.set(canonicalUrl(r.sourceUrl), r.id)
    return m
  }, [recipes])
}

function savedIdFor(recipes: Record<string, Recipe>, key: string): string | null {
  for (const r of Object.values(recipes)) if (r.sourceUrl && canonicalUrl(r.sourceUrl) === key) return r.id
  return null
}

/** A recipe's own page: in the in-app recipe browser (scan + import there), else outside the app. */
function openOriginal(url: string) {
  if (!openRecipeBrowser(url)) openOutside(url)
}

function openOutside(url: string) {
  buzz('light')
  if (!openExternal(url)) toast({ text: 'Couldn’t open that link here.', icon: 'info' })
}

/* =================================================================== search */

const IDEAS: { q: string; icon: ReactNode }[] = [
  { q: 'chicken thighs', icon: <Drumstick size={16} strokeWidth={2.3} /> },
  { q: 'vegan', icon: <Leaf size={16} strokeWidth={2.3} /> },
  { q: '30 minute dinner', icon: <Timer size={16} strokeWidth={2.3} /> },
  { q: 'cookies', icon: <Cookie size={16} strokeWidth={2.3} /> },
  { q: 'soup', icon: <Soup size={16} strokeWidth={2.3} /> },
  { q: 'salad', icon: <Salad size={16} strokeWidth={2.3} /> },
]

type View =
  | { s: 'idle' }
  | { s: 'loading' }
  | { s: 'results'; results: DiscoverResult[]; more: boolean }
  | { s: 'empty' }
  | { s: 'offline' }
  | { s: 'blocked' }
  | { s: 'failed' }

/**
 * Results appear once ~1.4 s have passed and half the sites have answered (or 3 s, or every site has), then grow: the
 * first look is ranked across most sites rather than the quickest two.
 */
const REVEAL_MS = 1400
const REVEAL_LATEST_MS = 3000
/** Results at the top that stay put when more arrive (the first row), until the list is scrolled (then all of them). */
const FIRST_ROW = 2

interface Search {
  view: View
  /** how each site is doing in this search (for Search details) */
  statuses: SourceStatus[]
}

function useSearch(q: string, attempt: number, scroller: RefObject<HTMLDivElement | null>): Search {
  const corsProxy = useData((s) => s.settings.corsProxy)
  const [search, setSearch] = useState<Search>(() => fromCache(q) ?? fresh(q))
  useEffect(() => {
    if (!q) {
      setSearch(fresh(q))
      return
    }
    const cached = fromCache(q)
    if (cached) {
      setSearch(cached)
      return
    }
    if (navigator.onLine === false) {
      setSearch({ view: { s: 'offline' }, statuses: [] })
      return
    }
    let live = true
    let shown: DiscoverResult[] | null = null
    let lists: DiscoverResult[][] = []
    let statuses = pendingStatuses()
    let waiting = true
    let halfIn = false
    const started = Date.now()
    setSearch(fresh(q))
    // What's on screen stays put: the first row while the page is at the top, all of it once scrolled.
    const keep = (list: DiscoverResult[]) => ((scroller.current?.scrollTop ?? 0) > 40 ? list.length : FIRST_ROW)
    const show = (more: boolean) => {
      const next = shown ? appendMerged(shown, lists, q, keep(shown)) : mergeResults(lists, q)
      if (next.length && next !== shown) {
        shown = next
        setSearch({ view: { s: 'results', results: next, more }, statuses })
      } else setSearch((cur) => ({ ...cur, statuses }))
    }
    const reveal = () => {
      waiting = false
      if (live) show(true)
    }
    let timer = setTimeout(function tick() {
      if (halfIn || Date.now() - started >= REVEAL_LATEST_MS) reveal()
      else timer = setTimeout(tick, 200)
    }, REVEAL_MS)
    void searchOnline(q, { fetchText: appFetcher(corsProxy) }, (p) => {
      lists = p.lists
      statuses = p.statuses
      halfIn = p.done * 2 >= p.total
      if (!live) return
      if (waiting) setSearch((cur) => ({ ...cur, statuses }))
      else show(p.done < p.total)
    }).then((out) => {
      clearTimeout(timer)
      if (!live) return
      rememberSearch(out)
      logOutcome(out)
      lists = out.lists
      statuses = out.statuses
      let view: View
      if (out.results.length) view = { s: 'results', results: shown ? appendMerged(shown, lists, q, keep(shown)) : out.results, more: false }
      else if (navigator.onLine === false) view = { s: 'offline' }
      else if (out.answered > 0) view = { s: 'empty' }
      // Nothing answered at all: in a browser that is CORS; in the app, the network.
      else view = { s: isNative || corsProxy?.trim() ? 'failed' : 'blocked' }
      setSearch({ view, statuses })
      if (out.answered > 0 && !out.results.length) buzz('warning')
    })
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, attempt, corsProxy, scroller])
  return search
}

function fresh(q: string): Search {
  return q ? { view: { s: 'loading' }, statuses: pendingStatuses() } : { view: { s: 'idle' }, statuses: [] }
}

function fromCache(q: string): Search | null {
  const hit = q ? cachedSearch(q) : undefined
  if (!hit) return null
  return { view: hit.results.length ? { s: 'results', results: hit.results, more: false } : { s: 'empty' }, statuses: hit.statuses }
}

function SearchScreen({ initial }: { initial?: string }) {
  const [text, setText] = useState(initial ?? '')
  const [q, setQ] = useState(() => initial?.trim() ?? '')
  const [attempt, setAttempt] = useState(0)
  // A search that came with the screen (from the Library) goes in the recents too.
  const [recents, setRecents] = useState(() => (initial?.trim() ? addRecent(initial) : getRecents()))
  const input = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const { view, statuses } = useSearch(q, attempt, scroller)
  const top = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  useMotionValueEvent(scrollY, 'change', (v) => top.current?.classList.toggle('solid', v > 8))

  // Opened to search (the + sheet): the keyboard comes up once the screen has slid in.
  useEffect(() => {
    if (initial?.trim()) return
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 380)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Back online after an offline search: try again by itself.
  useEffect(() => {
    if (view.s !== 'offline' && view.s !== 'failed') return
    const again = () => setAttempt((n) => n + 1)
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [view.s])

  const submit = (value: string) => {
    const s = value.trim().replace(/\s+/g, ' ')
    if (!s) {
      input.current?.focus()
      return
    }
    buzz('light')
    setText(s)
    if (s === q) setAttempt((n) => n + 1)
    setQ(s)
    setRecents(addRecent(s))
    input.current?.blur()
    scroller.current?.scrollTo({ top: 0 })
  }

  const clear = () => {
    buzz('selection')
    setText('')
    setQ('')
    scroller.current?.scrollTo({ top: 0 })
    input.current?.focus()
  }

  return (
    <div className="dsc scroll-y" ref={scroller}>
      <div className="dsc-top" ref={top}>
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <form
          className="dsc-form"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            submit(text)
          }}
        >
          <label className="field dsc-field">
            <Search size={19} strokeWidth={2.4} />
            <input
              ref={input}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Search recipes online"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="on"
              aria-label="Search recipes online"
            />
            <AnimatePresence>
              {text && (
                <motion.button
                  type="button"
                  className="dsc-clear"
                  aria-label="Clear search"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0 }}
                  transition={spring.pop}
                  onClick={clear}
                >
                  <X size={14} strokeWidth={3} />
                </motion.button>
              )}
            </AnimatePresence>
          </label>
        </form>
      </div>

      {view.s === 'idle' ? (
        <Home recents={recents} onSearch={submit} onClearRecents={() => setRecents(clearRecents())} />
      ) : (
        <Found key={q} q={q} view={view} statuses={statuses} onRetry={() => setAttempt((n) => n + 1)} onSearch={submit} />
      )}
    </div>
  )
}

/* -------------------------------------------------------------------- home */

function Home({ recents, onSearch, onClearRecents }: { recents: string[]; onSearch: (q: string) => void; onClearRecents: () => void }) {
  return (
    <div className="dsc-home enter-fade">
      <header className="dsc-hero">
        <p className="kicker">Discover</p>
        <h1 className="display dsc-title">Find your next favourite recipe</h1>
        <p className="muted dsc-sub">
          Search {WP_SITES.length} food blogs and {MEALDB_NAME} at once, then save the ones you love.
        </p>
      </header>

      {recents.length > 0 && (
        <section>
          <div className="section-title">
            <h2>Recent</h2>
            <button
              type="button"
              className="link"
              onClick={() => {
                buzz('selection')
                onClearRecents()
              }}
            >
              Clear
            </button>
          </div>
          <div className="dsc-chips">
            {recents.map((r) => (
              <button key={r} type="button" className="chip" onClick={() => onSearch(r)}>
                <History size={15} strokeWidth={2.4} className="dsc-chip-icon" />
                {r}
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="section-title">
          <h2>Ideas</h2>
        </div>
        <div className="dsc-chips">
          {IDEAS.map((i) => (
            <button key={i.q} type="button" className="chip" onClick={() => onSearch(i.q)}>
              <span className="dsc-chip-icon">{i.icon}</span>
              {i.q}
            </button>
          ))}
        </div>
      </section>

      <WhereWeLook />

      <ShareTip />
    </div>
  )
}

function ShareTip() {
  return (
    <p className="dsc-tip">
      <Share2 size={15} strokeWidth={2.4} />
      <span>Found one on TikTok, YouTube or a website? Tap Share, then Igloo Eats, and it’s imported.</span>
    </p>
  )
}

/* ------------------------------------------- where we look, search details */

/** The sites searched; after a search, how each one did (so a screenshot shows which sites work on this phone). */
function WhereWeLook() {
  const [log] = useState(searchLog)
  const last = log[0]
  return (
    <section className="dsc-where">
      <div className="dsc-where-head">
        <p className="kicker">Where we look</p>
        {last && (
          <p className="dsc-where-when faint">
            Last search: <q>{last.query}</q>
          </p>
        )}
      </div>
      {last ? (
        <>
          <Tally statuses={last.statuses} ms={last.ms} />
          <SourceList statuses={last.statuses} earlier={log.slice(1)} />
        </>
      ) : (
        <p className="dsc-where-list">
          {[...WP_SITES.map((s) => s.name), MEALDB_NAME].map((n, i, all) => (
            <Fragment key={n}>
              <span className="nowrap">{n}</span>
              {i < all.length - 1 ? <span className="dsc-dot" aria-hidden> · </span> : null}
            </Fragment>
          ))}
        </p>
      )}
    </section>
  )
}

/** This search's sites, folded under its summary until asked for (the "Search details" link opens it). */
function SearchDetails({ ref, statuses, open, onToggle }: { ref: RefObject<HTMLElement | null>; statuses: SourceStatus[]; open: boolean; onToggle: () => void }) {
  const t = tally(statuses)
  // Earlier searches for the history dots: everything logged except this search (logged once it finishes).
  const earlier = searchLog().filter((e) => e.statuses !== statuses)
  return (
    <section ref={ref} className={`dsc-where dsc-details${open ? ' open' : ''}`}>
      <button type="button" className="dsc-details-head" aria-expanded={open} onClick={onToggle}>
        <span className="kicker">Search details</span>
        <span className="dsc-details-sum faint">
          {t.pending ? `Waiting for ${t.pending} of ${statuses.length}` : `${t.answered} of ${statuses.length} sites answered`}
        </span>
        <ChevronDown size={18} strokeWidth={2.4} className="dsc-details-chev" />
      </button>
      {open && (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
          <Tally statuses={statuses} />
          <SourceList statuses={statuses} earlier={earlier} />
        </motion.div>
      )}
    </section>
  )
}

const MARK: Record<SourceState, ReactNode> = {
  pending: <LoaderCircle size={11} strokeWidth={3.2} className="dsc-spin" />,
  found: <Check size={11} strokeWidth={3.6} />,
  none: <Minus size={11} strokeWidth={3.6} />,
  blocked: <X size={11} strokeWidth={3.6} />,
  slow: <X size={11} strokeWidth={3.6} />,
  unreachable: <X size={11} strokeWidth={3.6} />,
}

/** The small print under a site: why it failed, what was left out, or how it answered. */
function noteFor(s: SourceStatus): string | undefined {
  if (s.state === 'pending') return undefined
  if (s.state !== 'found' && s.state !== 'none') return s.detail
  const parts: string[] = []
  if (s.hidden) parts.push(`${s.hidden} off-topic hidden`)
  if (s.detail) parts.push(s.detail)
  if (s.ms && s.ms >= 3000) parts.push(`answered in ${(s.ms / 1000).toFixed(1)} s`)
  return parts.join(' · ') || undefined
}

function SourceList({ statuses, earlier }: { statuses: SourceStatus[]; earlier: SearchLogEntry[] }) {
  const dots = earlier.length > 0
  return (
    <>
      <ul className={`dsc-srcs${dots ? ' has-dots' : ''}`}>
        {statuses.map((s) => {
          const note = noteFor(s)
          return (
            <li key={s.id} className={`dsc-src is-${s.state}`}>
              <span className="dsc-src-mark" aria-hidden>
                {MARK[s.state]}
              </span>
              <span className="dsc-src-name">{s.name}</span>
              <span className="dsc-src-state">{statusLabel(s)}</span>
              {dots && <HistoryDots states={historyFor(s.id, earlier).slice(0, 4)} />}
              {note && <span className="dsc-src-note">{note}</span>}
            </li>
          )
        })}
      </ul>
      <p className="dsc-srcs-legend faint">
        Blocked: the site refused or sent a bot check. Too slow: no answer in 8 s.
        {dots ? ' Dots: the same site in your earlier searches, newest first.' : ''}
      </p>
    </>
  )
}

function HistoryDots({ states }: { states: SourceState[] }) {
  return (
    <span className="dsc-src-dots" role="img" aria-label={`Earlier searches: ${states.map((st) => STATE_WORD[st]).join(', ')}`}>
      {states.map((st, i) => (
        <i key={i} className={`is-${st}`} />
      ))}
    </span>
  )
}

const STATE_WORD: Record<SourceState, string> = {
  pending: 'waiting',
  found: 'found some',
  none: 'found none',
  blocked: 'blocked',
  slow: 'too slow',
  unreachable: 'not reachable',
}

function Tally({ statuses, ms }: { statuses: SourceStatus[]; ms?: number }) {
  const t = tally(statuses)
  const items: [SourceState, number, string][] = [
    ['found', t.answered, 'answered'],
    ['blocked', t.blocked, 'blocked'],
    ['slow', t.slow, 'too slow'],
    ['unreachable', t.unreachable, 'not reachable'],
    ['pending', t.pending, 'waiting'],
  ]
  return (
    <p className="dsc-tally">
      {items
        .filter(([, n]) => n > 0)
        .map(([st, n, label]) => (
          <span key={st} className={`dsc-tally-item is-${st}`}>
            <i aria-hidden />
            {n} {label}
          </span>
        ))}
      {ms ? <span className="dsc-tally-time faint">{(ms / 1000).toFixed(1)} s</span> : null}
    </p>
  )
}

/* ----------------------------------------------------------------- results */

function Found({ q, view, statuses, onRetry, onSearch }: { q: string; view: View; statuses: SourceStatus[]; onRetry: () => void; onSearch: (q: string) => void }) {
  // Search details: open by itself when nothing came back (that's when it matters), and on the link's tap.
  const [details, setDetails] = useState<boolean | null>(null)
  const panel = useRef<HTMLElement>(null)
  const nothing = view.s === 'empty' || view.s === 'failed' || view.s === 'blocked'
  const open = details ?? nothing
  const showDetails = () => {
    buzz('selection')
    setDetails(true)
    requestAnimationFrame(() => panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  return (
    <div className="dsc-found">
      {view.s === 'loading' && <Skeleton />}
      {view.s === 'results' && <Results q={q} results={view.results} more={view.more} onDetails={showDetails} />}
      {view.s === 'empty' && (
        <State icon={<SearchX size={34} />} title={`No recipes found for “${q}”`}>
          <p>Try fewer words, or one main ingredient. Or look further afield below.</p>
          <div className="dsc-chips dsc-chips-center">
            {IDEAS.slice(0, 4)
              .filter((i) => i.q !== q)
              .map((i) => (
                <button key={i.q} type="button" className="chip" onClick={() => onSearch(i.q)}>
                  <span className="dsc-chip-icon">{i.icon}</span>
                  {i.q}
                </button>
              ))}
          </div>
        </State>
      )}
      {view.s === 'offline' && (
        <State icon={<CloudOff size={34} />} title="You’re offline">
          <p>Connect to the internet and we’ll search straight away.</p>
          <button type="button" className="btn btn-soft" onClick={onRetry}>
            <RotateCw size={17} strokeWidth={2.4} /> Try again
          </button>
        </State>
      )}
      {view.s === 'failed' && (
        <State icon={<CloudOff size={34} />} title="Couldn’t reach the recipe sites">
          <p>Check your connection and try again in a moment.</p>
          <button type="button" className="btn btn-soft" onClick={onRetry}>
            <RotateCw size={17} strokeWidth={2.4} /> Try again
          </button>
        </State>
      )}
      {view.s === 'blocked' && (
        <State icon={<Globe size={34} />} title="Results show in the Android app">
          <p>Browsers don’t let web apps read other sites, so online search works in the Igloo Eats app. Here, search one of these instead.</p>
        </State>
      )}
      {view.s !== 'loading' && view.s !== 'offline' && statuses.length > 0 && (
        <SearchDetails ref={panel} statuses={statuses} open={open} onToggle={() => setDetails(!open)} />
      )}
      <ElsewhereSection q={q} />
    </div>
  )
}

function State({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <motion.div className="empty dsc-state" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
      <div className="art">{icon}</div>
      <h3>{title}</h3>
      {children}
    </motion.div>
  )
}

function Skeleton() {
  return (
    <div role="status" aria-live="polite">
      <div className="section-title dsc-head">
        <h2 className="dsc-looking">
          <LoaderCircle size={17} strokeWidth={2.6} className="dsc-spin" /> Searching {WP_SITES.length + 1} sites…
        </h2>
      </div>
      <div className="dsc-grid" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="dsc-skel" style={{ '--i': i } as CSSProperties}>
            <div className="dsc-skel-img dsc-shimmer" />
            <span className="dsc-shimmer" style={{ width: '88%' }} />
            <span className="dsc-shimmer" style={{ width: '52%' }} />
          </div>
        ))}
      </div>
    </div>
  )
}

function Results({ q, results, more, onDetails }: { q: string; results: DiscoverResult[]; more: boolean; onDetails: () => void }) {
  const enter = useCardEnter()
  const saved = useSavedPages()
  const sites = new Set(results.map((r) => r.site)).size
  return (
    <>
      <div className="section-title dsc-head">
        <h2>
          Recipes for <q>{q}</q>
        </h2>
        <span className="faint dsc-count">{results.length}</span>
      </div>
      <p className="dsc-meta faint">
        From {sites} {sites === 1 ? 'site' : 'sites'}
        <span aria-hidden> · </span>
        <button type="button" className="dsc-meta-link" onClick={onDetails}>
          Search details
        </button>
      </p>
      <div className="dsc-grid">
        {results.map((r, i) => (
          <ResultCard key={r.key} r={r} index={i} enter={enter} saved={saved.has(r.key)} />
        ))}
      </div>
      <AnimatePresence>
        {more && (
          <motion.p className="dsc-more faint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <LoaderCircle size={15} strokeWidth={2.6} className="dsc-spin" /> Still hearing back from a few sites…
          </motion.p>
        )}
      </AnimatePresence>
    </>
  )
}

/** A stable colour per site, for its little monogram. */
function siteHue(site: string): number {
  let h = 0
  for (const ch of site) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

const ResultCard = memo(function ResultCard({ r, index, enter, saved }: { r: DiscoverResult; index: number; enter: CardEnter; saved: boolean }) {
  const [cls] = useState(() => (enter === 'fade' ? 'enter-fade' : index < 10 ? 'enter-stagger' : ''))
  return (
    <div className={`rcard dsc-card ${cls}`} style={cls === 'enter-stagger' ? ({ '--i': index } as CSSProperties) : undefined}>
      <button
        type="button"
        className="rcard-hit press"
        onClick={() => {
          buzz('light')
          nav.push({ name: 'discover', open: r })
        }}
      >
        <div className="rcard-img" style={{ borderRadius: 19 }}>
          <RecipeImage image={r.image} alt="" />
        </div>
        {saved && (
          <span className="dsc-saved">
            <Check size={12} strokeWidth={3.2} /> Saved
          </span>
        )}
        <div className="rcard-text">
          <h3>{r.title}</h3>
          <p className="faint dsc-site">
            <span className="dsc-mono" style={{ '--h': siteHue(r.site) } as CSSProperties} aria-hidden>
              {r.siteName.replace(/^the\s+/i, '').charAt(0)}
            </span>
            {r.siteName}
          </p>
        </div>
      </button>
    </div>
  )
})

const ELSEWHERE_ICONS: Record<Elsewhere['id'], ReactNode> = {
  google: <Search size={16} strokeWidth={2.4} />,
  youtube: <CirclePlay size={16} strokeWidth={2.4} />,
  tiktok: <Music2 size={16} strokeWidth={2.4} />,
  pinterest: <Pin size={16} strokeWidth={2.4} />,
  allrecipes: <Utensils size={16} strokeWidth={2.4} />,
}

/**
 * A "Search elsewhere" chip's tap: the site's search, outside the app for now. The one place to change when these open
 * in the in-app recipe browser instead (openRecipeBrowser(url)).
 */
/** Web pages (Google, Pinterest, Allrecipes) open in the in-app recipe browser, with its Import button; video apps
 *  (YouTube, TikTok) open in their own apps, and come back through Share -> Igloo Eats. */
function openElsewhere(e: Elsewhere, q: string) {
  if (e.id === 'youtube' || e.id === 'tiktok') return openOutside(e.url(q))
  if (!openRecipeBrowser(e.url(q))) toast({ text: 'Couldn’t open that link here.', icon: 'info' })
}

function ElsewhereSection({ q }: { q: string }) {
  return (
    <section className="dsc-else">
      <div className="section-title">
        <h2>Search elsewhere</h2>
      </div>
      <div className="scroll-x dsc-else-row">
        {ELSEWHERE.map((e) => (
          <button key={e.id} type="button" className="chip dsc-else-chip" onClick={() => openElsewhere(e, q)}>
            <span className="dsc-chip-icon">{ELSEWHERE_ICONS[e.id]}</span>
            {e.name}
            <ArrowUpRight size={14} strokeWidth={2.6} className="dsc-else-arrow" />
          </button>
        ))}
      </div>
      <ShareTip />
    </section>
  )
}

/* ================================================================= preview */

type Load = { s: 'loading' } | { s: 'ready'; recipe: ParsedRecipe } | { s: 'error'; kind: PreviewProblem }

const PROBLEMS: Record<PreviewProblem, { title: string; body: string }> = {
  norecipe: {
    title: 'No recipe card on this page',
    body: 'This post doesn’t have a recipe we can read. It may be a story or a collection of recipes. Open it to have a look.',
  },
  blocked: {
    title: 'This one opens in the app',
    body: 'Browsers don’t let web apps read other sites, so recipe pages open in the Igloo Eats app. You can still read it on the site.',
  },
  unreachable: {
    title: 'Couldn’t open this page',
    body: 'The site didn’t answer. It might be busy or down for a moment.',
  },
  offline: {
    title: 'You’re offline',
    body: 'Connect to the internet to read this recipe.',
  },
}

function Preview({ result: r }: { result: DiscoverResult }) {
  const corsProxy = useData((s) => s.settings.corsProxy)
  const savedId = useData((s) => savedIdFor(s.recipes, r.key))
  const [load, setLoad] = useState<Load>(() => {
    const known = cachedRecipe(r)
    return known ? { s: 'ready', recipe: known } : { s: 'loading' }
  })
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [checked, setChecked] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (cachedRecipe(r)) return
    let live = true
    setLoad({ s: 'loading' })
    loadRecipe(r, { fetchText: appFetcher(corsProxy), native: isNative, proxy: !!corsProxy?.trim() })
      .then((recipe) => {
        if (!live) return
        setLoad({ s: 'ready', recipe })
      })
      .catch((e: unknown) => {
        if (!live) return
        buzz('warning')
        setLoad({ s: 'error', kind: e instanceof PreviewError ? e.kind : 'unreachable' })
      })
    return () => {
      live = false
    }
  }, [r, attempt, corsProxy])

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, (v) => Math.max(0, Math.min(1, (v - 260) / 70)))
  const bar = useRef<HTMLDivElement>(null)
  useMotionValueEvent(barBg, 'change', (v) => bar.current?.classList.toggle('solid', v > 0.6))

  const recipe = load.s === 'ready' ? load.recipe : null
  const title = recipe?.title || r.title
  // The card's photo is already loaded: keep it, so the hero never swaps mid-read.
  const hero = r.image || recipe?.image
  const original = r.kind === 'mealdb' ? r.original || r.url : r.url

  const save = async () => {
    if (saving) return
    if (savedId) {
      buzz('light')
      nav.replaceTop({ name: 'recipe', id: savedId })
      return
    }
    if (!recipe) return
    setSaving(true)
    buzz('medium')
    // Same path as link import: the photo is kept on the device (in the app), then the recipe is added.
    const kept = await keepImageLocally(recipe)
    setSaving(false)
    if (!kept.ingredients.length || !kept.steps.length) {
      // Something is missing: finish it in the editor, like an import that came out thin.
      nav.push({ name: 'edit', draft: kept })
      return
    }
    const id = useData.getState().addRecipe(draftToRecipe(kept))
    buzz('success')
    fileNew(id, { filed: (cookbook) => `Saved to ${cookbook}`, plain: 'Saved to your recipes', action: { label: 'Open', run: () => nav.openRecipe(id) } })
  }

  return (
    <>
      <div className="d-scroll scroll-y" ref={scroller}>
        <div className="d-hero">
          <div className="d-hero-img">
            <RecipeImage image={hero} eager alt={title} />
          </div>
        </div>

        <motion.article className="d-body" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring.settle}>
          <header className="d-head">
            <p className="kicker d-source">
              {r.siteName}
              {recipe?.cuisine ? <span className="faint"> · {recipe.cuisine}</span> : null}
            </p>
            <h1 className="display d-title">{title}</h1>
            {recipe?.description ? (
              <p className="d-desc muted">{recipe.description}</p>
            ) : r.excerpt && load.s !== 'ready' ? (
              <p className="d-desc muted">{r.excerpt}</p>
            ) : null}
          </header>

          <AnimatePresence mode="popLayout" initial={false}>
            {load.s === 'loading' && (
              <motion.div key="loading" exit={{ opacity: 0, transition: { duration: 0.12 } }}>
                <Reading host={hostname(r.url) ?? r.siteName} />
              </motion.div>
            )}
            {load.s === 'ready' && (
              <motion.div key="ready" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
                <Body recipe={load.recipe} checked={checked} setChecked={setChecked} />
              </motion.div>
            )}
            {load.s === 'error' && (
              <motion.div key="error" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
                <Problem
                  kind={load.kind}
                  url={r.url}
                  onRetry={() => {
                    buzz('light')
                    setAttempt((n) => n + 1)
                  }}
                />
              </motion.div>
            )}
          </AnimatePresence>

          <div className="dsc-links">
            <button type="button" className="d-link dsc-link" onClick={() => openOriginal(original)}>
              <ExternalLink size={16} /> {r.kind === 'mealdb' && !r.original ? `View on ${MEALDB_NAME}` : `View original on ${hostname(original) ?? r.siteName}`}
            </button>
            {r.video && (
              <button type="button" className="d-link dsc-link" onClick={() => openOutside(r.video!)}>
                <CirclePlay size={16} /> Watch the video
              </button>
            )}
            {r.kind === 'mealdb' && <p className="faint dsc-credit">Recipe from {MEALDB_NAME}, the free, open recipe database.</p>}
          </div>
          <div style={{ height: 130 }} />
        </motion.article>
      </div>

      <div className="d-bar" ref={bar}>
        <motion.div className="d-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn glass" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="d-bar-title" style={{ opacity: barBg }}>
          {title}
        </motion.h2>
        <button type="button" className="icon-btn glass" aria-label="Open the original page" onClick={() => openOriginal(original)}>
          <ExternalLink size={20} strokeWidth={2.3} />
        </button>
      </div>

      <motion.div className="d-cta" initial={{ y: 120 }} animate={{ y: 0 }} transition={{ ...spring.settle, delay: 0.08 }}>
        {load.s === 'error' ? (
          <motion.button type="button" className="btn btn-primary btn-block d-cta-btn" whileTap={{ scale: 0.96 }} onClick={() => openOriginal(original)}>
            <ExternalLink size={19} /> Open original
          </motion.button>
        ) : (
          <motion.button
            type="button"
            className={`btn btn-block d-cta-btn ${savedId ? 'btn-soft' : 'btn-primary'}`}
            whileTap={{ scale: 0.96 }}
            disabled={(!recipe && !savedId) || saving}
            onClick={() => void save()}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={saving ? 'saving' : savedId ? 'saved' : 'save'}
                className="dsc-cta-label"
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10 }}
                transition={spring.pop}
              >
                {saving ? (
                  <>
                    <LoaderCircle size={19} className="dsc-spin" /> Saving…
                  </>
                ) : savedId ? (
                  <>
                    <BookmarkCheck size={19} /> In your recipes · Open
                  </>
                ) : (
                  <>
                    <BookmarkPlus size={19} /> Save to my recipes
                  </>
                )}
              </motion.span>
            </AnimatePresence>
          </motion.button>
        )}
      </motion.div>
    </>
  )
}

function Reading({ host }: { host: string }) {
  return (
    <div className="dsc-reading" role="status" aria-live="polite">
      <p className="dsc-reading-label faint">
        <LoaderCircle size={16} strokeWidth={2.6} className="dsc-spin" /> Reading the recipe on {host}…
      </p>
      <div className="dsc-reading-stats dsc-shimmer" />
      <span className="dsc-shimmer dsc-reading-h" />
      {[92, 74, 86, 62, 80].map((w, i) => (
        <span key={i} className="dsc-shimmer dsc-reading-line" style={{ width: `${w}%` }} />
      ))}
    </div>
  )
}

function Problem({ kind, url, onRetry }: { kind: PreviewProblem; url: string; onRetry: () => void }) {
  const p = PROBLEMS[kind]
  const signedIn = useAuth((s) => s.status === 'signedIn')
  const [sent, setSent] = useState<'no' | 'sending' | 'sent'>('no')
  const phone = kind === 'blocked' && sendToPhoneAvailable() && signedIn
  const send = async () => {
    if (sent !== 'no') return
    setSent('sending')
    buzz('light')
    try {
      await sendToPhone(url)
      buzz('success')
      setSent('sent')
    } catch (e) {
      setSent('no')
      buzz('warning')
      toast({ text: friendlyMessage(e) ?? 'Couldn’t send it. Try again in a moment.', icon: 'info' })
    }
  }
  return (
    <div className="dsc-problem">
      <span className="dsc-problem-icon">
        {kind === 'offline' || kind === 'unreachable' ? <CloudOff size={26} /> : kind === 'blocked' ? <Globe size={26} /> : <SearchX size={26} />}
      </span>
      <h3 className="display">{p.title}</h3>
      <p className="muted">{phone ? 'Browsers don’t let web apps read other sites. Send it to your phone and Igloo Eats there adds it to your recipes.' : p.body}</p>
      {phone && (
        <motion.button type="button" className={`btn ${sent === 'sent' ? 'btn-soft' : 'btn-primary'} dsc-problem-retry`} whileTap={{ scale: 0.96 }} onClick={() => void send()} disabled={sent === 'sending'}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={sent} className="dsc-phone-label" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={spring.pop}>
              {sent === 'sent' ? (
                <>
                  <Check size={17} strokeWidth={3} /> Sent to your phone
                </>
              ) : sent === 'sending' ? (
                <>
                  <LoaderCircle size={17} className="dsc-spin" /> Sending…
                </>
              ) : (
                <>
                  <Smartphone size={17} strokeWidth={2.4} /> Send to my phone
                </>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      )}
      {(kind === 'offline' || kind === 'unreachable') && (
        <button type="button" className="btn btn-soft dsc-problem-retry" onClick={onRetry}>
          <RotateCw size={17} strokeWidth={2.4} /> Try again
        </button>
      )}
    </div>
  )
}

function Body({ recipe, checked, setChecked }: { recipe: ParsedRecipe; checked: Set<string>; setChecked: (fn: (s: Set<string>) => Set<string>) => void }) {
  const ingredients = useMemo<Ingredient[]>(() => recipe.ingredients.map((i, n) => ({ ...i, id: `p${n}` })), [recipe.ingredients])
  const groups = useMemo(() => groupBy(ingredients), [ingredients])
  const steps = useMemo(() => recipe.steps.map((s, n) => ({ ...s, id: `s${n}`, n: n + 1 })), [recipe.steps])
  const stepGroups = useMemo(() => groupBy(steps), [steps])
  const total = totalMinutes(recipe)
  const toggle = (id: string) => {
    buzz('selection')
    setChecked((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }
  return (
    <>
      {total || recipe.prepMinutes || recipe.cookMinutes || recipe.servings ? (
        <div className="d-stats">
          {total ? <Stat label="Total" value={minutesLabel(total)!} /> : null}
          {recipe.prepMinutes ? <Stat label="Prep" value={minutesLabel(recipe.prepMinutes)!} /> : null}
          {recipe.cookMinutes ? <Stat label="Cook" value={minutesLabel(recipe.cookMinutes)!} /> : null}
          {recipe.servings ? (
            <Stat label={recipe.servingsLabel && recipe.servingsLabel !== 'servings' ? 'Makes' : 'Serves'} value={servingsText(recipe)} />
          ) : null}
        </div>
      ) : null}

      <section className="d-section">
        <div className="d-section-head">
          <h2 className="display">Ingredients</h2>
          {ingredients.length ? <span className="faint d-count">{plural(ingredients.length, 'item')}</span> : null}
        </div>
        {groups.map(([g, items]) => (
          <div key={g ?? '_'} className="d-group">
            {g && <h3 className="d-group-title">{g}</h3>}
            <ul className="ing-list">
              {items.map((ing) => (
                <IngredientRow key={ing.id} ing={ing} factor={1} system="original" checked={checked.has(ing.id)} onToggle={() => toggle(ing.id)} />
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="d-section">
        <div className="d-section-head">
          <h2 className="display">Method</h2>
          {steps.length ? <span className="faint d-count">{plural(steps.length, 'step')}</span> : null}
        </div>
        {stepGroups.map(([g, list]) => (
          <div key={g ?? '_'} className="d-group">
            {g && <h3 className="d-group-title">{g}</h3>}
            <ol className="step-list">
              {list.map((s) => (
                <li key={s.id} className="step">
                  <span className="step-n display">{s.n}</span>
                  <p className="step-text">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        ))}
        {!steps.length && <p className="faint d-none">The method isn’t on the recipe card. Open the original to read it.</p>}
      </section>
    </>
  )
}

function servingsText(r: ParsedRecipe): string {
  const n = r.servings ?? 0
  const label = r.servingsLabel && r.servingsLabel !== 'servings' ? ` ${r.servingsLabel}` : ''
  return `${Math.round(n * 100) / 100}${label}`
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <b className="nowrap">{value}</b>
    </div>
  )
}

function groupBy<T extends { group?: string | null }>(items: T[]): [string | null, T[]][] {
  const out: [string | null, T[]][] = []
  for (const it of items) {
    const g = it.group ?? null
    const last = out[out.length - 1]
    if (last && last[0] === g) last[1].push(it)
    else out.push([g, [it]])
  }
  return out
}
