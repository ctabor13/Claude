// Import flow: links and pasted text -> ParsedRecipe -> RecipeDraft, plus the text <-> list
// conversions the editor uses (one ingredient per line, one step per line, "Heading:" lines as groups).
import type { Ingredient, Step } from '../types'
import type { RecipeDraft } from '../store/data'
import { extractRecipeFromHtml, isSectionHeader, parseIngredient, parseRecipeText, type ParsedRecipe } from './parse'
import { fetchText, isNative } from './platform'
import { uid } from './id'

export type ImportErrorKind = 'invalid' | 'offline' | 'blocked' | 'unreachable' | 'notfound' | 'empty'

/** An error whose message is safe to show to the user as is. */
export class ImportError extends Error {
  kind: ImportErrorKind
  constructor(kind: ImportErrorKind, message: string) {
    super(message)
    this.name = 'ImportError'
    this.kind = kind
  }
}

const MESSAGES: Record<ImportErrorKind, string> = {
  invalid: "That doesn't look like a link. Check it and try again.",
  offline: "You're offline right now. Connect to the internet and try again, or paste the recipe text instead.",
  blocked:
    "Browsers don't let web apps read other sites, so links import in the Android app. Paste the recipe text instead and we'll do the rest.",
  unreachable: "We couldn't open that page. It might be private, need a login, or be down for a moment.",
  notfound: "We opened the page but couldn't find a recipe on it. Paste the recipe text instead and we'll sort it out.",
  empty: 'Paste a recipe first.',
}

const importError = (kind: ImportErrorKind) => new ImportError(kind, MESSAGES[kind])

/* ------------------------------------------------------------------ links */

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/i

/** The first http(s) URL in a piece of text, without trailing punctuation. */
export function firstUrl(text: string): string | null {
  const m = URL_RE.exec(text ?? '')
  if (!m) return null
  let url = m[0]
  // Trim punctuation that ends a sentence rather than the URL, and unbalanced closing brackets.
  for (;;) {
    const last = url.at(-1)!
    if (/[.,;:!?…'"”’]/.test(last)) url = url.slice(0, -1)
    else if (last === ')' && count(url, '(') < count(url, ')')) url = url.slice(0, -1)
    else if (last === ']' && count(url, '[') < count(url, ']')) url = url.slice(0, -1)
    else break
  }
  return isHttpUrl(url) ? url : null
}

function count(s: string, ch: string) {
  return s.split(ch).length - 1
}

function isHttpUrl(s: string) {
  try {
    const u = new URL(s)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.')
  } catch {
    return false
  }
}

/**
 * Turns what someone typed into the link field into a URL: adds https:// to "example.com/pie",
 * finds the link inside "Check this out! https://...". Returns null when there is no link.
 */
export function normalizeUrl(input: string): string | null {
  const s = (input ?? '').trim()
  if (!s) return null
  const found = firstUrl(s)
  if (found) return found
  if (/\s/.test(s)) return null
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(s)) {
    const url = 'https://' + s
    return isHttpUrl(url) ? url : null
  }
  return null
}

/** True when the text is nothing but a link (what people paste from a share button). */
export function isJustUrl(text: string): boolean {
  const s = (text ?? '').trim()
  if (!s || /\s/.test(s)) return false
  return normalizeUrl(s) !== null && /^(https?:\/\/|www\.)/i.test(s)
}

/** "Serious Eats" style name for a URL: the host without www, or "@user" for social posts. */
export function sourceNameFor(url?: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^(www|m|mobile)\./, '')
    const handle = /^\/(@[\w.-]+)/.exec(u.pathname)?.[1]
    if (handle && /(^|\.)tiktok\.com$/.test(host)) return handle
    return host
  } catch {
    return null
  }
}

/**
 * Fetches a page and pulls the recipe out of it (JSON-LD / microdata first, then the post caption
 * for Instagram / TikTok style pages). Throws ImportError with a friendly message.
 */
export async function importFromUrl(url: string, corsProxy?: string): Promise<ParsedRecipe> {
  const target = normalizeUrl(url)
  if (!target) throw importError('invalid')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw importError('offline')

  let html: string
  try {
    html = await fetchText(target, corsProxy ? { corsProxy } : undefined)
  } catch (e) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw importError('offline')
    const msg = e instanceof Error ? e.message : ''
    // In a plain browser a failed cross-site fetch is almost always CORS, unless a proxy is set up
    // or the site answered with an HTTP error.
    const answered = /refused|HTTP \d{3}/i.test(msg)
    throw importError(isNative || corsProxy || answered ? 'unreachable' : 'blocked')
  }
  if (!html || !html.trim()) throw importError('notfound')

  const recipe = recipeFromHtml(html, target)
  if (!recipe) throw importError('notfound')
  return recipe
}

