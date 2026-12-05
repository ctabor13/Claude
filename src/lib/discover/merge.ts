// Combining the sources' answers into one list: no site floods it, the same recipe never shows twice, and titles that
// match the whole query come first.
import type { DiscoverResult } from './types'
import { normTitle, titleMatches } from './text'

/** A URL reduced to what identifies the page: https, no www., no query, hash or trailing slash, lower-case host. */
export function canonicalUrl(url: string): string {
  try {
    const u = new URL(url.trim())
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
    const path = u.pathname.replace(/\/+$/, '') || ''
    return `https://${host}${path}`
  } catch {
    return url.trim()
  }
}

/** Round robin: the first of each list, then the second of each... Lists keep their own order. */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = []
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest; i++) {
    for (const l of lists) if (i < l.length) out.push(l[i])
  }
  return out
}

/** Identity for spotting the same recipe twice: its page, and its title on the same site. */
function idsOf(r: DiscoverResult): string[] {
  const ids = ['u:' + canonicalUrl(r.url)]
  const t = normTitle(r.title)
  if (t) ids.push(`t:${r.site.replace(/^www\./, '')}:${t}`)
  return ids
}

/**
 * Drops repeats, keeping the first: the same page (whatever its query string or www.), and the same title from the
 * same site (a re-post, a "(Video)" version). The same dish from two different blogs is two recipes, so both stay.
 */
export function dedupe(results: DiscoverResult[], seen: Set<string> = new Set()): DiscoverResult[] {
  const out: DiscoverResult[] = []
  for (const r of results) {
    const ids = idsOf(r)
    if (ids.some((id) => seen.has(id))) continue
    ids.forEach((id) => seen.add(id))
    out.push(r)
  }
  return out
}

/**
 * One list from each source's answer (each in that source's own relevance order). Results whose title has every word
 * of the query come first, taken in turns from each source; then the rest, in turns too. Repeats are dropped.
 */
export function mergeResults(lists: DiscoverResult[][], query: string): DiscoverResult[] {
  const strong = lists.map((l) => l.filter((r) => titleMatches(r.title, query)))
  const weak = lists.map((l) => l.filter((r) => !titleMatches(r.title, query)))
  return dedupe([...interleave(strong), ...interleave(weak)])
}

/**
 * For results that arrive while the list is already on screen: what is shown keeps its place, and the newcomers
 * (merged among themselves) are added after it.
 */
export function appendMerged(shown: DiscoverResult[], lists: DiscoverResult[][], query: string): DiscoverResult[] {
  const seen = new Set<string>()
  dedupe(shown, seen)
  const fresh = dedupe(mergeResults(lists, query), seen)
  return fresh.length ? [...shown, ...fresh] : shown
}
