// One search across every source at once. Each source has its own time limit and fails on its own: a site that is
// down, slow, or has its API turned off simply adds nothing.
import type { DiscoverResult } from './types'
import { WP_SITES, type WpSite } from './sites'
import { parseWpPosts, wpSearchUrl } from './wordpress'
import { MEALDB_NAME, MEALDB_SITE, mealResults, mealdbSearchUrls } from './mealdb'
import { mergeResults } from './merge'
import { createCache, queryKey } from './cache'

export const SOURCE_TIMEOUT_MS = 8000

export interface SearchDeps {
  /** GET a URL as text: lib/platform's fetchText in the app (native HTTP, no CORS), a fake in tests */
  fetchText: (url: string) => Promise<string>
  sites?: WpSite[]
  /** include TheMealDB (default true) */
  mealdb?: boolean
  timeoutMs?: number
}

export interface SearchProgress {
  /** each source's results so far, in the sources' fixed order (empty until it answers) */
  lists: DiscoverResult[][]
  /** sources finished (answered, failed or timed out) */
  done: number
  /** sources that answered, with results or without */
  answered: number
  total: number
}

export interface SearchOutcome extends SearchProgress {
  query: string
  /** every source's results, merged */
  results: DiscoverResult[]
  failed: number
}

interface Source {
  id: string
  name: string
  run: (query: string) => Promise<DiscoverResult[]>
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

function sourcesFor(deps: SearchDeps): Source[] {
  const timeout = deps.timeoutMs ?? SOURCE_TIMEOUT_MS
  const get = (url: string) => withTimeout(Promise.resolve().then(() => deps.fetchText(url)), timeout)
  const wp: Source[] = (deps.sites ?? WP_SITES).map((site) => ({
    id: site.host,
    name: site.name,
    run: async (q) => parseWpPosts(await get(wpSearchUrl(site, q)), site),
  }))
  if (deps.mealdb === false) return wp
  const mealdb: Source = {
    id: MEALDB_SITE,
    name: MEALDB_NAME,
    run: async (q) => {
      const answers = await Promise.allSettled(mealdbSearchUrls(q).map(get))
      const bodies = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []))
      if (!bodies.length) throw answers.find((a): a is PromiseRejectedResult => a.status === 'rejected')?.reason ?? new Error('no answer')
      return mealResults(bodies)
    },
  }
  return [...wp, mealdb]
}

/**
 * Searches every source in parallel. `onProgress` is called each time a source finishes, so results can show before
 * the slowest site answers. Never rejects: sources that fail count in `failed`.
 */
export async function searchOnline(query: string, deps: SearchDeps, onProgress?: (p: SearchProgress) => void): Promise<SearchOutcome> {
  const q = query.trim()
  const sources = sourcesFor(deps)
  const lists: DiscoverResult[][] = sources.map(() => [])
  let done = 0
  let answered = 0
  await Promise.all(
    sources.map(async (s, i) => {
      try {
        lists[i] = q ? await s.run(q) : []
        answered++
      } catch {
        /* this source adds nothing this time */
      }
      done++
      try {
        onProgress?.({ lists: [...lists], done, answered, total: sources.length })
      } catch {
        /* a listener's error is its own */
      }
    }),
  )
  return {
    query: q,
    lists,
    results: mergeResults(lists, q),
    done,
    answered,
    failed: sources.length - answered,
    total: sources.length,
  }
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
