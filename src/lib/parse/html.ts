// Extract a recipe from a web page: JSON-LD, then microdata, then Open Graph + page text.

import type { Nutrition } from '../../types'
import { parseDuration } from './duration'
import { parseIngredient } from './ingredient'
import { courseFrom, fixShouting, nutrientKey, nutrientValue, parseServings, toTags, type ParsedStep } from './meta'
import { parseRecipeText, type ParsedRecipe } from './text'
import { cleanText, collapseSpaces } from './util'

type Json = unknown
type JsonObject = Record<string, unknown>

const isObject = (v: Json): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)
const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

/** Parse a JSON-LD block, tolerating the usual CMS damage (raw newlines, trailing commas, HTML comments). */
function parseJsonLd(text: string): Json {
  const t = text
    .trim()
    .replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)/, '')
    .replace(/(?:-->|\/\/\s*\]\]>|\]\]>)\s*$/, '')
    .trim()
  try {
    return JSON.parse(t)
  } catch {
    try {
      return JSON.parse(t.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([}\]])/g, '$1'))
    } catch {
      return null
    }
  }
}

function typesOf(node: JsonObject): string[] {
  return asArray(node['@type'] as string | string[]).filter((t): t is string => typeof t === 'string')
}

function isRecipe(node: JsonObject): boolean {
  return typesOf(node).some((t) => /(?:^|[/:])Recipe$/i.test(t))
}

/** Walk any JSON-LD shape (arrays, @graph, mainEntity, nested values) collecting nodes. */
function collectNodes(root: Json, out: JsonObject[], depth = 0): void {
  if (depth > 12 || root == null) return
  if (Array.isArray(root)) {
    for (const r of root) collectNodes(r, out, depth + 1)
    return
  }
  if (!isObject(root)) return
  out.push(root)
  for (const [key, value] of Object.entries(root)) {
    if (key === 'recipeIngredient' || key === 'recipeInstructions' || key === 'nutrition') continue
    if (typeof value === 'object' && value !== null) collectNodes(value, out, depth + 1)
  }
}

function text(v: Json): string {
  if (typeof v === 'string') return cleanText(v)
  if (typeof v === 'number') return String(v)
  return ''
}

function firstText(v: Json): string {
  for (const item of asArray(v)) {
    const t = isObject(item) ? text(item.name ?? item['@value'] ?? item.text) : text(item)
    if (t) return t
  }
  return ''
}

/** Resolve {"@id": "..."} references against the graph. */
function resolve(v: Json, ids: Map<string, JsonObject>): Json {
  if (isObject(v) && typeof v['@id'] === 'string' && Object.keys(v).length === 1) return ids.get(v['@id']) ?? v
  if (Array.isArray(v)) return v.map((x) => resolve(x, ids))
  return v
}

/** Every picture a node lists, biggest first (a WordPress recipe card often lists a 225x225 crop first). */
function imageUrls(v: Json, ids: Map<string, JsonObject>): string[] {
  const found: { url: string; area: number; n: number }[] = []
  for (const item of asArray(resolve(v, ids))) {
    let url = ''
    let area = 0
    if (typeof item === 'string') url = item.trim()
    else if (isObject(item)) {
      // An ImageObject's "@id" is often "https://site/#primaryimage", not an image.
      const id = item['@id']
      url = [item.url, item.contentUrl, id].flat().find((u): u is string => typeof u === 'string' && !!u.trim() && !(u === id && u.includes('#')))?.trim() ?? ''
      const w = Number(item.width), h = Number(item.height)
      if (w > 0) area = w * (h > 0 ? h : w * 0.75)
    }
    if (!url || found.some((f) => f.url === url)) continue
    found.push({ url, area: area || sizeFromName(url), n: found.length })
  }
  return found.sort((a, b) => b.area - a.area || a.n - b.n).map((f) => f.url)
}