/** Exposed for tests: structured data first, then the page's caption/description as text. */
export function recipeFromHtml(html: string, url: string): ParsedRecipe | null {
  let parsed: ParsedRecipe | null = null
  try {
    parsed = extractRecipeFromHtml(html, url)
  } catch {
    parsed = null
  }
  if (!hasRecipe(parsed)) {
    const fromCaption = recipeFromMeta(html)
    if (fromCaption) parsed = fromCaption
  }
  if (!parsed || !hasRecipe(parsed)) return null
  return withSource(parsed, url)
}

function hasRecipe(p: ParsedRecipe | null | undefined): boolean {
  return !!p && (p.ingredients?.length ?? 0) + (p.steps?.length ?? 0) > 0
}

function withSource(p: ParsedRecipe, url: string): ParsedRecipe {
  const out: ParsedRecipe = { ...p, ingredients: p.ingredients ?? [], steps: p.steps ?? [] }
  out.sourceUrl = out.sourceUrl || url
  out.sourceName = out.sourceName || sourceNameFor(out.sourceUrl) || undefined
  if (out.image && !/^(https?:|data:)/.test(out.image)) {
    try {
      out.image = new URL(out.image, url).href
    } catch {
      out.image = undefined
    }
  }
  return out
}

/** Social posts (Instagram, TikTok, Facebook) put the caption in og:description. */
function recipeFromMeta(html: string): ParsedRecipe | null {
  const meta = readMeta(html)
  let caption = meta['og:description'] || meta['twitter:description'] || meta['description'] || ''
  if (!caption) return null
  let handle: string | null = null
  // Instagram: '1,234 likes, 56 comments - someuser on March 3, 2025: "caption…"'
  const ig = /^\s*[\d.,]+[KkMm]?\s+likes?,\s*[\d.,]+[KkMm]?\s+comments?\s*-\s*([\w.]+)\s+on\s+[^:]{3,40}:\s*/.exec(caption)
  if (ig) {
    handle = '@' + ig[1]
    caption = caption.slice(ig[0].length)
  }
  caption = caption.trim().replace(/^["“]/, '').replace(/["”]\.?$/, '')
  if (caption.length < 30) return null

  let parsed: ParsedRecipe
  try {
    parsed = parseRecipeText(caption)
  } catch {
    return null
  }
  if (!hasRecipe(parsed) || parsed.ingredients.length < 2) return null
  const ogTitle = (meta['og:title'] || '').replace(/\s*[|•·-]\s*(Instagram|TikTok|Facebook)\b.*$/i, '').trim()
  if (!parsed.title && ogTitle && !/ on (Instagram|TikTok)/i.test(ogTitle)) parsed.title = ogTitle
  if (!parsed.image && meta['og:image']) parsed.image = meta['og:image']
  if (!parsed.sourceName && handle) parsed.sourceName = handle
  return parsed
}

function readMeta(html: string): Record<string, string> {
  const out: Record<string, string> = {}
  const tagRe = /<meta\b[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(html))) {
    const tag = m[0]
    const key = attr(tag, 'property') || attr(tag, 'name')
    const content = attr(tag, 'content')
    if (key && content != null && !(key.toLowerCase() in out)) out[key.toLowerCase()] = decodeEntities(content)
  }
  return out
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', deg: '°', frac12: '½', frac14: '¼', frac34: '¾' }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : all
      } catch {
        return all
      }
    }
    return NAMED[e.toLowerCase()] ?? all
  })
}

/* ------------------------------------------------------------------- text */

/**
 * Parses a pasted caption / message / note. The first link in the text (if any) becomes the source.
 * Throws ImportError('empty') for blank text.
 */
export function importFromText(text: string, opts: { sourceUrl?: string | null } = {}): ParsedRecipe {
  const clean = (text ?? '').replace(/\r\n?/g, '\n').replace(/[\u200B-\u200D\uFEFF]/g, '')
  if (!clean.trim()) throw importError('empty')
  const link = firstUrl(clean)
  // Don't let a link line become the title or an ingredient.
  const body = link && !opts.sourceUrl ? clean.replace(link, '').trim() : clean
  let parsed: ParsedRecipe
  try {
    parsed = parseRecipeText(body || clean)
  } catch {
    parsed = { ingredients: [], steps: [] }
  }
  const out: ParsedRecipe = { ...parsed, ingredients: parsed.ingredients ?? [], steps: parsed.steps ?? [] }
  const src = opts.sourceUrl || out.sourceUrl || link
  if (src) {
    out.sourceUrl = src
    out.sourceName = out.sourceName || sourceNameFor(src) || undefined
  }
  if (!out.title) {
    const first = (body || clean).split('\n').map((l) => l.trim()).find((l) => l && !URL_RE.test(l))
    if (first && first.length <= 80 && !hasRecipe(out)) out.title = first
  }
  return out
}

