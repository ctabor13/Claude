// WordPress source: the REST API every WordPress site ships with (developer.wordpress.org/rest-api).
//   GET https://<host>/wp-json/wp/v2/posts?search=<q>&orderby=relevance&per_page=8&_embed=wp:featuredmedia&_fields=...
// answers an array of posts: { id, link, title: { rendered }, excerpt: { rendered }, _embedded: { 'wp:featuredmedia':
// [{ source_url, media_details: { sizes: { medium_large: { source_url, width } ... } } }] } }.
// `_fields` keeps the answer small; `_links` must be in it for `_embed` to work. Jetpack's `jetpack_featured_media_url`
// and Yoast's `yoast_head_json.og_image` are fallbacks for the photo when the media item isn't embedded.
import type { DiscoverResult } from './types'
import type { WpSite } from './sites'
import { canonicalUrl } from './merge'
import { isRoundup, tidyExcerpt, tidyTitle } from './text'

export const WP_PER_PAGE = 8

const FIELDS = ['id', 'link', 'title', 'excerpt', 'featured_media', 'jetpack_featured_media_url', 'yoast_head_json.og_image', '_links', '_embedded']

export function wpSearchUrl(site: WpSite, query: string, perPage = WP_PER_PAGE): string {
  const params = new URLSearchParams({
    search: query.trim(),
    per_page: String(perPage),
    orderby: 'relevance',
    _embed: 'wp:featuredmedia',
    _fields: FIELDS.join(','),
  })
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

/** The posts in a search answer as results. Anything unexpected (an error object, HTML, a login page) gives []. */
export function parseWpPosts(body: unknown, site: WpSite): DiscoverResult[] {
  let data = body
  if (typeof body === 'string') {
    try {
      data = JSON.parse(body.replace(/^﻿/, ''))
    } catch {
      return []
    }
  }
  if (!Array.isArray(data)) return []
  const out: DiscoverResult[] = []
  for (const post of data) {
    if (!isObj(post)) continue
    const url = httpUrl(post.link)
    const title = tidyTitle(rendered(post.title))
    if (!url || !title || isRoundup(title)) continue
    const excerpt = tidyExcerpt(rendered(post.excerpt))
    const image = wpImage(post)
    out.push({
      key: canonicalUrl(url),
      kind: 'wordpress',
      site: site.host,
      siteName: site.name,
      url,
      title,
      ...(image ? { image } : {}),
      ...(excerpt ? { excerpt } : {}),
    })
  }
  return out
}
