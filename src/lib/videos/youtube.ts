// Reading YouTube: its search results page (no key needed; the Android app reads it with native HTTP), the YouTube
// Data API (with a key, for the browser), and chapters from a video's description.
//
// The results page carries its data as JSON in a script: `var ytInitialData = {...};` on the desktop page,
// `window["ytInitialData"] = {...}`, or (the phone page) a JavaScript string with \x escapes. Rather than follow one
// path through it, which YouTube changes often, every video item is collected wherever it sits: classic
// videoRenderer, the phone page's videoWithContextRenderer, compact and grid renderers, Shorts (reelItemRenderer,
// shortsLockupViewModel) and the newer lockupViewModel. Ads (adSlotRenderer and friends) are never entered.
import type { Chapter, Video } from './types'
import { decodeHtml } from '../discover/text'

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

/** Why a page couldn't be read: a consent wall, a bot check, or no data in it at all. */
export class YouTubePageError extends Error {
  readonly kind: 'consent' | 'blocked' | 'nodata'
  constructor(kind: 'consent' | 'blocked' | 'nodata') {
    super(kind === 'consent' ? 'consent page' : kind === 'blocked' ? 'bot check' : 'no results data')
    this.name = 'YouTubePageError'
    this.kind = kind
  }
}

/* ----------------------------------------------------------------------------------------------- the page's JSON */

/** The balanced JSON object that starts at `from` (which must be a "{"), or null. Strings are skipped properly. */
export function balancedJson(text: string, from: number): string | null {
  if (text[from] !== '{') return null
  let depth = 0
  let inStr = false
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return text.slice(from, i + 1)
    }
  }
  return null
}

/** A JavaScript string literal's contents ('\x7b\x22a\x22...'), unescaped. */
export function unescapeJs(s: string): string {
  return s.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|u\{[0-9a-fA-F]+\}|[\s\S])/g, (_, e: string) => {
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16))
    if (e[0] === 'u') return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ''), 16))
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' } as Record<string, string>)[e] ?? e
  })
}