/** Quick summary for the live preview while someone pastes. */
export function previewText(text: string): { title: string | null; ingredients: number; steps: number } {
  try {
    const p = importFromText(text)
    return { title: p.title?.trim() || null, ingredients: p.ingredients.length, steps: p.steps.length }
  } catch {
    return { title: null, ingredients: 0, steps: 0 }
  }
}

/* ---------------------------------------------------------- AI import seam
 * Optional "read it with AI" path (Claude reading messy captions and photos of cookbook pages), wired
 * from src/lib/aiImport.ts, which registers a handler at startup and reports it ready once the user has saved an
 * Anthropic API key in Settings. The add sheet then shows a "Read it with AI" tile (photo) and a
 * "Tidy up with AI" button under pasted text, with the same progress / found / error states as link
 * import. The handler resolves to a ParsedRecipe or rejects with an Error whose message is shown to
 * the user as is.
 */
export const AI_IMPORT_ENABLED = true

export interface AiImportInput {
  text?: string
  image?: Blob
  sourceUrl?: string | null
}
export type AiImportHandler = (input: AiImportInput) => Promise<ParsedRecipe>

let aiHandler: AiImportHandler | null = null
let aiReady: () => boolean = () => true
/** `isReady` is checked each time the add sheet renders (e.g. "has the user saved an API key?"). */
export function registerAiImport(handler: AiImportHandler | null, isReady: () => boolean = () => true) {
  aiHandler = handler
  aiReady = isReady
}
export const aiImportHandler = () => aiHandler
export const aiImportAvailable = () => AI_IMPORT_ENABLED && aiHandler !== null && aiReady()

/* ----------------------------------------------------------------- drafts */

/** Cover colours for photos picked before the editor opens (ParsedRecipe has no colour field). */
export const pendingImageColors = new Map<string, string>()

export function draftToRecipe(d: ParsedRecipe): RecipeDraft {
  const ingredients: Ingredient[] = (d.ingredients ?? []).map((i) => ({ ...i, id: uid('i') }))
  const steps: Step[] = (d.steps ?? [])
    .filter((s) => s.text?.trim())
    .map((s) => ({ id: uid('s'), text: s.text.trim(), group: s.group ?? null }))
  const tags = [...new Set((d.tags ?? []).map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))]
  const draft: RecipeDraft = {
    title: d.title?.trim() || 'Untitled recipe',
    description: d.description?.trim() || undefined,
    image: d.image || null,
    imageColor: (d.image && pendingImageColors.get(d.image)) || undefined,
    sourceUrl: d.sourceUrl || null,
    sourceName: d.sourceName || sourceNameFor(d.sourceUrl) || null,
    author: d.author || null,
    servings: d.servings && d.servings > 0 ? Math.round(d.servings) : 4,
    servingsLabel: d.servingsLabel || undefined,
    prepMinutes: d.prepMinutes ?? null,
    cookMinutes: d.cookMinutes ?? null,
    totalMinutes: d.totalMinutes ?? null,
    ingredients,
    steps,
    tags,
    cuisine: d.cuisine || null,
    course: d.course ?? null,
    nutrition: d.nutrition ?? null,
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
  }
  return draft
}

/* ------------------------------------------------- editor text <-> lists */

const BULLET_RE = /^\s*(?:[-–—•*·▪▫◦‣⁃●○■□▢☐✓✔✅➤➜→>]+|\d\uFE0F?\u20E3|🔸|🔹|👉|▶\uFE0F?)\s*/u
const STEP_NUM_RE = /^\s*(?:step\s*)?\d{1,2}\s*[.):–-]\s+|^\s*step\s*\d{1,2}\b\s*[:.-]?\s*|^\s*\d\uFE0F?\u20E3\s*/iu

/** "For the sauce:", "Sauce:", "## Topping", "FOR THE DOUGH" style lines that start a group. */
export function groupHeading(line: string): string | null {
  // Same rules as the importer, minus "ALL CAPS line" (people type in caps in the editor).
  try {
    return isSectionHeader(line, { allowAllCaps: false })
  } catch {
    return simpleHeading(line)
  }
}

function simpleHeading(line: string): string | null {
  let s = line.trim()
  if (!s || s.length > 64) return null
  const md = /^#{1,4}\s+(.+)$/.exec(s)
  if (md) return tidyHeading(md[1])
  if (s.endsWith(':')) {
    s = s.replace(BULLET_RE, '').slice(0, -1).trim()
    // "2 tbsp:" or "Note: …" aren't headings
    if (!s || /^\d/.test(s) || s.split(/\s+/).length > 7) return null
    return tidyHeading(s)
  }
  if (/^for (the )?[a-z]/i.test(s) && !/[.!?,]$/.test(s) && s.split(/\s+/).length <= 6) return tidyHeading(s)
  return null
}

