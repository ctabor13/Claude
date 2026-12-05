// The recipe's own page (`sourceUrl`): the photos it names for itself, then the big pictures in its text.
//
//   1. JSON-LD Recipe `image` (a URL, an ImageObject, or a list of both; recipe plugins list one photo in several
//      crops: 1:1, 4:3, 16:9), then the page's other ImageObjects (Yoast's "primaryimage") and thumbnailUrl
//   2. og:image, twitter:image, <link rel="image_src">, itemprop="image"
//   3. <img> in the page's content: the biggest srcset entry, lazy-loading attributes (data-src, data-lazy-src,
//      data-srcset), width/height attributes when given; small ones, logos, avatars and buttons left out (rank.ts)
//
// Sizes come from the structured data, the width/height attributes, srcset "w" descriptors or "-768x1024" style names.
import type { PhotoCandidate } from './types'
import { httpsUrl, isJunkUrl, photoKey, siteOf, sizeFromName } from './rank'

type Json = unknown
type JsonObject = Record<string, unknown>
const isObject = (v: Json): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)
const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])

/** content pictures smaller than this (by their attributes) are decoration */
const CONTENT_MIN = 400
const MAX_CONTENT = 12

interface Found {
  url: string
  width?: number
  height?: number
  main: boolean
  title?: string
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseInt(v, 10) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

function parseJsonLd(text: string): Json {
  const t = text.trim().replace(/^\s*(?:<!--|<!\[CDATA\[)/, '').replace(/(?:-->|\]\]>)\s*$/, '')
  try {
    return JSON.parse(t)
  } catch {
    try {
      return JSON.parse(t.replace(/\p{Cc}+/gu, ' ').replace(/,\s*([}\]])/g, '$1'))
    } catch {
      return null
    }
  }
}

function collect(root: Json, out: JsonObject[], depth = 0) {
  if (depth > 10 || root == null) return
  if (Array.isArray(root)) {
    for (const r of root) collect(r, out, depth + 1)
    return
  }
  if (!isObject(root)) return
  out.push(root)
  for (const [k, v] of Object.entries(root)) {
    if (k === 'recipeIngredient' || k === 'recipeInstructions' || k === 'nutrition' || k === 'review' || k === 'author') continue
    if (typeof v === 'object' && v !== null) collect(v, out, depth + 1)
  }
}

function types(n: JsonObject): string[] {
  return asArray(n['@type'] as string | string[]).filter((t): t is string => typeof t === 'string')
}

/** Every picture a JSON-LD `image` value names, with sizes where it gives them. `{"@id"}` references are followed. */
function imagesOf(v: Json, ids: Map<string, JsonObject>, depth = 0): Omit<Found, 'main'>[] {
  if (depth > 3) return []
  const out: Omit<Found, 'main'>[] = []
  for (let item of asArray(v)) {
    if (isObject(item) && typeof item['@id'] === 'string' && Object.keys(item).length === 1) item = ids.get(item['@id']) ?? item
    if (typeof item === 'string') out.push({ url: item })
    else if (Array.isArray(item)) out.push(...imagesOf(item, ids, depth + 1))
    else if (isObject(item)) {
      const id = item['@id']
      const url = [item.url, item.contentUrl, id]
        .flat()
        .find((u): u is string => typeof u === 'string' && !!u.trim() && !(u === id && u.includes('#')))
      if (url) out.push({ url, width: num(item.width), height: num(item.height), title: typeof item.caption === 'string' ? item.caption : undefined })
    }
  }
  return out
}

/** The biggest picture a srcset lists: "a.jpg 300w, b.jpg 1024w" -> b.jpg (1024 wide). */
export function largestFromSrcset(srcset: string | null | undefined): { url: string; width?: number } | undefined {
  if (!srcset) return undefined
  let best: { url: string; width?: number; rank: number } | undefined
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [url, d] = part.trim().split(/\s+/)
    if (!url) continue
    const m = /^(\d+(?:\.\d+)?)([wx])$/.exec(d ?? '')
    const width = m?.[2] === 'w' ? Number(m[1]) : undefined
    const rank = m ? Number(m[1]) * (m[2] === 'x' ? 1000 : 1) : 1
    if (!best || rank > best.rank) best = { url, width, rank }
  }
  return best && { url: best.url, width: best.width }
}

function meta(doc: Document, ...keys: string[]): string[] {
  const out: string[] = []
  for (const k of keys) {
    for (const el of doc.querySelectorAll(`meta[property="${k}"], meta[name="${k}"], meta[itemprop="${k}"]`)) {
      const c = el.getAttribute('content')
      if (c) out.push(c)
    }
  }
  return out
}