/** The ytInitialData object of a results page. */
export function initialData(html: string): Json | null {
  const re = /(?:var\s+ytInitialData|window\[\s*["']ytInitialData["']\s*\]|ytInitialData)\s*=\s*/g
  for (const m of html.matchAll(re)) {
    const at = m.index! + m[0].length
    const c = html[at]
    try {
      if (c === '{') {
        const json = balancedJson(html, at)
        if (json) return obj(JSON.parse(json))
      } else if (c === "'" || c === '"') {
        const end = findStringEnd(html, at)
        if (end > at) return obj(JSON.parse(unescapeJs(html.slice(at + 1, end))))
      }
    } catch {
      /* try the next assignment */
    }
  }
  return null
}

function findStringEnd(s: string, start: number): number {
  const q = s[start]
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === q) return i
  }
  return -1
}

/* ------------------------------------------------------------------------------------------------ text helpers */

/** The text of a YouTube text object: {simpleText}, {runs:[{text}]}, {content} (view models), or a plain string. */
export function ytText(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined
  const o = obj(v)
  if (!o) return undefined
  if (typeof o.simpleText === 'string') return o.simpleText.trim() || undefined
  if (typeof o.content === 'string') return o.content.trim() || undefined
  const runs = arr(o.runs)
    .map((r) => (typeof obj(r)?.text === 'string' ? (obj(r)!.text as string) : ''))
    .join('')
  return runs.trim() || undefined
}

/** "12:34" or "1:02:03" in seconds; also "PT12M34S" (the Data API). */
export function parseDuration(s: string | undefined): number | undefined {
  if (!s) return undefined
  const t = s.trim()
  const iso = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(t)
  if (iso && t !== 'P' && t !== 'PT') return (Number(iso[1] ?? 0) * 24 + Number(iso[2] ?? 0)) * 3600 + Number(iso[3] ?? 0) * 60 + Number(iso[4] ?? 0)
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(t)
  if (!m) return undefined
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

/** "1,234,567 views", "1.2M views", "12K views", "No views", "1 view" -> a number. */
export function parseViews(s: string | undefined): number | undefined {
  if (!s) return undefined
  const t = s.replace(/\u00a0/g, ' ').toLowerCase()
  if (/^no views/.test(t)) return 0
  const m = /([\d.,]+)\s*([kmb])?\b/.exec(t)
  if (!m) return undefined
  const mult = m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : m[2] === 'b' ? 1e9 : 1
  const n = mult === 1 ? Number(m[1].replace(/[.,]/g, '')) : Number(m[1].replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * mult) : undefined
}

/** "3 years ago", "Streamed 2 months ago", "5 days ago" -> days. */
export function parseAge(s: string | undefined): number | undefined {
  const m = s && /(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(s)
  if (!m) return undefined
  const n = Number(m[1])
  const per: Record<string, number> = { second: 0, minute: 0, hour: 0, day: 1, week: 7, month: 30, year: 365 }
  return n * per[m[2].toLowerCase()]
}

/** "2 years ago" from days, for the cards. */
export function ageLabel(days: number | undefined): string {
  if (days == null) return ''
  if (days < 1) return 'today'
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`
  if (days < 30) return `${Math.floor(days / 7)} week${days < 14 ? '' : 's'} ago`
  if (days < 365) return `${Math.floor(days / 30)} month${days < 60 ? '' : 's'} ago`
  const y = Math.floor(days / 365)
  return `${y} year${y === 1 ? '' : 's'} ago`
}

/** "1.2M views" from a count, for the cards. */
export function viewsLabel(n: number | undefined): string {
  if (n == null) return ''
  if (n < 1000) return `${n} view${n === 1 ? '' : 's'}`
  const f = (v: number, u: string) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}${u} views`
  if (n < 1e6) return f(n / 1e3, 'K')
  if (n < 1e9) return f(n / 1e6, 'M')
  return f(n / 1e9, 'B')
}

/** "12:34" from seconds. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/* --------------------------------------------------------------------------------------------- the results page */

const VIDEO_KEYS = new Set([
  'videoRenderer', 'compactVideoRenderer', 'gridVideoRenderer', 'videoWithContextRenderer', 'reelItemRenderer',
  'shortsLockupViewModel', 'lockupViewModel',
])
/** Ads and paid placements: never entered. */
const AD_KEYS = /^(?:adSlotRenderer|promoted\w*|searchPyvRenderer|carouselAdRenderer|displayAdRenderer|inFeedAdLayoutRenderer|adBreakServiceRenderer|compactPromotedVideoRenderer|statementBannerRenderer|movieRenderer)$/

/** Every video item in some ytInitialData, in page order, ads left out. */
export function collectRenderers(data: unknown): { key: string; r: Json }[] {
  const out: { key: string; r: Json }[] = []
  const walk = (v: unknown, depth: number) => {
    if (depth > 40 || !v || typeof v !== 'object') return
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1)
      return
    }
    for (const [k, x] of Object.entries(v as Json)) {
      if (AD_KEYS.test(k)) continue
      const r = obj(x)
      if (r && VIDEO_KEYS.has(k)) {
        out.push({ key: k, r })
        continue
      }
      walk(x, depth + 1)
    }
  }
  walk(data, 0)
  return out
}

/** Any string found at some path in an object ("a.b.0.c"). */
function at(o: unknown, path: string): unknown {
  let cur: unknown = o
  for (const p of path.split('.')) {
    if (cur == null) return undefined
    cur = Array.isArray(cur) ? cur[Number(p)] : obj(cur)?.[p]
  }
  return cur
}

/** The first value under `key` anywhere inside an object (shallow-first is not needed: these trees are small). */
function find(o: unknown, key: string, depth = 0): unknown {
  if (!o || typeof o !== 'object' || depth > 12) return undefined
  if (Array.isArray(o)) {
    for (const x of o) {
      const f = find(x, key, depth + 1)
      if (f !== undefined) return f
    }
    return undefined
  }
  const j = o as Json
  if (key in j) return j[key]
  for (const x of Object.values(j)) {
    const f = find(x, key, depth + 1)
    if (f !== undefined) return f
  }
  return undefined
}

const ID = /^[\w-]{11}$/

/** One video item as a Video, or null (no id, upcoming, a playlist or channel lockup). */
export function toVideo(key: string, r: Json): Video | null {
  if (key === 'reelItemRenderer') {
    const id = str(r.videoId)
    const title = ytText(r.headline) ?? ytText(at(r, 'accessibility.accessibilityData.label'))
    if (!id || !ID.test(id) || !title) return null
    return { id, title: tidy(title), views: parseViews(ytText(r.viewCountText)), short: true }
  }
  if (key === 'shortsLockupViewModel') {
    const id = str(at(r, 'onTap.innertubeCommand.reelWatchEndpoint.videoId')) ?? str(find(r, 'videoId'))
    const title = ytText(at(r, 'overlayMetadata.primaryText')) ?? str(r.accessibilityText)?.replace(/,\s*[\d.,]+\s*[KMB]?\s*views.*$/i, '')
    if (!id || !ID.test(id) || !title) return null
    return { id, title: tidy(title), views: parseViews(ytText(at(r, 'overlayMetadata.secondaryText'))), short: true }
  }
  if (key === 'lockupViewModel') {
    if (str(r.contentType) && r.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null
    const id = str(r.contentId)
    const meta = obj(at(r, 'metadata.lockupMetadataViewModel'))
    const title = ytText(meta?.title)
    if (!id || !ID.test(id) || !title) return null
    // metadata rows: [channel], [views, age]
    const parts = arr(at(meta, 'metadata.contentMetadataViewModel.metadataRows')).flatMap((row) =>
      arr(obj(row)?.metadataParts).map((p) => ytText(obj(p)?.text)).filter((t): t is string => !!t),
    )
    const badge = String(find(r, 'thumbnailBadges') ? ytText(find(find(r, 'thumbnailBadges'), 'text')) ?? '' : '')
    return {
      id,
      title: tidy(title),
      channel: parts.find((p) => !/views?|ago|watching/i.test(p)),
      views: parseViews(parts.find((p) => /views?/i.test(p))),
      ageDays: parseAge(parts.find((p) => /ago/i.test(p))),
      seconds: parseDuration(badge),
      live: /live/i.test(badge) || undefined,
    }
  }
  // videoRenderer and its phone, compact and grid cousins
  const id = str(r.videoId)
  if (!id || !ID.test(id) || r.upcomingEventData) return null
  const title = ytText(r.title) ?? ytText(r.headline)
  if (!title) return null
  const lengthText = ytText(r.lengthText) ?? ytText(find(r.thumbnailOverlays, 'text'))
  const viewText = ytText(r.viewCountText) ?? ytText(r.shortViewCountText)
  const badges = JSON.stringify(r.badges ?? '') + JSON.stringify(r.thumbnailOverlays ?? '')
  const live = /LIVE_NOW|"LIVE"|BADGE_STYLE_TYPE_LIVE/.test(badges) || /watching/i.test(viewText ?? '')
  const seconds = parseDuration(lengthText)
  const snippetRuns = find(r.detailedMetadataSnippets, 'snippetText') ?? r.descriptionSnippet
  const isShort = /\/shorts\//.test(String(at(r, 'navigationEndpoint.commandMetadata.webCommandMetadata.url') ?? '')) || !!find(r.navigationEndpoint, 'reelWatchEndpoint')
  return {
    id,
    title: tidy(title),
    channel: ytText(r.ownerText) ?? ytText(r.longBylineText) ?? ytText(r.shortBylineText),
    seconds,
    views: parseViews(viewText),
    ageDays: parseAge(ytText(r.publishedTimeText)),
    live: live || undefined,
    short: isShort || (seconds != null && seconds <= 60 && /#shorts?\b/i.test(title)) || undefined,
    snippet: ytText(snippetRuns),
  }
}

function tidy(s: string) {
  return s.replace(/\s+/g, ' ').trim()
}

/** The videos on a YouTube results page, in order, each once. Throws YouTubePageError for consent or bot pages. */
export function parseResultsPage(html: string): Video[] {
  const data = initialData(html)
  if (!data) {
    if (/consent\.youtube\.com|action="https:\/\/consent\.|Before you continue to YouTube/i.test(html)) throw new YouTubePageError('consent')
    if (/unusual traffic|captcha|\/sorry\/index/i.test(html)) throw new YouTubePageError('blocked')
    throw new YouTubePageError('nodata')
  }
  const seen = new Set<string>()
  const out: Video[] = []
  for (const { key, r } of collectRenderers(data)) {
    const v = toVideo(key, r)
    if (!v || seen.has(v.id)) continue
    seen.add(v.id)
    out.push(v)
  }
  return out
}

/** The search page to read (English titles and counts, so the parsers and the ranking read them the same way). */
export function resultsPageUrl(q: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`
}

/* ----------------------------------------------------------------------------------------- the YouTube Data API */

const API = 'https://www.googleapis.com/youtube/v3'

export function apiSearchUrl(q: string, key: string, max = 15): string {
  const p = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: String(max), q, key, relevanceLanguage: 'en' })
  return `${API}/search?${p}`
}

export function apiVideosUrl(ids: string[], key: string): string {
  const p = new URLSearchParams({ part: 'snippet,contentDetails,statistics', id: ids.join(','), key })
  return `${API}/videos?${p}`
}

/** A Data API error ({ error: { code, message, errors: [{ reason }] } }) in plain words, or null. */
export function apiError(json: unknown): string | null {
  const e = obj(obj(json)?.error)
  if (!e) return null
  const reason = str(obj(arr(e.errors)[0])?.reason) ?? ''
  if (/quota/i.test(reason)) return 'The YouTube key has used up today’s searches. Try again tomorrow.'
  if (/keyInvalid|badRequest/i.test(reason) || /API key not valid/i.test(str(e.message) ?? '')) return 'YouTube didn’t accept that key. Check it in Settings.'
  if (/accessNotConfigured|forbidden|ipRefererBlocked|keyExpired/i.test(reason)) return 'That key can’t use the YouTube Data API. Turn the API on for it in Google Cloud.'
  return `YouTube answered with an error (${e.code ?? 'unknown'}).`
}

const days = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 864e5)) : undefined
}

/** search.list -> videos (titles arrive HTML-escaped). */
export function parseApiSearch(json: unknown): Video[] {
  const out: Video[] = []
  for (const it of arr(obj(json)?.items)) {
    const o = obj(it)
    const id = str(obj(o?.id)?.videoId)
    const sn = obj(o?.snippet)
    const title = str(sn?.title)
    if (!id || !title || sn?.liveBroadcastContent === 'upcoming') continue
    out.push({
      id,
      title: decodeHtml(title),
      channel: str(sn?.channelTitle) ? decodeHtml(sn!.channelTitle as string) : undefined,
      ageDays: days(str(sn?.publishedAt)),
      live: sn?.liveBroadcastContent === 'live' || undefined,
      snippet: str(sn?.description) ? decodeHtml(sn!.description as string) : undefined,
    })
  }
  return out
}

export interface ApiDetails {
  seconds?: number
  views?: number
  description?: string
}

/** videos.list -> length, views and the full description (for chapters), by id. */
export function parseApiVideos(json: unknown): Map<string, ApiDetails> {
  const out = new Map<string, ApiDetails>()
  for (const it of arr(obj(json)?.items)) {
    const o = obj(it)
    const id = str(o?.id)
    if (!id) continue
    const views = Number(obj(o?.statistics)?.viewCount)
    out.set(id, {
      seconds: parseDuration(str(obj(o?.contentDetails)?.duration)),
      views: Number.isFinite(views) ? views : undefined,
      description: str(obj(o?.snippet)?.description),
    })
  }
  return out
}

/* ------------------------------------------------------------------------------------------------------ chapters */

/**
 * Chapters from a description, the way YouTube makes them: lines with a timestamp ("0:00 Intro", "(2:15) Sauce",
 * "1:02:03 - Bake"), the first at 0:00, at least three, in order, at least 10 seconds apart. Anything else: none.
 */
export function parseChapters(description: string | undefined, duration?: number): Chapter[] {
  if (!description) return []
  const out: Chapter[] = []
  for (const line of description.split(/\r?\n/)) {
    const m = /^\s*[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*(?:[-–—:|.]\s*)?(.+?)\s*$/.exec(line) ?? /^\s*(.+?)\s*[-–—:|]?\s*[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*$/.exec(line)
    if (!m) continue
    const first = /\d:\d{2}/.test(m[1])
    const time = parseDuration(first ? m[1] : m[2])
    const title = (first ? m[2] : m[1]).replace(/^[-–—:|.\s]+|[-–—:|\s]+$/g, '').trim()
    if (time == null || !title || title.length > 90) continue
    if (duration && time >= duration) continue
    const prev = out[out.length - 1]
    if (prev && time <= prev.at) {
      // a second list (or a recipe's own timings) after the first: stop at the first one
      if (out.length >= 3) break
      continue
    }
    if (prev && time - prev.at < 10) continue
    out.push({ at: time, title })
  }
  return out.length >= 3 && out[0].at === 0 ? out : []
}
