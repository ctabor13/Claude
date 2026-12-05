// The Watch tab of Cooking help: the recipe's own video, the best match on YouTube and more, or, when nothing is
// honestly this recipe, "We couldn't find a video of this exact recipe" with the closest ones and simpler searches.
// A technique ("How to fold") or a simpler search shows here too, with a way back. Tapping a card grows it into the
// in-app player (VideoPlayer.tsx).
import { ChevronLeft, ExternalLink, KeyRound, Play, RefreshCw, SearchX, Smartphone } from 'lucide-react'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { Recipe } from '../types'
import { useNav } from '../store/nav'
import { buzz } from '../lib/haptics'
import { openExternal } from '../lib/platform'
import { closeHelp, clearWatchSearch, playVideo, useHelp, watchSearch, type WatchSearch } from '../lib/help/store'
import { recipeTerms } from '../lib/help/terms'
import { glossary } from '../lib/help/glossary'
import {
  ageLabel, alternativeSearches, clock, dishName, findRecipeVideos, findVideosFor, searchPageUrl, searchQueries, thumbUrl, viewsLabel,
  type Decision, type Problem, type Scored, type Video,
} from '../lib/videos'

interface Found {
  source: Video | null
  decision: Decision | null
  problem?: Problem
  message?: string
  queries: string[]
}

/** Finished searches for the session, so coming back to the tab shows them at once. */
const done = new Map<string, Found>()

const keyOf = (r: Recipe, w: WatchSearch | null) => (w ? `q:${w.kind}:${w.q}` : `r:${r.id}:${r.title}:${r.sourceUrl ?? ''}`)