function tidyHeading(s: string) {
  s = s.replace(/[:*_]+$/, '').replace(/^[*_]+/, '').trim()
  // SHOUTED headings read better in sentence case
  if (s.length > 3 && s === s.toUpperCase() && /[A-Z]/.test(s)) s = s.charAt(0) + s.slice(1).toLowerCase()
  return s
}

function headingLine(group: string) {
  return /[:?]$/.test(group) ? group : group + ':'
}

export function ingredientsToText(ings: Pick<Ingredient, 'raw' | 'group' | 'quantity' | 'unit' | 'name' | 'note'>[]): string {
  const out: string[] = []
  let group: string | null = null
  ings.forEach((i, n) => {
    const g = i.group ?? null
    if (g !== group) {
      if (g) {
        if (n > 0) out.push('')
        out.push(headingLine(g))
      } else if (n > 0) out.push('')
      group = g
    }
    out.push(ingredientLine(i))
  })
  return out.join('\n')
}

/** An ingredient line without list decoration ("• 2 eggs" -> "2 eggs"). */
function bare(line: string): string {
  return line.trim().replace(BULLET_RE, '').trim()
}

function ingredientLine(i: Pick<Ingredient, 'raw' | 'quantity' | 'unit' | 'name' | 'note'>): string {
  if (i.raw && bare(i.raw)) return bare(i.raw)
  return [i.quantity ?? '', i.unit ?? '', i.name, i.note ? ', ' + i.note : ''].join(' ').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim()
}

/** One ingredient per line; heading lines become groups. Unchanged lines keep their id (and parse). */
export function textToIngredients(text: string, previous: Ingredient[] = []): Ingredient[] {
  const pool = new Map<string, Ingredient[]>()
  for (const p of previous) {
    const k = bare(p.raw ?? '')
    pool.set(k, [...(pool.get(k) ?? []), p])
  }
  const out: Ingredient[] = []
  let group: string | null = null
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const h = groupHeading(line)
    if (h) {
      group = h
      continue
    }
    const clean = bare(line)
    if (!clean) continue
    const prev = pool.get(clean)?.shift()
    if (prev) {
      out.push({ ...prev, group })
      continue
    }
    let parsed: Omit<Ingredient, 'id'>
    try {
      parsed = parseIngredient(clean, group)
    } catch {
      parsed = { raw: clean, quantity: null, unit: null, name: clean }
    }
    out.push({ ...parsed, raw: clean, group, id: uid('i') })
  }
  return out
}

/** Steps separated by blank lines; a group heading sits directly above its first step. */
export function stepsToText(steps: Pick<Step, 'text' | 'group'>[]): string {
  const out: string[] = []
  let group: string | null = null
  for (const s of steps) {
    const g = s.group ?? null
    out.push(g !== group && g ? headingLine(g) + '\n' + s.text.trim() : s.text.trim())
    group = g
  }
  return out.join('\n\n')
}

/** Strips "1.", "Step 2:", "3)" and bullets from the start of a step. */
export function stripStepNumber(line: string): string {
  return line.replace(STEP_NUM_RE, '').replace(BULLET_RE, '').trim()
}

/**
 * One step per line (blank lines between steps are fine). Leading numbers are dropped; heading lines
 * become groups; a line that obviously continues the previous sentence (hard-wrapped paste) is joined.
 * Unchanged steps keep their id.
 */
export function textToSteps(text: string, previous: Step[] = []): Step[] {
  const pool = new Map<string, Step[]>()
  for (const p of previous) {
    const k = p.text.trim()
    pool.set(k, [...(pool.get(k) ?? []), p])
  }
  const texts: { text: string; group: string | null }[] = []
  let group: string | null = null
  let prevBlank = true
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      prevBlank = true
      continue
    }
    const h = groupHeading(line)
    if (h && !/[.!?]\s/.test(line)) {
      group = h
      prevBlank = true
      continue
    }
    const numbered = STEP_NUM_RE.test(line) || BULLET_RE.test(line)
    const body = stripStepNumber(line)
    if (!body) continue
    const last = texts[texts.length - 1]
    if (last && !prevBlank && !numbered && /^[a-z(]/.test(body) && !/[.!?:)]$/.test(last.text)) {
      last.text += ' ' + body
    } else {
      texts.push({ text: body, group })
    }
    prevBlank = false
  }
  return texts.map(({ text: t, group: g }) => {
    const prev = pool.get(t)?.shift()
    return prev ? { ...prev, text: t, group: g } : { id: uid('s'), text: t, group: g }
  })
}
