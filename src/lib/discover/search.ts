// One search across every source at once. Each source has its own time limit and fails on its own: a site that is
// down, slow, blocked or has its API turned off adds nothing, and its status (status.ts) says which.
//
// Per source:
//   1. the search as typed (lower case)                         one request, up to timeoutMs (8 s)
//      WordPress: failing in a way that asking differently might fix (HTTP 400/500, junk), it is asked again
//      without `_fields` (wordpress.ts)
//   2. fewer than FEW good results: the simpler searches         query.ts fallbackQueries, in parallel
//      ("slow cooker salsa chicken", "salsa chicken"), if time is left
// A source gets 1.5 x timeoutMs for everything; a step that would start with less than a fifth of timeoutMs left is
// skipped.
import type { DiscoverResult } from './types'
import { WP_SITES, type WpSite } from './sites'
import { readWpPosts, wpSearchUrl } from './wordpress'
import { MEALDB_NAME, MEALDB_SITE, mealResults, mealdbSearchUrls } from './mealdb'
import { dedupe, mergeResults } from './merge'
import { createCache, queryKey } from './cache'
import { analyzeQuery, fallbackQueries, type QueryInfo } from './query'
import { relevant } from './rank'
import { classifyFailure, htmlAnswer, logSearch, type SourceStatus } from './status'

export const SOURCE_TIMEOUT_MS = 8000
/** A source with fewer good results than this for the whole search is also asked the simpler searches. */
export const FEW = 3

export interface SearchDeps {
  /** GET a URL as text: lib/platform's fetchText in the app (native HTTP, no CORS), a fake in tests */
  fetchText: (url: string) => Promise<string>
  sites?: WpSite[]
  /** include TheMealDB (default true) */
  mealdb?: boolean
  timeoutMs?: number
}

export interface SearchProgress {
  /** each source's results so far, in the sources' fixed order (empty until it answers); not yet filtered */
  lists: DiscoverResult[][]
  /** each source's status, same order */
  statuses: SourceStatus[]
  /** sources finished (answered, failed or timed out) */
  done: number
  /** sources that answered, with results or without */
  answered: number
  total: number
}

export interface SearchOutcome extends SearchProgress {
  query: string
  /** every source's results, ranked and merged */
  results: DiscoverResult[]
  failed: number
  /** how long the whole search took */
  ms: number
}

/** A GET with this source's time left, counted. */
interface Getter {
  (url: string): Promise<string>
  /** time left for another step */
  hasTime: () => boolean
}

interface Source {
  id: string
  name: string
  /** one search's results; throws when the source failed */
  query: (q: string, get: Getter) => Promise<DiscoverResult[]>
  /** something worth knowing about how it answered ("answered without _fields") */
  note?: () => string | undefined
}

/** Rejects after `ms`. The request itself carries on (native HTTP can't be cancelled); its answer is ignored. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(t)
        reject(e instanceof Error ? e : new Error(String(e)))
      },
    )
  })
}

function wpSource(site: WpSite): Source {
  // Once a site needed asking without `_fields`, its simpler searches skip straight to that.
  let fields = true
  return {
    id: site.host,
    name: site.name,
    query: async (q, get) => {
      if (fields) {
        try {
          return readWpPosts(await get(wpSearchUrl(site, q)), site)
        } catch (e) {
          const f = classifyFailure(e)
          if (!f.retry || !get.hasTime()) throw f
          fields = false
        }
      }
      return readWpPosts(await get(wpSearchUrl(site, q, { fields: false })), site)
    },
    note: () => (fields ? undefined : 'answered without _fields'),
  }
}

const mealdbSource: Source = {
  id: MEALDB_SITE,
  name: MEALDB_NAME,
  query: async (q, get) => {
    const answers = await Promise.allSettled(mealdbSearchUrls(q).map((u) => get(u)))
    const bodies = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []))
    if (!bodies.length) throw answers.find((a): a is PromiseRejectedResult => a.status === 'rejected')?.reason ?? new Error('no answer')
    if (bodies.every((b) => /^\s*</.test(b))) throw htmlAnswer(bodies[0])
    return mealResults(bodies)
  },
}

function sourcesFor(deps: Partial<SearchDeps>): Source[] {
  const wp = (deps.sites ?? WP_SITES).map(wpSource)
  return deps.mealdb === false ? wp : [...wp, mealdbSource]
}

/** Every source waiting for its answer: what the status list shows while a search starts. */
export function pendingStatuses(deps: Partial<SearchDeps> = {}): SourceStatus[] {
  return sourcesFor(deps).map((s) => ({ id: s.id, name: s.name, state: 'pending', count: 0, hidden: 0, requests: 0 }))
}

