// Finding videos for a recipe or a technique, and a video's details (its description, for chapters).
//
//   Android app   YouTube's own search page through native HTTP (no CORS), parsed by youtube.ts. No key needed.
//   browser       with a YouTube Data API key (Settings): the API, which allows browsers. Without one: the page
//                 through the CORS proxy if one is set; otherwise YouTube refuses the browser, and the Watch tab says
//                 so kindly, with a "Search on YouTube" link.
// A recipe gets up to three searches (two with an API key, whose daily allowance is small): the creator's video and
// the title first, then "how to make ..." only if nothing matched yet. Answers are kept for the session.
import type { Recipe } from '../../types'
import { useData } from '../../store/data'
import { fetchText, isNative } from '../platform'
import { parseYouTubeWatch } from '../social'
import { youTubeKey } from './key'
import { dishName, knownCreator, searchQueries, sourceVideo } from './query'
import { decide, rankVideos, type Decision, type RankContext, type Scored } from './rank'
import type { Chapter, Video } from './types'
import {
  apiError, apiSearchUrl, apiVideosUrl, parseApiSearch, parseApiVideos, parseChapters, parseResultsPage, resultsPageUrl,
  YouTubePageError,
} from './youtube'

/** Why a search couldn't run: a browser without a key, offline, YouTube unreachable or refusing, a key problem. */
export type Problem = 'web' | 'offline' | 'unreachable' | 'blocked' | 'key'

export class VideoSearchError extends Error {
  readonly problem: Problem
  constructor(problem: Problem, message: string) {
    super(message)
    this.name = 'VideoSearchError'
    this.problem = problem
  }
}

const MESSAGES: Record<Problem, string> = {
  web: 'YouTube doesn’t let a browser search it directly.',
  offline: 'You’re offline, so YouTube can’t be searched right now.',
  unreachable: 'Couldn’t reach YouTube. Check your connection and try again.',
  blocked: 'YouTube didn’t answer the search this time. Try again in a moment.',
  key: 'The YouTube key didn’t work.',
}

const corsProxy = () => useData.getState().settings.corsProxy?.trim() || undefined
/** Cookies that skip YouTube's consent page (shown to some regions before any content). */
const CONSENT = { Cookie: 'CONSENT=YES+cb; SOCS=CAI', 'Accept-Language': 'en-US,en;q=0.9' }

function toError(e: unknown): VideoSearchError {
  if (e instanceof VideoSearchError) return e
  if (e instanceof YouTubePageError) return new VideoSearchError('blocked', MESSAGES.blocked)
  const msg = e instanceof Error ? e.message : String(e)
  if (/from the browser|many sites block/i.test(msg)) return new VideoSearchError('web', MESSAGES.web)
  if (/offline/i.test(msg) || (typeof navigator !== 'undefined' && navigator.onLine === false)) return new VideoSearchError('offline', MESSAGES.offline)
  if (/HTTP (?:403|429)/.test(msg)) return new VideoSearchError('blocked', MESSAGES.blocked)
  return new VideoSearchError('unreachable', MESSAGES.unreachable)
}

/** The Data API in a browser: search, then the videos' lengths and views in one more (cheap) request. */
async function apiSearch(q: string, key: string, signal?: AbortSignal): Promise<Video[]> {
  let json: unknown
  try {
    const res = await fetch(apiSearchUrl(q, key), { signal, credentials: 'omit' })
    json = await res.json().catch(() => null)
  } catch (e) {
    throw toError(e)
  }
  const err = apiError(json)
  if (err) throw new VideoSearchError('key', err)
  const videos = parseApiSearch(json)
  if (!videos.length) return videos
  try {
    const res = await fetch(apiVideosUrl(videos.map((v) => v.id), key), { signal, credentials: 'omit' })
    const details = parseApiVideos(await res.json())
    for (const v of videos) {
      const d = details.get(v.id)
      if (!d) continue
      v.seconds = d.seconds
      v.views = d.views
      if (d.seconds != null && d.seconds <= 60) v.short = true
    }
  } catch {
    /* lengths and views are nice to have */
  }
  return videos
}

const cache = new Map<string, Promise<Video[]>>()

/** One YouTube search: the videos it finds, in YouTube's order (kept for the session). */
export function searchYouTube(q: string, signal?: AbortSignal): Promise<Video[]> {
  const key = !isNative ? youTubeKey() : ''
  const id = `${key ? 'api' : 'page'}:${q.toLowerCase()}`
  let p = cache.get(id)
  if (!p) {
    p = (async () => {
      if (key) return apiSearch(q, key, signal)
      try {
        const html = await fetchText(resultsPageUrl(q), { desktop: true, headers: CONSENT, corsProxy: corsProxy() })
        return parseResultsPage(html)
      } catch (e) {
        throw toError(e)
      }
    })()
    cache.set(id, p)
    p.catch(() => cache.delete(id))
  }
  return p
}