/** Where a page's text lives, best guess first; the whole body when none of these is there. */
const CONTENT = ['.wprm-recipe-container', '.tasty-recipes', '.mv-create-card', 'article', 'main', '.entry-content', '.post-content', '[itemprop="articleBody"]']

function contentImages(doc: Document): Found[] {
  const root = CONTENT.map((s) => doc.querySelector(s)).find(Boolean) ?? doc.body
  if (!root) return []
  const out: Found[] = []
  for (const img of root.querySelectorAll('img')) {
    if (img.closest('header, footer, nav, aside, .comment, .comments, .sidebar, .widget, .related, .author, .avatar')) continue
    const set = largestFromSrcset(img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset') || img.getAttribute('srcset'))
    const src =
      set?.url ||
      img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('src') ||
      ''
    if (!src || src.startsWith('data:')) continue
    let width = num(img.getAttribute('width'))
    let height = num(img.getAttribute('height'))
    if (set?.width && width && height) {
      // the srcset's biggest is that much bigger than the attributes, same shape
      height = Math.round((height * set.width) / width)
      width = set.width
    } else if (set?.width) {
      width = set.width
      height = undefined
    }
    if (width && width < CONTENT_MIN) continue
    out.push({ url: src, width, height, main: false, title: img.getAttribute('alt') || undefined })
    if (out.length >= MAX_CONTENT * 2) break
  }
  return out
}

/** Photos of the recipe on its own page, the page's own choice first. Empty when the page has none worth showing. */
export function pagePhotos(html: string, pageUrl: string): PhotoCandidate[] {
  if (!html || typeof DOMParser === 'undefined') return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const found: Found[] = []

  // 1. Structured data
  const nodes: JsonObject[] = []
  for (const s of doc.querySelectorAll('script[type*="ld+json" i]')) collect(parseJsonLd(s.textContent ?? ''), nodes)
  const ids = new Map<string, JsonObject>()
  for (const n of nodes) if (typeof n['@id'] === 'string' && Object.keys(n).length > 1 && !ids.has(n['@id'])) ids.set(n['@id'], n)
  const recipes = nodes.filter((n) => types(n).some((t) => /(?:^|[/:])Recipe$/i.test(t)))
  for (const r of recipes) for (const i of imagesOf(r.image ?? r.thumbnailUrl, ids)) found.push({ ...i, main: true })
  // 2. What the page shows when shared
  for (const u of meta(doc, 'og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src', 'image')) {
    const w = num(meta(doc, 'og:image:width')[0])
    const h = num(meta(doc, 'og:image:height')[0])
    found.push({ url: u, width: w, height: h, main: true })
  }
  const linkImg = doc.querySelector('link[rel="image_src"]')?.getAttribute('href')
  if (linkImg) found.push({ url: linkImg, main: true })
  for (const n of nodes) {
    const t = types(n)
    if (t.includes('ImageObject') && !recipes.length) found.push(...imagesOf(n, ids).map((i) => ({ ...i, main: true })))
    else if (!t.some((x) => /Recipe$/i.test(x)) && (n.primaryImageOfPage || n.thumbnailUrl)) {
      found.push(...imagesOf(n.primaryImageOfPage ?? n.thumbnailUrl, ids).map((i) => ({ ...i, main: true })))
    }
  }
  for (const el of doc.querySelectorAll('[itemprop="image"]')) {
    const u = el.getAttribute('content') || el.getAttribute('src') || el.getAttribute('href')
    if (u) found.push({ url: u, main: true })
  }
  // 3. Pictures in the text
  found.push(...contentImages(doc))

  const base = doc.querySelector('base[href]')?.getAttribute('href') ?? pageUrl
  const site = siteOf(pageUrl)
  const title = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || doc.title || undefined
  const out: PhotoCandidate[] = []
  const seen = new Set<string>()
  let content = 0
  for (const f of found) {
    const url = httpsUrl(f.url, safeBase(base, pageUrl))
    if (!url || isJunkUrl(url)) continue
    const key = photoKey(url)
    if (seen.has(key)) {
      // Another crop of a photo already listed (1:1, 4:3, 16:9): keep its size if it is the bigger one.
      const twin = out.find((c) => c.key === key)
      if (twin && (f.width ?? 0) > (twin.width ?? 0)) Object.assign(twin, { url, thumb: url, width: f.width, height: f.height })
      continue
    }
    if (!f.main && ++content > MAX_CONTENT) continue
    seen.add(key)
    const named = sizeFromName(url)
    out.push({
      key,
      source: 'recipe',
      url,
      thumb: url,
      width: f.width ?? named?.width,
      height: f.width ? f.height : named?.height,
      site,
      page: pageUrl,
      title: f.title || title,
      main: f.main,
    })
  }
  return out
}

function safeBase(base: string, fallback: string): string {
  try {
    return new URL(base, fallback).href
  } catch {
    return fallback
  }
}