/** "dish-500x375.jpg" is 500 by 375; a name without a size is usually the original upload, so it ranks as large. */
function sizeFromName(url: string): number {
  const m = /[-_](\d{2,4})x(\d{2,4})(?=\.[a-z]{3,4}(?:[?#]|$))/i.exec(url)
  return m ? Number(m[1]) * Number(m[2]) : 900_000
}

function personName(v: Json, ids: Map<string, JsonObject>): string {
  for (const item of asArray(resolve(v, ids))) {
    if (typeof item === 'string') return cleanText(item)
    if (isObject(item) && item.name) return firstText(item.name)
  }
  return ''
}

/** Turn recipeInstructions in any of its shapes into steps. */
function readInstructions(v: Json, group: string | null, out: ParsedStep[], depth = 0): void {
  if (depth > 6 || v == null) return
  if (typeof v === 'string') {
    for (const line of splitInstructionText(v)) out.push({ text: line, group })
    return
  }
  if (Array.isArray(v)) {
    for (const item of v) readInstructions(item, group, out, depth + 1)
    return
  }
  if (!isObject(v)) return
  const types = typesOf(v)
  const items = v.itemListElement ?? v.steps ?? v.recipeInstructions
  if (types.includes('HowToSection') || (items != null && !v.text)) {
    const name = text(v.name) || null
    readInstructions(items, name ?? group, out, depth + 1)
    return
  }
  const t = text(v.text) || text(v.description) || text(v.name)
  if (t) out.push({ text: stripLeadingNumber(t), group })
}

function stripLeadingNumber(s: string): string {
  return s.replace(/^\s*(?:step\s*)?\d{1,2}\s*[.):]\s+(?=\S)/i, '').trim()
}

/** A single instructions string may hold HTML paragraphs, list items, newlines or "1. ... 2. ...". */
function splitInstructionText(raw: string): string[] {
  const t = cleanText(raw, true)
  let lines = t.split('\n').map((l) => stripLeadingNumber(collapseSpaces(l))).filter(Boolean)
  if (lines.length === 1) {
    const parsed = parseRecipeText(`x\nInstructions\n${lines[0]}`).steps.map((s) => s.text)
    if (parsed.length > 1) lines = parsed
  }
  return lines
}

function readNutrition(v: Json): Nutrition | undefined {
  if (!isObject(v)) return undefined
  const n: Nutrition = {}
  for (const [k, value] of Object.entries(v)) {
    if (k.startsWith('@')) continue
    const key = nutrientKey(k)
    if (!key || n[key] != null) continue
    const num = nutrientValue(key, typeof value === 'string' ? cleanText(value) : value)
    if (num != null) n[key] = num
  }
  return Object.keys(n).length ? n : undefined
}

function fromJsonLd(node: JsonObject, ids: Map<string, JsonObject>, allNodes: JsonObject[]): ParsedRecipe {
  const out: ParsedRecipe = { ingredients: [], steps: [] }
  const title = firstText(node.name) || firstText(node.headline)
  if (title) out.title = title
  const description = text(node.description)
  if (description) out.description = description

  const ingredients = asArray(node.recipeIngredient ?? node.ingredients)
  for (const item of ingredients) {
    for (const line of (typeof item === 'string' ? cleanText(item, true) : text(item)).split('\n')) {
      const clean = collapseSpaces(line)
      if (!clean) continue
      const ing = parseIngredient(clean)
      if (ing.name || ing.quantity != null) out.ingredients.push(ing)
    }
  }
  readInstructions(node.recipeInstructions, null, out.steps)

  const images = imageUrls(node.image ?? node.thumbnailUrl, ids)
  if (images.length) {
    out.image = images[0]
    if (images.length > 1) out.images = images.slice(1)
  }

  for (const y of asArray(node.recipeYield ?? node.yield)) {
    const s = parseServings(typeof y === 'string' ? cleanText(y) : y)
    if (s.servings != null) {
      out.servings ??= s.servings
      if (s.label) out.servingsLabel ??= s.label
    }
  }

  const prep = parseDuration(text(node.prepTime) || null)
  const cook = parseDuration(text(node.cookTime) || null)
  const total = parseDuration(text(node.totalTime) || null)
  if (prep != null && prep > 0) out.prepMinutes = prep
  if (cook != null && cook > 0) out.cookMinutes = cook
  if (total != null && total > 0) out.totalMinutes = total

  const nutrition = readNutrition(resolve(node.nutrition, ids))
  if (nutrition) out.nutrition = nutrition

  const categories = asArray(node.recipeCategory).map(text).filter(Boolean)
  const tags = [...toTags(asArray(node.keywords).map(text).join(',')), ...toTags(categories)]
  if (tags.length) out.tags = [...new Set(tags)]
  const course = courseFrom(categories)
  if (course) out.course = course
  const cuisine = firstText(node.recipeCuisine)
  if (cuisine) out.cuisine = cuisine

  const author = personName(node.author, ids)
  if (author) out.author = author
  let sourceName = personName(node.publisher, ids)
  if (!sourceName) {
    const site = allNodes.find((n) => typesOf(n).some((t) => t === 'WebSite' || t === 'Organization'))
    if (site?.name) sourceName = firstText(site.name)
  }
  if (sourceName) out.sourceName = sourceName
  const url = typeof node.url === 'string' ? node.url : typeof node.mainEntityOfPage === 'string' ? node.mainEntityOfPage : ''
  if (url) out.sourceUrl = url
  return out
}

// ---------------------------------------------------------------------------
// Microdata
// ---------------------------------------------------------------------------

function itemValue(el: Element): string {
  const attr = el.getAttribute('content') ?? el.getAttribute('datetime') ?? el.getAttribute('value')
  if (attr != null) return cleanText(attr)
  const tag = el.tagName.toLowerCase()
  if (tag === 'img' || tag === 'source') return el.getAttribute('src') ?? el.getAttribute('data-src') ?? ''
  if (tag === 'a' || tag === 'link') return el.getAttribute('href') ?? ''
  if (tag === 'meta') return el.getAttribute('content') ?? ''
  return cleanText(blockText(el))
}

/** Elements with this itemprop that belong to `scope` (not to a nested itemscope). */
function props(scope: Element, name: string): Element[] {
  return [...scope.querySelectorAll(`[itemprop~="${name}"]`)].filter((el) => {
    const owner = el.parentElement?.closest('[itemscope]')
    return owner === scope || el === scope
  })
}

function fromMicrodata(scope: Element): ParsedRecipe {
  const out: ParsedRecipe = { ingredients: [], steps: [] }
  const one = (name: string) => {
    const el = props(scope, name)[0]
    return el ? itemValue(el) : ''
  }
  const title = one('name')
  if (title) out.title = title
  const description = one('description')
  if (description) out.description = description

  for (const el of [...props(scope, 'recipeIngredient'), ...props(scope, 'ingredients')]) {
    const line = collapseSpaces(itemValue(el))
    if (!line) continue
    const ing = parseIngredient(line)
    if (ing.name || ing.quantity != null) out.ingredients.push(ing)
  }

  for (const el of props(scope, 'recipeInstructions')) {
    const items = el.querySelectorAll('li, p')
    if (items.length > 1) {
      for (const item of items) {
        const t = stripLeadingNumber(cleanText(blockText(item)))
        if (t) out.steps.push({ text: t })
      }
    } else {
      for (const line of splitInstructionText(blockText(el))) out.steps.push({ text: line })
    }
  }

  const image = one('image')
  if (image) out.image = image
  const servings = parseServings(one('recipeYield') || one('yield'))
  if (servings.servings != null) {
    out.servings = servings.servings
    if (servings.label) out.servingsLabel = servings.label
  }
  const prep = parseDuration(one('prepTime') || null)
  const cook = parseDuration(one('cookTime') || null)
  const total = parseDuration(one('totalTime') || null)
  if (prep) out.prepMinutes = prep
  if (cook) out.cookMinutes = cook
  if (total) out.totalMinutes = total

  const authorEl = props(scope, 'author')[0]
  if (authorEl) {
    const nameEl = authorEl.hasAttribute('itemscope') ? props(authorEl, 'name')[0] : null
    const author = nameEl ? itemValue(nameEl) : itemValue(authorEl)
    if (author) out.author = author
  }
  const cuisine = one('recipeCuisine')
  if (cuisine) out.cuisine = cuisine
  const categories = props(scope, 'recipeCategory').map(itemValue).filter(Boolean)
  const tags = [...toTags(one('keywords')), ...toTags(categories)]
  if (tags.length) out.tags = [...new Set(tags)]
  const course = courseFrom(categories)
  if (course) out.course = course

  const nutritionEl = props(scope, 'nutrition')[0]
  if (nutritionEl) {
    const n: Nutrition = {}
    for (const el of nutritionEl.querySelectorAll('[itemprop]')) {
      const key = nutrientKey(el.getAttribute('itemprop') ?? '')
      if (!key || n[key] != null) continue
      const v = nutrientValue(key, itemValue(el))
      if (v != null) n[key] = v
    }
    if (Object.keys(n).length) out.nutrition = n
  }
  return out
}

// ---------------------------------------------------------------------------
// Page text and meta tags
// ---------------------------------------------------------------------------

const BLOCK_TAGS = new Set([
  'p', 'div', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'tr', 'section', 'article', 'header',
  'footer', 'blockquote', 'pre', 'table', 'dd', 'dt', 'figure', 'figcaption', 'main', 'aside', 'nav',
])
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'button', 'form', 'select', 'input', 'nav', 'footer', 'header', 'aside'])