interface Answer {
  results: DiscoverResult[]
  status: SourceStatus
}

/** One source, start to finish: the search, maybe a retry, maybe the simpler searches. Never rejects. */
async function runSource(s: Source, info: QueryInfo, fallbacks: string[], deps: SearchDeps): Promise<Answer> {
  const timeout = deps.timeoutMs ?? SOURCE_TIMEOUT_MS
  const started = Date.now()
  const deadline = started + timeout * 1.5
  let requests = 0
  const get: Getter = Object.assign(
    (url: string) => {
      requests++
      const left = Math.max(1, Math.min(timeout, deadline - Date.now()))
      return withTimeout(Promise.resolve().then(() => deps.fetchText(url)), left)
    },
    { hasTime: () => deadline - Date.now() > timeout * 0.2 },
  )
  const base = { id: s.id, name: s.name, count: 0, hidden: 0 }
  if (!info.norm) return { results: [], status: { ...base, state: 'none', requests: 0, ms: 0 } }
  try {
    let results = await s.query(info.norm, get)
    if (fallbacks.length && relevant(results, info).length < FEW && get.hasTime()) {
      const more = await Promise.allSettled(fallbacks.map((q) => s.query(q, get)))
      results = dedupe([...results, ...more.flatMap((m) => (m.status === 'fulfilled' ? m.value : []))])
    }
    const kept = dedupe(relevant(results, info)).length
    const note = s.note?.()
    return {
      results,
      status: {
        ...base,
        state: kept ? 'found' : 'none',
        count: kept,
        hidden: results.length - kept,
        requests,
        ms: Date.now() - started,
        ...(note ? { detail: note } : {}),
      },
    }
  } catch (e) {
    const f = classifyFailure(e, timeout)
    return { results: [], status: { ...base, state: f.state, detail: f.detail, requests, ms: Date.now() - started } }
  }
}

/**
 * Searches every source in parallel. `onProgress` is called each time a source finishes, so results can show before
 * the slowest site answers. Never rejects: sources that fail count in `failed`, and their status says why.
 */
export async function searchOnline(query: string, deps: SearchDeps, onProgress?: (p: SearchProgress) => void): Promise<SearchOutcome> {
  const started = Date.now()
  const info = analyzeQuery(query)
  const fallbacks = fallbackQueries(info)
  const sources = sourcesFor(deps)
  const lists: DiscoverResult[][] = sources.map(() => [])
  const statuses = pendingStatuses(deps)
  let done = 0
  let answered = 0
  await Promise.all(
    sources.map(async (s, i) => {
      const a = await runSource(s, info, fallbacks, deps)
      lists[i] = a.results
      statuses[i] = a.status
      if (a.status.state === 'found' || a.status.state === 'none') answered++
      done++
      try {
        onProgress?.({ lists: [...lists], statuses: [...statuses], done, answered, total: sources.length })
      } catch {
        /* a listener's error is its own */
      }
    }),
  )
  const results = mergeResults(lists, info)
  return {
    query: query.trim(),
    lists,
    statuses,
    results,
    done,
    answered,
    failed: sources.length - answered,
    total: sources.length,
    ms: Date.now() - started,
  }
}

/** Notes a finished search's statuses for the "Where we look" list (the screen calls this for the search it shows). */
export function logOutcome(out: SearchOutcome) {
  if (out.query) logSearch({ query: out.query, at: Date.now(), statuses: out.statuses, results: out.results.length, ms: out.ms })
}

/** The last 20 searches, for 15 minutes: going back to a search (or repeating it) is instant. */
const searches = createCache<SearchOutcome>(20, 15 * 60_000)

export function cachedSearch(query: string): SearchOutcome | undefined {
  return searches.get(queryKey(query))
}

/**
 * Keeps a finished search, unless most sources failed (offline, blocked, a flaky connection): that one should be
 * tried again next time rather than remembered half empty.
 */
export function rememberSearch(outcome: SearchOutcome) {
  if (outcome.answered > 0 && outcome.answered * 2 >= outcome.total) searches.set(queryKey(outcome.query), outcome)
}

export function forgetSearches() {
  searches.clear()
}
