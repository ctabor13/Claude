// Import flow: links and pasted text -> ParsedRecipe -> RecipeDraft, plus the text <-> list
// conversions the editor uses (one ingredient per line, one step per line, "Heading:" lines as groups).
import type { Ingredient, Step } from '../types'
import type { RecipeDraft } from '../store/data'
import { extractRecipeFromHtml, isSectionHeader, parseIngredient, parseRecipeText, type ParsedRecipe } from './parse'
import { fetchImage, fetchPage, fetchText, isNative } from './platform'
import { storeImage } from './images'
import { uid } from './id'
import {
  cleanCaption, instagramCode, isTikTokPostUrl, originalRecipeLink, parseInstagramEmbed, parseInstagramMeta, parseTikTokOembed,
  parseTikTokPage, parseYouTubeOembed, parseYouTubeWatch, pickSubtitle, recipeLinks, socialKind, subtitleText, youtubeId,
  type SocialKind, type SocialPost, type SubtitleLink,
} from './social'
import { recipeFromTranscript, titleFromCaption } from './transcript'

export type ImportErrorKind = 'invalid' | 'offline' | 'blocked' | 'unreachable' | 'notfound' | 'nocaption' | 'empty'

/** An error whose message is safe to show to the user as is. */
export class ImportError extends Error {
  kind: ImportErrorKind
  /** For 'nocaption': the video's caption, so the user can edit it into a recipe. */
  caption?: string
  constructor(kind: ImportErrorKind, message: string, caption?: string) {
    super(message)
    this.name = 'ImportError'
    this.kind = kind
    this.caption = caption
  }
}