export interface RecipeVideos {
  /** the recipe's own video (it was saved from YouTube) */
  source: Video | null
  /** null when the search couldn't run (see problem) */
  decision: Decision | null
  /** every video found, ranked */
  ranked: Scored[]
  problem?: Problem
  message?: string
  /** what was searched */
  queries: string[]
}

type RecipeLike = Pick<Recipe, 'title' | 'cuisine' | 'sourceUrl' | 'originalUrl' | 'sourceName' | 'author' | 'ingredients'>

function merge(lists: Video[][], skip?: string): Video[] {
  const seen = new Set(skip ? [skip] : [])
  const out: Video[] = []
  for (const list of lists) {
    for (const v of list) {
      if (seen.has(v.id)) continue
      seen.add(v.id)
      out.push(v)
    }
  }
  return out
}

/** Videos of a recipe: its own first, then searches until one is honestly the recipe (or the searches run out). */
export async function findRecipeVideos(r: RecipeLike, signal?: AbortSignal): Promise<RecipeVideos> {
  const source = sourceVideo(r)
  const queries = searchQueries(r)
  const ctx: RankContext = { title: dishName(r.title), full: r.title, creator: knownCreator(r) }
  const budget = !isNative && youTubeKey() ? 2 : 3
  const lists: Video[][] = []
  const asked: string[] = []
  let ranked: Scored[] = []
  let decision: Decision | null = null
  let failure: VideoSearchError | null = null

  const run = async (qs: string[]) => {
    const results = await Promise.allSettled(qs.map((q) => searchYouTube(q, signal)))
    results.forEach((res, i) => {
      asked.push(qs[i])
      if (res.status === 'fulfilled') lists.push(res.value)
      else failure ??= toError(res.reason)
    })
    ranked = rankVideos(merge(lists, source?.id), ctx)
    decision = lists.length ? decide(ranked) : null
  }

  // the creator's own video and the plain title together, then "how to make ..." if neither matched
  const first = ctx.creator ? queries.slice(0, 2) : queries.slice(0, 1)
  await run(first)
  let i = first.length
  while (i < queries.length && asked.length < budget && lists.length && (decision as Decision | null)?.kind !== 'match') {
    await run([queries[i]])
    i++
  }
  if (!lists.length && failure) {
    const f = failure as VideoSearchError
    return { source, decision: null, ranked: [], problem: f.problem, message: f.message, queries: asked }
  }
  return { source, decision, ranked, queries: asked }
}

/** Videos for a technique or any other search, judged against what it is meant to show. */
export async function findVideosFor(q: string, about: string, kind: 'technique' | 'recipe', signal?: AbortSignal) {
  try {
    const videos = await searchYouTube(q, signal)
    const ranked = rankVideos(videos, { title: about, kind })
    return { decision: decide(ranked) as Decision, ranked, queries: [q] }
  } catch (e) {
    const f = toError(e)
    return { decision: null, ranked: [] as Scored[], problem: f.problem, message: f.message, queries: [q] }
  }
}

export interface VideoDetails {
  description?: string
  seconds?: number
  chapters: Chapter[]
}

const details = new Map<string, Promise<VideoDetails | null>>()

/** A video's description and chapters: the watch page in the app, the Data API with a key. Null when unavailable. */
export function videoDetails(id: string): Promise<VideoDetails | null> {
  let p = details.get(id)
  if (!p) {
    p = (async () => {
      const key = !isNative ? youTubeKey() : ''
      if (key) {
        const res = await fetch(apiVideosUrl([id], key), { credentials: 'omit' })
        const d = parseApiVideos(await res.json()).get(id)
        return d ? { description: d.description, seconds: d.seconds, chapters: parseChapters(d.description, d.seconds) } : null
      }
      const html = await fetchText(`https://www.youtube.com/watch?v=${id}&hl=en`, { desktop: true, headers: CONSENT, corsProxy: corsProxy() })
      const w = parseYouTubeWatch(html)
      const seconds = Number(/"lengthSeconds"\s*:\s*"(\d+)"/.exec(html)?.[1]) || undefined
      return w ? { description: w.caption, seconds, chapters: parseChapters(w.caption, seconds) } : null
    })().catch(() => null)
    details.set(id, p)
  }
  return p
}

/** Checks a Data API key with the cheapest call there is (one unit; any id will do). Null when it works, else what's wrong. */
export async function checkYouTubeKey(key: string): Promise<string | null> {
  try {
    const res = await fetch(apiVideosUrl(['00000000000'], key.trim()), { credentials: 'omit' })
    const json = await res.json().catch(() => null)
    return apiError(json) ?? (res.ok ? null : `YouTube answered with an error (${res.status}).`)
  } catch {
    return 'Couldn’t reach YouTube to check the key.'
  }
}

/** Forgets everything found (tests). */
export function clearVideoCache() {
  cache.clear()
  details.clear()
}
