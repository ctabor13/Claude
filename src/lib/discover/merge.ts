// Combining the sources' answers into one list: the best matches first (rank.ts), no site flooding it, and the same
// recipe never twice.
import type { DiscoverResult } from './types'
import { normTitle } from './text'
import { analyzeQuery, type QueryInfo } from './query'
import { bandOf, BANDS, scoreLists } from './rank'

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
 * One list from each source's answer. Off-topic results, roundups and other proteins are left out; the rest go best
 * first, in bands of similar scores, and within a band in turns from each site, so one site can't flood the top.
 * Repeats are dropped.
 */
export function mergeResults(lists: DiscoverResult[][], query: string | QueryInfo): DiscoverResult[] {
  const info = typeof query === 'string' ? analyzeQuery(query) : query
  const scored = scoreLists(lists, info)
  const out: DiscoverResult[] = []
  for (let band = 0; band <= BANDS.length; band++) {
    out.push(...interleave(scored.map((l) => l.filter((x) => bandOf(x.score) === band).map((x) => x.r))))
  }
  return dedupe(out)
}

/**
 * For results that arrive while the list is already on screen: the first `keep` shown stay where they are (what the
 * eye is on doesn't jump); everything after them is ranked again with the newcomers.
 */
export function appendMerged(shown: DiscoverResult[], lists: DiscoverResult[][], query: string | QueryInfo, keep = shown.length): DiscoverResult[] {
  const seen = new Set<string>()
  const head = dedupe(shown.slice(0, keep), seen)
  const tail = dedupe([...mergeResults(lists, query), ...shown.slice(keep)], seen)
  const next = [...head, ...tail]
  return next.length === shown.length && next.every((r, i) => r.key === shown[i].key) ? shown : next
}
