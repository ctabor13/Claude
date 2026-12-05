// Which pictures to show, and in what order. Every source's finds pass through here:
//   - addresses are tidied (https, absolute) and pictures that can't be a recipe photo are left out: logos, icons,
//     avatars, buttons, tracking pixels, SVG and GIF files, anything known to be small (under MIN_SIDE pixels on its
//     short side) or oddly shaped (taller than 1:1.8 like a Pinterest pin, wider than 2.2:1 like a banner);
//   - the same picture found twice (another size of it, the same file through an image CDN) is kept once;
//   - they are scored: the recipe page's own photo first, then the web search in its own order mixed with recipe
//     sites' photos, then the open photo libraries; matching the recipe's words, a good size and a shape close to the
//     hero's 4:5 count a little.
import type { PhotoCandidate, PhotoQuery, PhotoSourceId } from './types'

/** pictures known to be smaller than this on their short side are left out */
export const MIN_SIDE = 320
/** width / height outside these is too tall or too wide to make a good 4:5 photo */
export const MIN_RATIO = 1 / 1.8
export const MAX_RATIO = 2.2

/** An absolute https address, or undefined. Plain http becomes https (the app is https: http pictures are blocked). */
export function httpsUrl(src: unknown, base?: string): string | undefined {
  if (typeof src !== 'string') return undefined
  const s = src.trim()
  if (!s || s.startsWith('data:') || s.startsWith('blob:')) return undefined
  try {
    const u = base ? new URL(s, base) : new URL(s.startsWith('//') ? 'https:' + s : s)
    if (u.protocol === 'http:') u.protocol = 'https:'
    return u.protocol === 'https:' ? u.href : undefined
  } catch {
    return undefined
  }
}

/** A host to show under a thumbnail: "www.budgetbytes.com" -> "budgetbytes.com". */
export function siteOf(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^(www\d?|m)\./, '')
  } catch {
    return ''
  }
}

/** WordPress and many CMSs name resized copies "photo-768x1024.jpg". */
const SIZE_SUFFIX = /-(\d{2,4})x(\d{2,4})(?=\.(?:jpe?g|png|webp|avif)$)/i
/** Query parameters image CDNs use to resize or re-encode: two addresses differing only in these are one picture. */
const RESIZE_PARAMS = new Set([
  'w', 'h', 'width', 'height', 'resize', 'fit', 'crop', 'quality', 'q', 'auto', 'format', 'fm', 'dpr', 'ssl', 'strip',
  'fl', 'ixlib', 'ixid', 'cs', 'lossy', 'zoom', 'size', 'sz', 'v', 'ver', 'version', 'itok', 'imwidth', 'impolicy', 'scale',
])

/**
 * Identity of a picture for spotting it twice: host without www., path in lower case without a size suffix
 * ("-768x1024") or "-scaled", Jetpack's image CDN (i0.wp.com/<host>/<path>) unwrapped, resize parameters dropped.
 */
export function photoKey(url: string): string {
  try {
    const u = new URL(url)
    let host = u.hostname.toLowerCase().replace(/^(www\d?|m)\./, '')
    let path = u.pathname
    if (/^i\d\.wp\.com$/.test(host)) {
      const m = /^\/([^/]+)(\/.*)$/.exec(path)
      if (m) {
        host = m[1].toLowerCase().replace(/^www\./, '')
        path = m[2]
      }
    }
    try {
      path = decodeURIComponent(path)
    } catch {
      /* keep it encoded */
    }
    path = path.toLowerCase().replace(SIZE_SUFFIX, '').replace(/-scaled(?=\.\w+$)/, '').replace(/@\dx(?=\.\w+$)/, '')
    const keep = [...u.searchParams].filter(([k]) => !RESIZE_PARAMS.has(k.toLowerCase())).sort(([a], [b]) => a.localeCompare(b))
    return host + path + (keep.length ? '?' + new URLSearchParams(keep).toString() : '')
  } catch {
    return url
  }
}

