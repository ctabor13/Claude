// DuckDuckGo image search: the fallback when Bing answers with nothing usable (in the Android app).
//
// Two requests, as established scrapers make them (ddgs' duckduckgo_images engine and its _extract_vqd):
//   1. GET https://duckduckgo.com/?q=<q>&iax=images&ia=images     an HTML page holding a token: vqd="4-1234..."
//                                                                  (or vqd=4-1234...& or vqd='4-1234...')
//   2. GET https://duckduckgo.com/i.js?l=us-en&o=json&q=<q>&vqd=<token>&f=,,,type:photo,,&p=1[&s=<offset>]
//      with Referer: https://duckduckgo.com/, answering
//      { results: [{ title, image, thumbnail, url, height, width, source }], next: "i.js?...&s=100..." }
// p=1 is safe search on. A page holds up to 100 pictures; `s` is the offset of the next page.
import type { PhotoCandidate } from './types'
import { httpsUrl, photoKey, siteOf } from './rank'

export const DDG_PAGE = 100
export const DDG_HEADERS = { Referer: 'https://duckduckgo.com/', Accept: 'application/json, text/javascript, */*; q=0.01' }

export function ddgTokenUrl(query: string): string {
  return `https://duckduckgo.com/?${new URLSearchParams({ q: query.trim(), iax: 'images', ia: 'images' })}`
}

/** The search token in DuckDuckGo's page, or null when there is none (a bot check, a changed page). */
export function readVqd(html: string): string | null {
  for (const re of [/vqd="([^"]+)"/, /vqd='([^']+)'/, /vqd=([\d-]+)&/, /"vqd"\s*:\s*"([^"]+)"/]) {
    const m = re.exec(html)
    if (m?.[1] && m[1].length < 200) return m[1]
  }
  return null
}

export function ddgImagesUrl(query: string, vqd: string, page = 0): string {
  const params = new URLSearchParams({ l: 'us-en', o: 'json', q: query.trim(), vqd, f: ',,,type:photo,,', p: '1' })
  if (page > 0) params.set('s', String(page * DDG_PAGE))
  return `https://duckduckgo.com/i.js?${params}`
}

interface DdgResult {
  title?: string
  image?: string
  thumbnail?: string
  url?: string
  width?: number
  height?: number
}

/** The pictures in one answer, and whether DuckDuckGo has a next page. */
export function parseDdg(body: unknown): { photos: PhotoCandidate[]; more: boolean } {
  let data = body
  if (typeof body === 'string') {
    try {
      data = JSON.parse(body)
    } catch {
      return { photos: [], more: false }
    }
  }
  if (typeof data !== 'object' || data === null) return { photos: [], more: false }
  const { results, next } = data as { results?: unknown; next?: unknown }
  const photos: PhotoCandidate[] = []
  for (const r of Array.isArray(results) ? (results as DdgResult[]) : []) {
    const url = httpsUrl(r?.image)
    const thumb = httpsUrl(r?.thumbnail) ?? url
    if (!url || !thumb) continue
    const page = httpsUrl(r.url)
    photos.push({
      key: photoKey(url),
      source: 'duckduckgo',
      url,
      thumb,
      alt: thumb !== url ? [thumb] : undefined,
      width: Number(r.width) || undefined,
      height: Number(r.height) || undefined,
      site: siteOf(page) || siteOf(url),
      page,
      title: typeof r.title === 'string' ? r.title : undefined,
    })
  }
  return { photos, more: typeof next === 'string' && !!next }
}