/** Text content with line breaks at block boundaries. */
function blockText(root: Element, skipChrome = false): string {
  const parts: string[] = []
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? '')
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return
    if (skipChrome && SKIP_TAGS.has(tag)) return
    const block = BLOCK_TAGS.has(tag)
    if (block) parts.push('\n')
    for (const child of el.childNodes) walk(child)
    if (block) parts.push('\n')
  }
  walk(root)
  return parts
    .join('')
    .split('\n')
    .map((l) => collapseSpaces(l))
    .filter(Boolean)
    .join('\n')
}

function metaContent(doc: Document, names: string[], keepNewlines = false): string {
  for (const name of names) {
    const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)
    const content = el?.getAttribute('content')
    if (content && content.trim()) return cleanText(content, keepNewlines)
  }
  return ''
}

const meta = (doc: Document, ...names: string[]) => metaContent(doc, names)

/**
 * A caption flattened onto one line: put sections, emoji bullets and numbered
 * steps back on their own lines so `parseRecipeText` can read it.
 */
function unflattenCaption(caption: string): string {
  if (caption.includes('\n') || caption.length < 120) return caption
  return caption
    .replace(/\s*\b(ingredients|instructions|directions|method|steps|how to make it)\s*:\s*/gi, '\n$1:\n')
    .replace(/\s+(?=(?:\p{Extended_Pictographic}\ufe0f?)+\s*[\d½¼¾⅓⅔\p{L}])/gu, '\n')
    .replace(/\s+(?=[•▪●◦‣⁃]\s)/g, '\n')
    .replace(/\s+-\s+(?=[\d½¼¾⅓⅔])/g, '\n- ')
    .replace(/\s+(?=(?:step\s*)?\d{1,2}[.)]\s+[A-Z])/gi, '\n')
}