export function VideoSheet({ recipe, wide }: { recipe: Recipe; wide: boolean }) {
  const watch = useHelp((s) => s.watch)
  const key = keyOf(recipe, watch)
  const [found, setFound] = useState<{ key: string; attempt: number; f: Found } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // what this search found: from this session's earlier visits, or the answer that just came in (else: loading)
  const f = done.get(key) ?? (found?.key === key && found.attempt === attempt ? found.f : null)

  useEffect(() => {
    if (done.has(key)) return
    let alive = true
    const job: Promise<Found> = watch
      ? findVideosFor(watch.q, about(watch), watch.kind === 'technique' ? 'technique' : 'recipe').then((r) => ({ source: null, ...r }))
      : findRecipeVideos(recipe)
    void job.then((res) => {
      if (!res.problem) done.set(key, res)
      if (alive) setFound({ key, attempt, f: res })
    })
    return () => {
      alive = false
    }
    // recipe fields that change the search are in the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  // A video asked for from an answer plays straight away when one is clearly it.
  const autoplay = watch?.autoplay ? watch.key : null
  useEffect(() => {
    if (!autoplay || f?.decision?.kind !== 'match') return
    const best = f.decision.best.video
    useHelp.setState((s) => (s.watch?.key === autoplay ? { watch: { ...s.watch, autoplay: false } } : {}))
    playVideo(recipe.id, { ...pick(best), from: rectOf(document.querySelector(`[data-vid="${best.id}"] .vc-thumb`)) }, wide)
  }, [autoplay, f, recipe.id, wide])

  const play = (v: Video, el: Element | null, source = false) => {
    buzz('light')
    playVideo(recipe.id, { ...pick(v), source, from: rectOf(el) }, wide)
  }

  const terms = useMemo(() => recipeTerms(recipe), [recipe])
  const firstTerm = terms[0] ? { id: terms[0].id, label: terms[0].label, watch: glossary(terms[0].id)?.watch ?? `how to ${terms[0].label}` } : null
  const searchTerms = watch?.q ?? searchQueries(recipe)[0] ?? recipe.title

  return (
    <div className="vs">
      {watch ? (
        <div className="vs-head">
          <button
            type="button"
            className="vs-back"
            onClick={() => {
              buzz('selection')
              clearWatchSearch()
            }}
          >
            <ChevronLeft size={18} strokeWidth={2.6} /> Videos of {dishName(recipe.title)}
          </button>
          <h3 className="display vs-title">{watch.label}</h3>
        </div>
      ) : null}

      {!f ? (
        <Loading what={watch ? watch.label : dishName(recipe.title)} />
      ) : (
        <Results
          f={f}
          recipe={recipe}
          watch={watch}
          onPlay={play}
          onRetry={() => setAttempt((a) => a + 1)}
          alternatives={watch ? [] : alternativeSearches(recipe, firstTerm)}
        />
      )}

      <p className="vs-foot">
        Videos from YouTube, played here in YouTube’s own player.{' '}
        {!f?.problem && (
          <button type="button" className="vs-link" onClick={() => openExternal(searchPageUrl(searchTerms))}>
            Search on YouTube
          </button>
        )}
      </p>
    </div>
  )
}

/** What the videos should show: the search itself without "how to" ("fold ingredients baking", not just "fold"). */
function about(w: WatchSearch): string {
  return w.q.replace(/^how to\s+/i, '')
}

function pick(v: Video) {
  return { id: v.id, title: v.title, channel: v.channel, seconds: v.seconds }
}

function rectOf(el: Element | null | undefined) {
  const r = el?.getBoundingClientRect()
  return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
}

function Loading({ what }: { what: string }) {
  return (
    <div className="vs-loading" aria-busy="true">
      <p className="vs-status">
        <span className="vs-dot" /> Looking on YouTube for {what}…
      </p>
      <div className="vc vc-big shimmer" style={{ '--i': 0 } as CSSProperties}>
        <span className="vc-thumb" />
        <span className="vc-meta">
          <span className="sk sk-1" />
          <span className="sk sk-2" />
        </span>
      </div>
      {[1, 2, 3].map((i) => (
        <div key={i} className="vc shimmer" style={{ '--i': i } as CSSProperties}>
          <span className="vc-thumb" />
          <span className="vc-meta">
            <span className="sk sk-1" />
            <span className="sk sk-2" />
          </span>
        </div>
      ))}
    </div>
  )
}

function Results({
  f,
  recipe,
  watch,
  onPlay,
  onRetry,
  alternatives,
}: {
  f: Found
  recipe: Recipe
  watch: (WatchSearch & { key: number }) | null
  onPlay: (v: Video, el: Element | null, source?: boolean) => void
  onRetry: () => void
  alternatives: { q: string; label: string }[]
}) {
  const seq = { n: 0 } // the cards enter one after another
  const card = (v: Video, opts: { big?: boolean; source?: boolean; badge?: string } = {}) => (
    <VideoCard key={v.id} v={v} i={seq.n++} big={opts.big} badge={opts.badge} onPlay={(el) => onPlay(v, el, opts.source)} />
  )
  const d = f.decision
  return (
    <div className="vs-results">
      {f.source && (
        <>
          <p className="vs-label">This recipe’s own video</p>
          {card(f.source, { big: true, source: true, badge: 'From the recipe' })}
        </>
      )}

      {f.problem ? (
        <Problem problem={f.problem} message={f.message} hasSource={!!f.source} query={watch?.q ?? searchQueries(recipe)[0] ?? recipe.title} onRetry={onRetry} />
      ) : d?.kind === 'match' ? (
        <>
          {!f.source && <p className="vs-label">{watch ? 'Best video' : 'Best match'}</p>}
          {!f.source && card(d.best.video, { big: true, badge: d.best.creator ? 'From the recipe’s creator' : undefined })}
          {(f.source ? [d.best, ...d.more] : d.more).length > 0 && <p className="vs-label">More videos</p>}
          {(f.source ? [d.best, ...d.more] : d.more).map((s) => card(s.video))}
        </>
      ) : d?.kind === 'none' ? (
        <>
          {!f.source && (
            <div className="vs-none">
              <span className="vs-none-icon">
                <SearchX size={22} strokeWidth={2.2} />
              </span>
              <div>
                <b>{watch ? 'We couldn’t find a good video of this' : 'We couldn’t find a video of this exact recipe'}</b>
                <p>{d.closest.length ? 'Here’s the closest we found. Or try a simpler search.' : 'Nothing came close either. Try a simpler search.'}</p>
              </div>
            </div>
          )}
          {d.closest.length > 0 && <p className="vs-label">{f.source ? 'More videos' : 'Closest we found'}</p>}
          {d.closest.map((s: Scored) => card(s.video))}
          {alternatives.length > 0 && <Alternatives recipe={recipe} list={alternatives} />}
        </>
      ) : null}
    </div>
  )
}

function Alternatives({ recipe, list }: { recipe: Recipe; list: { q: string; label: string }[] }) {
  return (
    <div className="vs-alts">
      <p className="vs-label">Try instead</p>
      <div className="vs-alt-row">
        {list.map((a) => (
          <button
            key={a.q}
            type="button"
            className="vs-alt"
            onClick={() => {
              buzz('selection')
              const isTech = /^how to\s/i.test(a.q)
              watchSearch(recipe.id, { q: a.q, label: a.label, kind: isTech ? 'technique' : 'search' })
            }}
          >
            <SearchIcon /> {a.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  )
}

function Problem({ problem, message, hasSource, query, onRetry }: { problem: Problem; message?: string; hasSource: boolean; query: string; onRetry: () => void }) {
  const settings = () => {
    buzz('light')
    closeHelp()
    useNav.getState().push({ name: 'settings' })
  }
  if (problem === 'web' || problem === 'key') {
    return (
      <div className="vs-problem">
        <span className="vs-none-icon">{problem === 'web' ? <Smartphone size={21} strokeWidth={2.2} /> : <KeyRound size={21} strokeWidth={2.2} />}</span>
        <div>
          <b>{problem === 'web' ? (hasSource ? 'More videos work in the Android app' : 'Video search works in the Android app') : 'The YouTube key didn’t work'}</b>
          <p>
            {problem === 'web'
              ? 'In a browser, YouTube doesn’t let apps search it. Search on YouTube instead, or add a free YouTube Data API key in Settings and videos will show up here.'
              : message}
          </p>
          <div className="vs-problem-actions">
            <button type="button" className="btn btn-soft" onClick={() => openExternal(searchPageUrl(query))}>
              <ExternalLink size={16} /> Search on YouTube
            </button>
            <button type="button" className="btn btn-ghost" onClick={settings}>
              <KeyRound size={16} /> {problem === 'web' ? 'Add a key' : 'Check the key'}
            </button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="vs-problem">
      <span className="vs-none-icon">
        <RefreshCw size={20} strokeWidth={2.3} />
      </span>
      <div>
        <b>{problem === 'offline' ? 'You’re offline' : 'YouTube didn’t answer'}</b>
        <p>{message}</p>
        <div className="vs-problem-actions">
          <button type="button" className="btn btn-soft" onClick={onRetry}>
            <RefreshCw size={16} /> Try again
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => openExternal(searchPageUrl(query))}>
            <ExternalLink size={16} /> Search on YouTube
          </button>
        </div>
      </div>
    </div>
  )
}

/** One video: a 16:9 thumbnail with its length, the title, the channel and counts. */
export function VideoCard({ v, i, big, badge, onPlay }: { v: Video; i: number; big?: boolean; badge?: string; onPlay: (thumb: Element | null) => void }) {
  const meta = [v.channel, viewsLabel(v.views), ageLabel(v.ageDays)].filter(Boolean).join(' · ')
  const length = v.live ? 'LIVE' : v.short ? 'Short' : v.seconds ? clock(v.seconds) : ''
  return (
    <button
      type="button"
      className={`vc press ${big ? 'vc-big holo-ring' : ''}`}
      data-vid={v.id}
      style={{ '--i': i } as CSSProperties}
      onClick={(e) => onPlay(e.currentTarget.querySelector('.vc-thumb'))}
      aria-label={`Play ${v.title}${v.channel ? ` by ${v.channel}` : ''}`}
    >
      <span className="vc-thumb">
        <img src={thumbUrl(v.id, big ? 'hq' : 'mq')} alt="" loading="lazy" decoding="async" draggable={false} />
        {length && <span className={`vc-len ${v.live ? 'live' : ''}`}>{length}</span>}
        <span className="vc-play">
          <Play size={big ? 24 : 16} fill="currentColor" strokeWidth={0} />
        </span>
      </span>
      <span className="vc-meta">
        {badge && <span className="vc-badge">{badge}</span>}
        <b className="vc-title">{v.title}</b>
        {meta && <span className="vc-sub">{meta}</span>}
      </span>
    </button>
  )
}
