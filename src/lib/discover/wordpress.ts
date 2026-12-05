// WordPress source: the REST API every WordPress site ships with (developer.wordpress.org/rest-api).
//   GET https://<host>/wp-json/wp/v2/posts?search=<q>&orderby=relevance&per_page=10&_embed=wp:featuredmedia&_fields=...
// answers an array of posts: { id, link, title: { rendered }, excerpt: { rendered }, _embedded: { 'wp:featuredmedia':
// [{ source_url, media_details: { sizes: { medium_large: { source_url, width } ... } } }] } }.
//
// - `search` matches posts with every word somewhere in the title, excerpt or text (a LIKE '%word%' each), so
//   "crockpot" finds "Crockpot" but not "Crock Pot" or "slow cooker": query.ts sends those as extra searches.
// - `orderby=relevance` (valid only with `search`) puts whole-phrase and all-words title matches first, then by date;
//   rank.ts re-scores anyway. The default order is by date.
// - `_fields` keeps the answer small. The docs (Global Parameters, "_fields") say that to combine it with `_embed`,
//   both `_links` and `_embedded` must be in the list, or the embedded photo is lost (core tickets #49985, #59552).
//   `_embed=wp:featuredmedia` (a link relation, WP 5.4+) embeds only the photo; older versions embed everything.
// - A site whose answer to that fails in a way asking differently might fix (HTTP 400/500, junk, posts without
//   links) is asked again without `_fields` (search.ts). Jetpack's `jetpack_featured_media_url` and Yoast's
//   `yoast_head_json.og_image` are fallbacks for the photo when the media item isn't embedded.
import type { DiscoverResult } from './types'
import type { WpSite } from './sites'
import { canonicalUrl } from './merge'
import { tidyExcerpt, tidyTitle } from './text'
import { htmlAnswer, SourceError, wpErrorAnswer } from './status'

export const WP_PER_PAGE = 10

const FIELDS = ['id', 'link', 'title', 'excerpt', 'featured_media', 'jetpack_featured_media_url', 'yoast_head_json.og_image', '_links', '_embedded']

export interface WpSearchOptions {
  perPage?: number
  /** ask only for the fields used (default); false asks for whole posts, for sites that trip over `_fields` */
  fields?: boolean
}

export function wpSearchUrl(site: WpSite, query: string, { perPage = WP_PER_PAGE, fields = true }: WpSearchOptions = {}): string {
  const params = new URLSearchParams({
    search: query.trim(),
    per_page: String(perPage),
    orderby: 'relevance',
    _embed: 'wp:featuredmedia',
  })
  if (fields) params.set('_fields', FIELDS.join(','))
  return `https://${site.host}/wp-json/wp/v2/posts?${params}`
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

function httpUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined
  try {
    const u = new URL(v.trim())
    if (u.protocol === 'http:') u.protocol = 'https:' // the app is https: plain-http photos would be blocked
    return u.protocol === 'https:' ? u.href : undefined
  } catch {
    return undefined
  }
}

/** Big enough for a card at 3x and the preview's hero, without downloading the original (often 2000px+). */
const IDEAL_WIDTH = 600

/** The post's featured photo, in the smallest size at least ~600px wide. */
export function wpImage(post: Json): string | undefined {
  const embedded = isObj(post._embedded) ? post._embedded['wp:featuredmedia'] : undefined
  const media = Array.isArray(embedded) ? embedded[0] : undefined
  // A media item the site keeps private comes back as an error object ({ code, message, data }).
  if (isObj(media) && !media.code) {
    const details = isObj(media.media_details) ? media.media_details : {}
    const sizes = isObj(details.sizes) ? details.sizes : {}
    const options = Object.values(sizes)
      .filter(isObj)
      .map((s) => ({ url: httpUrl(s.source_url), width: Number(s.width) || 0 }))
      .filter((s): s is { url: string; width: number } => !!s.url && s.width > 0)
      .sort((a, b) => a.width - b.width)
    const pick = options.find((s) => s.width >= IDEAL_WIDTH) ?? options.at(-1)
    const url = pick?.url ?? httpUrl(media.source_url)
    if (url) return url
  }
  const jetpack = httpUrl(post.jetpack_featured_media_url)
  if (jetpack) return jetpack
  const yoast = isObj(post.yoast_head_json) ? post.yoast_head_json.og_image : undefined
  if (Array.isArray(yoast) && isObj(yoast[0])) return httpUrl(yoast[0].url)
  return undefined
}

function rendered(v: unknown): unknown {
  return isObj(v) ? v.rendered : v
}

function toResult(post: Json, site: WpSite): DiscoverResult | null {
  const url = httpUrl(post.link)
  const title = tidyTitle(rendered(post.title))
  if (!url || !title) return null
  const excerpt = tidyExcerpt(rendered(post.excerpt))
  const image = wpImage(post)
  return {
    key: canonicalUrl(url),
    kind: 'wordpress',
    site: site.host,
    siteName: site.name,
    url,
    title,
    ...(image ? { image } : {}),
    ...(excerpt ? { excerpt } : {}),
  }
}

/**
 * JSON from an answer that may have junk before it: a byte-order mark, or a PHP notice a plugin printed ahead of the
 * JSON ("<br /><b>Warning</b>: ... [{...}]"). Undefined when there is no JSON in it.
 */
function parseJsonBody(text: string): unknown {
  const s = text.replace(/^\uFEFF/, '').trim()
  try {
    return JSON.parse(s)
  } catch {
    const at = s.search(/\[\s*(?:\{|\])/)
    if (at > 0) {
      try {
        return JSON.parse(s.slice(at))
      } catch {
        /* not JSON after all */
      }
    }
    return undefined
  }
}

/**
 * The posts in a search answer as results, or a SourceError saying what the answer was instead: a bot check or web
 * page (blocked), a REST error (blocked when the API is closed to visitors), or something unreadable.
 */
export function readWpPosts(body: unknown, site: WpSite): DiscoverResult[] {
  let data = body
  if (typeof body === 'string') {
    data = parseJsonBody(body)
    if (data === undefined) {
      if (/^\s*</.test(body)) throw htmlAnswer(body)
      throw new SourceError('unreachable', body.trim() ? 'unreadable answer' : 'empty answer', true)
    }
  }
  if (!Array.isArray(data)) {
    if (typeof data === 'object' && data !== null && 'code' in data) throw wpErrorAnswer(data as Json)
    throw new SourceError('unreachable', 'unexpected answer', true)
  }
  const out = data.flatMap((post) => (isObj(post) ? (toResult(post, site) ?? []) : []))
  // Posts came back but none with a link and title: `_fields` was misread somewhere. Worth asking without it.
  if (data.length && !out.length) throw new SourceError('unreachable', 'posts without links', true)
  return out
}

/** Like readWpPosts, but anything unexpected (an error object, HTML, a login page) gives []. */
export function parseWpPosts(body: unknown, site: WpSite): DiscoverResult[] {
  try {
    return readWpPosts(body, site)
  } catch {
    return []
  }
}