const MESSAGES: Record<ImportErrorKind, string> = {
  invalid: "That doesn't look like a link. Check it and try again.",
  offline: "You're offline right now. Connect to the internet and try again, or paste the recipe text instead.",
  blocked:
    "Browsers don't let web apps read other sites, so links import in the Android app. Paste the recipe text instead and we'll do the rest.",
  unreachable: "We couldn't open that page. It might be private, need a login, or be down for a moment.",
  notfound: "We opened the page but couldn't find a recipe on it. Paste the recipe text instead and we'll sort it out.",
  nocaption: "This video's caption doesn't include the recipe. It may be spoken in the video, or behind a \"link in bio\".",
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
 * Where an import is up to, for progress bars (lib/importProgress.ts). In order: 'fetch' (a recipe site) or 'video'
 * (a TikTok / Instagram / YouTube post) as it starts; then 'read' once the page is in, or 'caption' / 'ai' for a post;
 * 'found' with the recipe as soon as it is read; 'photo' while its photo is saved on the device.
 */
export type ImportProgressEvent =
  | { stage: 'fetch' | 'video' | 'read' | 'caption' | 'ai' | 'photo' }
  | { stage: 'found'; recipe: ParsedRecipe }
export type ImportProgressHandler = (e: ImportProgressEvent) => void

/**
 * Fetches a page and pulls the recipe out of it (JSON-LD / microdata first, then the post caption
 * for Instagram / TikTok style pages). Throws ImportError with a friendly message.
 */
export async function importFromUrl(
  url: string,
  corsProxy?: string,
  opts: { onProgress?: ImportProgressHandler } = {},
): Promise<ParsedRecipe> {
  const target = normalizeUrl(url)
  if (!target) throw importError('invalid')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw importError('offline')

  const report = progressReporter(opts.onProgress)
  const kind = socialKind(target)
  const video = kind === 'tiktok' || kind === 'instagram' || kind === 'youtube'
  report({ stage: video ? 'video' : 'fetch' })
  const recipe = video ? await importVideo(kind, target, corsProxy, report) : await importPage(target, corsProxy, report)
  report({ stage: 'found', recipe })
  return keepImageLocally(recipe, report)
}

/** Progress callbacks never break an import. */
function progressReporter(cb?: ImportProgressHandler): ImportProgressHandler {
  return (e) => {
    try {
      cb?.(e)
    } catch {
      /* a broken progress bar must not stop the import */
    }
  }
}

/** A recipe site (or anything else): structured data first, then the page's description as a caption. */
async function importPage(target: string, corsProxy: string | undefined, report: ImportProgressHandler): Promise<ParsedRecipe> {
  let html: string
  try {
    html = await fetchText(target, corsProxy ? { corsProxy } : undefined)
  } catch (e) {
    throw fetchFailed(e, corsProxy)
  }
  if (!html || !html.trim()) throw importError('notfound')
  report({ stage: 'read' })

  const recipe = recipeFromHtml(html, target)
  if (!recipe) throw importError('notfound')
  return recipe
}

function fetchFailed(e: unknown, corsProxy?: string): ImportError {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return importError('offline')
  const msg = e instanceof Error ? e.message : ''
  // In a plain browser a failed cross-site fetch is almost always CORS, unless a proxy is set up
  // or the site answered with an HTTP error.
  const answered = /refused|HTTP \d{3}/i.test(msg)
  return importError(isNative || corsProxy || answered ? 'unreachable' : 'blocked')
}

/* ------------------------------------------------------------------ video */

/**
 * TikTok, Instagram and YouTube: read the post's caption through the site's public route (social.ts), then
 * 1. follow a link in the caption to a written recipe (blogs with structured data),
 * 2. read the caption itself as a recipe,
 * 3. if that comes out thin and the user has saved an AI key, let Claude read the caption.
 * When the caption simply has no recipe, throws ImportError('nocaption') carrying the caption.
 */
async function importVideo(kind: SocialKind, target: string, corsProxy: string | undefined, report: ImportProgressHandler): Promise<ParsedRecipe> {
  const opts = corsProxy ? { corsProxy } : undefined
  let post: SocialPost | null
  try {
    post = await readVideoPost(kind, target, opts)
  } catch (e) {
    throw fetchFailed(e, corsProxy)
  }
  if (!post) throw importError('unreachable')
  report({ stage: 'caption' })

  // 1. "Full recipe: https://myblog.com/..." in the description.
  for (const link of recipeLinks(post.caption, 2)) {
    try {
      const html = await fetchText(link, opts)
      const linked = extractRecipeFromHtml(html, link)
      if (linked && (linked.ingredients?.length ?? 0) >= 2) {
        return {
          ...linked,
          ingredients: linked.ingredients ?? [],
          steps: linked.steps ?? [],
          image: linked.image ? absolutize(linked.image, link) : post.image,
          sourceUrl: post.url,
          originalUrl: link,
          sourceName: post.author || sourceNameFor(post.url) || undefined,
        }
      }
    } catch {
      /* try the next link, then the caption */
    }
  }

  // 2. The caption as a recipe.
  const caption = cleanCaption(post.caption)
  let parsed: ParsedRecipe | null = null
  if (caption.length >= 20) {
    try {
      parsed = parseRecipeText(caption)
    } catch {
      parsed = null
    }
  }
  const ings = parsed?.ingredients?.length ?? 0
  const steps = parsed?.steps?.length ?? 0

  const transcript = post.transcript?.trim() ?? ''
  const spoken = transcript ? `What is said in the video:\n${transcript}` : ''

  // 3. Claude, when the parser got little out of the caption: it reads the caption and what is said in the video.
  let byAi = false
  let note: string | undefined
  if (!(ings >= 2 && steps >= 1) && (caption.length >= 40 || transcript) && aiImportAvailable() && aiHandler) {
    report({ stage: 'ai' })
    try {
      const fromAi = await aiHandler({ text: [post.title, caption, spoken].filter(Boolean).join('\n\n'), sourceUrl: post.url })
      if (hasRecipe(fromAi)) {
        parsed = fromAi
        byAi = true
      }
    } catch (e) {
      // "No recipe found" just means the caption has none; any other AI failure falls back to the parser's result.
      if (e instanceof Error && /no recipe/i.test(e.message) && ings < 2) parsed = null
    }
  }

  // 4. No AI: read the narration for amounts and instructions (a draft to check).
  if (!byAi && (parsed?.ingredients?.length ?? 0) < 2 && transcript) {
    const fromSpeech = recipeFromTranscript(transcript, post.title || titleFromCaption(post.caption))
    if (fromSpeech) {
      parsed = fromSpeech
      note = "Read from what's said in the video. Check the amounts before you save."
    }
  }

  if (!parsed || (parsed.ingredients?.length ?? 0) < 2) {
    throw new ImportError('nocaption', MESSAGES.nocaption, [post.title, post.caption, spoken].filter(Boolean).join('\n\n'))
  }
  return {
    ...parsed,
    ingredients: parsed.ingredients ?? [],
    steps: parsed.steps ?? [],
    // A YouTube video's own title beats the description's first line; Claude's tidied title beats both.
    title: (byAi ? parsed.title || post.title : post.title || parsed.title) || titleFromCaption(post.caption) || undefined,
    note,
    image: parsed.image || post.image,
    sourceUrl: post.url,
    // "Full recipe on my blog: https://...": kept with the recipe even when the caption had it all.
    originalUrl: otherPage(parsed.originalUrl || originalRecipeLink(post.caption), post.url),
    sourceName: post.author || sourceNameFor(post.url) || undefined,
  }
}

/** A web page that isn't the post itself (nor another social post). */
function otherPage(url: string | null | undefined, post: string): string | undefined {
  if (!url || !/^https?:/i.test(url) || url === post) return undefined
  return socialKind(url) ? undefined : url
}

/** Fetches what each site exposes publicly about a post. Null when the site gave nothing usable. */
async function readVideoPost(kind: SocialKind, url: string, opts?: { corsProxy?: string }): Promise<SocialPost | null> {
  if (kind === 'tiktok') {
    // The post page (short /t/ and vm. links redirect to it) carries the caption, author, cover and links to the
    // video's subtitles. TikTok's oEmbed no longer includes the caption, so it is only a last resort.
    let page: { text: string; url: string } | null = null
    let failure: unknown = null
    try {
      page = await fetchPage(url, opts)
    } catch (e) {
      failure = e
    }
    const landed = page?.url ?? url
    const postUrl = (isTikTokPostUrl(landed) ? landed : url).split('?')[0]
    const data = page ? parseTikTokPage(page.text) : null
    if (data && (data.caption || data.subtitles.length)) {
      const transcript = await readSubtitles(data.subtitles, opts)
      return { kind, url: postUrl, caption: data.caption ?? '', author: data.author, image: data.image, transcript }
    }
    try {
      const o = parseTikTokOembed(await fetchText(`https://www.tiktok.com/oembed?url=${encodeURIComponent(postUrl)}`, opts))
      if (o) return { kind, url: postUrl, caption: o.caption ?? '', author: o.author, image: o.image }
    } catch {
      /* nothing more to try */
    }
    if (failure) throw failure
    return data ? { kind, url: postUrl, caption: '', author: data.author, image: data.image } : null
  }

  if (kind === 'instagram') {
    let code = instagramCode(url)
    let postUrl = url.split('?')[0]
    let page: { text: string; url: string } | null = null
    if (!code) {
      // instagram.com/share/... links redirect to the post.
      page = await fetchPage(url, opts)
      code = instagramCode(page.url)
      if (code) postUrl = page.url.split('?')[0]
    }
    if (code) {
      try {
        const e = parseInstagramEmbed(await fetchText(`https://www.instagram.com/p/${code}/embed/captioned/`, opts))
        if (e?.caption) return { kind, url: postUrl, caption: e.caption, author: e.author, image: e.image }
      } catch {
        /* fall back to the post page */
      }
    }
    page ??= await fetchPage(postUrl, opts)
    const m = parseInstagramMeta(page.text)
    return m ? { kind, url: postUrl, caption: m.caption ?? '', author: m.author, image: m.image } : null
  }

  // YouTube
  let id = youtubeId(url)
  if (!id) id = youtubeId((await fetchPage(url, opts)).url)
  if (!id) return null
  const postUrl = `https://www.youtube.com/watch?v=${id}`
  const image = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
  try {
    const w = parseYouTubeWatch(await fetchText(`${postUrl}&hl=en`, { ...opts, desktop: true }))
    if (w?.caption) return { kind, url: postUrl, caption: w.caption, title: w.title, author: w.author, image }
  } catch {
    /* fall back to oEmbed for at least the title */
  }
  const o = parseYouTubeOembed(await fetchText(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(postUrl)}`, opts))
  return o ? { kind, url: postUrl, caption: '', title: o.title, author: o.author, image } : null
}

/** The text of the best subtitle file (what is said in the video), or undefined. */
async function readSubtitles(subs: SubtitleLink[], opts?: { corsProxy?: string }): Promise<string | undefined> {
  const lang = typeof navigator !== 'undefined' ? navigator.language : 'en'
  const first = pickSubtitle(subs, lang)
  const order = first ? [first, ...subs.filter((s) => s !== first)] : []
  for (const sub of order.slice(0, 2)) {
    try {
      const text = subtitleText(await fetchText(sub.url, opts))
      if (text.trim()) return text
    } catch {
      /* try the next one */
    }
  }
  return undefined
}

function absolutize(src: string, base: string): string | undefined {
  try {
    return new URL(src, base).href
  } catch {
    return undefined
  }
}

/**
 * In the app, saves the recipe's photo on the device: video thumbnails come from signed links that stop working
 * after a few days, and a local copy also shows offline. Keeps the web address if the download fails.
 */
export async function keepImageLocally(recipe: ParsedRecipe, onProgress?: ImportProgressHandler): Promise<ParsedRecipe> {
  if (!isNative || !recipe.image || !/^https?:/i.test(recipe.image)) return recipe
  progressReporter(onProgress)({ stage: 'photo' })
  const kept = await downloadFirst(photoCandidates(recipe), recipe.sourceUrl, 20_000)
  if (!kept) return recipe
  pendingImageColors.set(kept.ref, kept.color)
  return { ...recipe, image: kept.ref, images: undefined }
}

/** The recipe's picture and its fallbacks, as web addresses, without repeats (at most five tries). */
export function photoCandidates(r: Pick<ParsedRecipe, 'image' | 'images'>): string[] {
  const out: string[] = []
  for (const u of [r.image, ...(r.images ?? [])]) if (u && /^https?:/i.test(u) && !out.includes(u)) out.push(u)
  return out.slice(0, 5)
}

/**
 * Downloads the first picture that comes through (lib/platform fetchImage tries the ways hosts let it) and keeps it
 * on the device. Null when none did within `budgetMs`.
 */
export async function downloadFirst(urls: string[], page: string | null | undefined, budgetMs: number): Promise<{ ref: string; color: string; url: string } | null> {
  const end = Date.now() + budgetMs
  for (const url of urls) {
    const left = end - Date.now()
    if (left < 500) break
    try {
      const blob = await Promise.race([
        fetchImage(url, page),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), left)),
      ])
      const { ref, color } = await storeImage(blob)
      return { ref, color, url }
    } catch {
      /* the next one */
    }
  }
  return null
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
  /** Several photos of one recipe (e.g. screenshots of a video); `image` is the first. */
  images?: Blob[]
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
    // A scan or pasted text that only names the recipe's web page: that page is where it's from.
    sourceUrl: d.sourceUrl || d.originalUrl || null,
    originalUrl: d.originalUrl && d.sourceUrl && d.originalUrl !== d.sourceUrl ? d.originalUrl : null,
    sourceName: d.sourceName || sourceNameFor(d.sourceUrl || d.originalUrl) || null,
    author: d.author || null,
    servings: d.servings && d.servings > 0 ? Math.round(d.servings) : 4,
    servingsLabel: d.servingsLabel || undefined,
    // Whether the source said how many it makes: one that didn't is worked out later (lib/nutrition/settle), one that
    // did is never changed by itself.
    servingsGuessed: !(d.servings && d.servings > 0),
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