/** The size a "photo-768x1024.jpg" style name says, if any. */
export function sizeFromName(url: string): { width: number; height: number } | undefined {
  try {
    const m = SIZE_SUFFIX.exec(new URL(url).pathname)
    return m ? { width: Number(m[1]), height: Number(m[2]) } : undefined
  } catch {
    return undefined
  }
}

/** Words in a file name or path that mean it is not a photo of food. */
const JUNK_WORD =
  /(?:^|[/_.\-=])(?:logo|logos|icon|icons|favicon|avatar|gravatar|sprite|badge|button|btn|emoji|spinner|loader|loading|placeholder|blank|pixel|spacer|tracking|advert|ads|pinit|pin-it|headshot|signature|author|profile)(?:[/_.\-=]|\d|$)/i
/** Hosts that only serve avatars, ads, tracking pixels or social buttons. */
const JUNK_HOST = /(?:^|\.)(?:gravatar\.com|doubleclick\.net|googlesyndication\.com|facebook\.com|facebook\.net|scorecardresearch\.com|pinterest\.com|addtoany\.com|wp\.com\/latex)$/i

/** A picture that can't be a recipe photo, judged by its address alone. */
export function isJunkUrl(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return true
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return true
  if (JUNK_HOST.test(u.hostname)) return true
  const path = u.pathname.toLowerCase()
  if (/\.(?:svg|gif|ico|bmp|tiff?)$/.test(path)) return true
  if (JUNK_WORD.test(path)) return true
  const named = sizeFromName(url)
  if (named && Math.min(named.width, named.height) < 200) return true
  return false
}

/** Whether a picture's known size and shape can make a hero photo. Unknown sizes pass (the gallery checks on load). */
export function goodShape(width?: number, height?: number, minSide = MIN_SIDE): boolean {
  if (!width || !height) return true
  if (Math.min(width, height) < minSide) return false
  const r = width / height
  return r >= MIN_RATIO && r <= MAX_RATIO
}

export function qualifies(c: PhotoCandidate): boolean {
  return !!c.url && !!c.thumb && !isJunkUrl(c.url) && goodShape(c.width, c.height)
}

/* ------------------------------------------------------------------ query */

const STOP = new Set([
  'the', 'and', 'with', 'for', 'from', 'easy', 'best', 'quick', 'simple', 'recipe', 'recipes', 'homemade', 'my', 'our',
  'your', 'how', 'make', 'to', 'of', 'in', 'on', 'a', 'an', 'copy', 'healthy', 'ultimate', 'perfect', 'favorite',
  'favourite', 'famous', 'minute', 'minutes', 'style',
])

/** A recipe title as search words: no "(copy)", brackets, emoji, "Recipe", "Grandma's" style ownership. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\((?:copy|\d+)\)/gi, ' ')
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\b(?:the\s+)?(?:best|easy|easiest|ultimate|perfect)\b/gi, ' ')
    .replace(/\brecipes?\b/gi, ' ')
    .replace(/[|:\u2013\u2014-]\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The words of a search that matter for matching ("chicken tikka masala" -> chicken, tikka, masala). */
export function queryWords(q: string): string[] {
  return [...new Set(q.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/))].filter(
    (w) => w.length >= 3 && !STOP.has(w),
  )
}

/**
 * What to search for: the typed text, else the recipe's title, with its cuisine in front when the title is short and
 * doesn't name it already ("Curry" + Thai -> "Thai curry"; "Thai green curry" stays as it is).
 */
export function photoQuery(q: PhotoQuery): string {
  const typed = q.text?.trim()
  if (typed) return typed.replace(/\s+/g, ' ')
  const title = cleanTitle(q.title || '')
  const cuisine = q.cuisine?.trim()
  if (!cuisine || !title) return title
  const words = queryWords(title)
  const cw = queryWords(cuisine)
  if (words.length > 3 || !cw.length || cw.every((w) => words.includes(w))) return title
  return `${cuisine} ${title}`
}

/* ---------------------------------------------------------------- scoring */