/**
 * Social captions arrive wrapped: `12K likes, 34 comments - grandma on March 3, 2024: "Pasta..."`
 * or `TikTok video from Grandma (@grandma): "Pasta..."`. Returns the caption and the handle.
 */
function unwrapCaption(description: string): { caption: string; handle?: string } {
  let d = description.trim()
  let handle: string | undefined
  const ig = /^[\d.,KkMm]+\s+likes?,\s*[\d.,KkMm]+\s+comments?\s*[-–]\s*([\w.]+)\s+on\s+[^:]{3,40}:\s*([\s\S]*)$/.exec(d)
  if (ig) {
    handle = `@${ig[1]}`
    d = ig[2]
  }
  const tt = /^(?:[\d.,KkMm]+\s+likes?,?\s*)?(?:[\d.,KkMm]+\s+comments?\.?\s*)?TikTok video from [^(]*\(@([\w.]+)\):\s*([\s\S]*)$/i.exec(d)
  if (tt) {
    handle = `@${tt[1]}`
    d = tt[2]
  }
  const igPlain = /^([\w.]+) on Instagram:\s*([\s\S]*)$/.exec(d)
  if (igPlain) {
    handle = `@${igPlain[1]}`
    d = igPlain[2]
  }
  d = d.replace(/^["“]\s*/, '').replace(/\s*["”]\.?\s*$/, '')
  return { caption: d, handle }
}

function hostName(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function absolutize(src: string | undefined, base?: string): string | undefined {
  if (!src) return undefined
  const s = src.trim()
  if (!s || s.startsWith('data:')) return s || undefined
  try {
    return base ? new URL(s, base).href : s.startsWith('//') ? `https:${s}` : s
  } catch {
    return s
  }
}

function isRecipeLike(r: ParsedRecipe): boolean {
  return r.ingredients.length >= 2 || (r.ingredients.length >= 1 && r.steps.length >= 1)
}

/**
 * Extract a recipe from a page's HTML.
 *
 * 1. JSON-LD `Recipe` anywhere (arrays, `@graph`, `mainEntity`, `@type` arrays
 *    such as ["Recipe", "NewsArticle"]), with HowToStep / HowToSection
 *    instructions (section names become step groups), images in any shape,
 *    yields, ISO durations, nutrition, keywords and categories (-> tags),
 *    cuisine, author and publisher.
 * 2. Microdata (`itemtype` containing schema.org/Recipe).
 * 3. Open Graph / meta tags plus `parseRecipeText` on the description (Instagram
 *    and TikTok only expose the caption there) or on the main page text.
 *
 * Entities and tags inside strings are cleaned, image URLs are made absolute
 * against `url`, and `sourceName` falls back to the site name or host name.
 * Returns null when nothing recipe-like is found.
 */
export function extractRecipeFromHtml(html: string, url?: string): ParsedRecipe | null {
  if (!html || typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const siteName = meta(doc, 'og:site_name', 'application-name')
  const ogImage = meta(doc, 'og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image')
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? meta(doc, 'og:url')
  const base = url || canonical || undefined

  const twitterImage = meta(doc, 'twitter:image', 'twitter:image:src')
  const finish = (r: ParsedRecipe): ParsedRecipe => {
    // The recipe's own pictures first, then the page's share images: tried in turn when one won't download.
    const pics: string[] = []
    for (const src of [r.image, ...(r.images ?? []), ogImage, twitterImage]) {
      const abs = absolutize(src?.replace(/&amp;/g, '&') || undefined, base)
      if (abs && !pics.includes(abs) && !/\.svg(?:[?#]|$)/i.test(abs)) pics.push(abs)
    }
    r.image = pics[0]
    if (!r.image) delete r.image
    if (pics.length > 1) r.images = pics.slice(1, 6)
    else delete r.images
    r.sourceUrl = url || r.sourceUrl || canonical || undefined
    if (!r.sourceUrl) delete r.sourceUrl
    else r.sourceUrl = absolutize(r.sourceUrl, base)
    if (!r.sourceName) {
      const name = siteName || hostName(r.sourceUrl)
      if (name) r.sourceName = name
    }
    if (r.title) r.title = fixShouting(r.title)
    if (r.totalMinutes == null && r.prepMinutes != null && r.cookMinutes != null) r.totalMinutes = r.prepMinutes + r.cookMinutes
    return r
  }

  // 1. JSON-LD
  const nodes: JsonObject[] = []
  for (const script of doc.querySelectorAll('script')) {
    const type = (script.getAttribute('type') ?? '').toLowerCase()
    if (!type.includes('ld+json')) continue
    collectNodes(parseJsonLd(script.textContent ?? ''), nodes)
  }
  const ids = new Map<string, JsonObject>()
  for (const n of nodes) if (typeof n['@id'] === 'string' && Object.keys(n).length > 1 && !ids.has(n['@id'])) ids.set(n['@id'], n)
  const recipes = nodes.filter(isRecipe)
  if (recipes.length) {
    const parsed = recipes.map((r) => fromJsonLd(r, ids, nodes))
    const best = parsed.find((r) => r.ingredients.length && r.steps.length) ?? parsed.find((r) => r.ingredients.length || r.steps.length)
    if (best) return finish(best)
  }

  // 2. Microdata
  const scope = [...doc.querySelectorAll('[itemscope][itemtype]')].find((el) => /schema\.org\/Recipe\b/i.test(el.getAttribute('itemtype') ?? ''))
  if (scope) {
    const r = fromMicrodata(scope)
    if (r.ingredients.length || r.steps.length) return finish(r)
  }

  // 3. Open Graph caption, then the page text.
  const ogTitle = meta(doc, 'og:title', 'twitter:title') || cleanText(doc.title)
  const ogDescription = metaContent(doc, ['og:description', 'twitter:description', 'description'], true)
  const socialTitle = /\bon Instagram\b|\bTikTok\b|\bFacebook\b|\| Instagram|\bThreads\b/i.test(ogTitle)
  const author = meta(doc, 'author', 'article:author')

  const candidates: { recipe: ParsedRecipe; handle?: string }[] = []
  if (ogDescription) {
    const { caption, handle } = unwrapCaption(ogDescription)
    candidates.push({ recipe: parseRecipeText(unflattenCaption(caption)), handle })
  }
  const main = doc.querySelector('article, main, [role="main"], .entry-content, .post-content, .recipe') ?? doc.body
  if (main) candidates.push({ recipe: parseRecipeText(blockText(main, true)) })

  const hit = candidates.find((c) => isRecipeLike(c.recipe))
  if (!hit) return null
  const r = hit.recipe
  if (ogTitle && !socialTitle) r.title = ogTitle.replace(/\s+[|\-–—]\s+[^|\-–—]{2,40}$/, '').trim() || r.title
  if (!r.title && ogTitle) r.title = ogTitle
  if (hit.handle) r.sourceName ??= hit.handle
  if (author && !r.author) r.author = author
  if (!r.description && ogDescription && hit !== candidates[0]) r.description = collapseSpaces(ogDescription)
  return finish(r)
}