/** Where each source starts; its own order then counts down from there by STEP per place. */
const BASE: Record<PhotoSourceId, number> = {
  recipe: 100,
  bing: 60,
  duckduckgo: 59,
  discover: 58,
  commons: 40,
  openverse: 38,
  device: 0,
}
const STEP: Record<PhotoSourceId, number> = {
  recipe: 2,
  bing: 0.5,
  duckduckgo: 0.5,
  discover: 0.9,
  commons: 0.8,
  openverse: 0.8,
  device: 0,
}

/** How much of the search's words a picture's title and address mention, 0..1. */
export function relevance(c: PhotoCandidate, words: string[]): number {
  if (!words.length) return 0
  const hay = `${c.title ?? ''} ${c.page ?? ''} ${c.url}`.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  return words.filter((w) => hay.includes(w)).length / words.length
}

/** A score for each picture: source and its place in that source's list, then words, size and shape. */
export function score(c: PhotoCandidate, place: number, words: string[]): number {
  let s = BASE[c.source] - place * STEP[c.source]
  // A picture further down the recipe's own page is often a step photo (raw chicken in a bowl): after the best of the web.
  if (c.source === 'recipe' && !c.main) s = 56 - place * 2
  s += relevance(c, words) * 10
  if (c.width && c.height) {
    const short = Math.min(c.width, c.height)
    if (short >= 900) s += 3
    else if (short >= 600) s += 1.5
    else if (short < 450) s -= 5
    const r = c.width / c.height
    if (r >= 0.7 && r <= 1.6) s += 2
    else if (r < 0.65 || r > 1.9) s -= 4
  }
  return s
}

/**
 * One source's finds, ready to show: the ones that can't be a recipe photo left out, repeats within the list dropped
 * (the earlier and bigger one kept, the other's address kept as a fallback), each scored by its place in the list.
 */
export function prepare(list: PhotoCandidate[], words: string[]): PhotoCandidate[] {
  const out: PhotoCandidate[] = []
  const byKey = new Map<string, PhotoCandidate>()
  let place = 0
  for (const raw of list) {
    if (!qualifies(raw)) continue
    const c: PhotoCandidate = { ...raw, key: raw.key || photoKey(raw.url) }
    const twin = byKey.get(c.key)
    if (twin) {
      absorb(twin, c)
      continue
    }
    c.score = score(c, place++, words)
    byKey.set(c.key, c)
    out.push(c)
  }
  return out
}

/** Keeps another find of the same picture as a fallback address, and its size if it is the bigger one. */
function absorb(keep: PhotoCandidate, other: PhotoCandidate) {
  const alts = new Set(keep.alt ?? [])
  for (const u of [other.url, ...(other.alt ?? [])]) if (u !== keep.url) alts.add(u)
  if (alts.size) keep.alt = [...alts].slice(0, 4)
  if ((other.width ?? 0) > (keep.width ?? 0) && other.height) {
    // The other copy is bigger: use it as the main address, keep ours to fall back on.
    keep.alt = [keep.url, ...(keep.alt ?? []).filter((u) => u !== other.url)].slice(0, 4)
    keep.url = other.url
    keep.width = other.width
    keep.height = other.height
  }
  keep.main ||= other.main
}

/**
 * Adds newly found pictures to the ones on screen. Those on screen keep their places; the new ones are ranked among
 * themselves and go after them. A picture already shown is not added again (its address joins the shown one's
 * fallbacks). Returns the new list and how many were added.
 */
export function appendFound(shown: PhotoCandidate[], found: PhotoCandidate[]): { items: PhotoCandidate[]; added: number } {
  const byKey = new Map(shown.map((c) => [c.key, c]))
  const fresh: PhotoCandidate[] = []
  for (const c of [...found].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const twin = byKey.get(c.key)
    if (twin) {
      absorb(twin, c)
      continue
    }
    byKey.set(c.key, c)
    fresh.push(c)
  }
  return { items: fresh.length ? [...shown, ...fresh] : shown, added: fresh.length }
}

/** Every source's finds ranked together, repeats dropped: for the first screenful. */
export function rankAll(lists: PhotoCandidate[][]): PhotoCandidate[] {
  return appendFound([], lists.flat()).items
}
