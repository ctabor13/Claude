// Video posts (TikTok, Instagram, YouTube): the recipe lives in the caption / description, or is only spoken.
// Reading the post page like a blog finds a login wall (Instagram), an app shell (TikTok) or a 160-character
// preview (YouTube), so each site is read through its own public route:
//   TikTok     post page data    __UNIVERSAL_DATA_FOR_REHYDRATION__ itemStruct: desc (caption), author, cover, and
//                                video.subtitleInfos: links to the video's subtitles (what is said), public files
//              oEmbed            https://www.tiktok.com/oembed?url=... (no longer carries the caption; last resort)
//   Instagram  public embed      https://www.instagram.com/p/CODE/embed/captioned/
//   YouTube    watch page data   "shortDescription" in ytInitialPlayerResponse (the full description)
// This module only parses; importRecipe.ts does the fetching.

export type SocialKind = 'tiktok' | 'instagram' | 'youtube' | 'facebook' | 'pinterest'

export interface SocialPost {
  kind: SocialKind
  /** The post's own URL (short links resolved where possible). */
  url: string
  /** Full caption / description; '' when the site gave none. */
  caption: string
  /** A real title, when the site has one (YouTube). */
  title?: string
  /** "@handle" or channel name. */
  author?: string
  /** Thumbnail / cover image URL. */
  image?: string
  /** What is said in the video (from its subtitles), one line per cue, in order. */
  transcript?: string
}

/** A subtitle file a post links to. */
export interface SubtitleLink {
  url: string
  /** "webvtt", "creator_caption" (JSON utterances)... */
  format: string
  /** "eng-US", "spa-ES"... */
  language: string
  /** "LC": the creator's own captions; "MT"/"ASR": generated. */
  source: string
}

function host(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile|vm|vt)\./, '')
  } catch {
    return ''
  }
}

export function socialKind(url: string): SocialKind | null {
  const h = host(url)
  if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok'
  if (/(^|\.)(instagram\.com|instagr\.am)$/.test(h)) return 'instagram'
  if (/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(h)) return 'youtube'
  if (/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/.test(h)) return 'facebook'
  if (/(^|\.)pinterest\.[a-z.]+$/.test(h) || h === 'pin.it') return 'pinterest'
  return null
}

const YT_ID = /^[\w-]{11}$/

/** The 11-character video id from watch, youtu.be, shorts, live and embed links. */
export function youtubeId(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const h = u.hostname.toLowerCase()
  if (h.endsWith('youtu.be')) {
    const id = u.pathname.split('/')[1]
    return id && YT_ID.test(id) ? id : null
  }
  const v = u.searchParams.get('v')
  if (v && YT_ID.test(v)) return v
  const m = /^\/(?:shorts|live|embed|v|e)\/([\w-]{11})/.exec(u.pathname)
  return m ? m[1] : null
}

/** The shortcode of an Instagram post or reel: /p/CODE, /reel/CODE, /reels/CODE, /tv/CODE. */
export function instagramCode(url: string): string | null {
  try {
    // /share/... links are redirect tokens, not posts.
    const m = /^\/(?:(?!share\/)[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,})/.exec(new URL(url).pathname)
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** True for a full TikTok post URL (oEmbed wants these, not vm.tiktok.com short links). */
export function isTikTokPostUrl(url: string): boolean {
  try {
    return /\/(video|photo)\/\d+/.test(new URL(url).pathname)
  } catch {
    return false
  }
}

/** Decodes the contents of a JSON string literal ("a\nb \u00e9"); returns the raw text if it is malformed. */
function jsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\//g, '/')
  }
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…' }
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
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

function meta(html: string, key: string): string | undefined {
  const re = new RegExp(`<meta\\b[^>]*(?:property|name)\\s*=\\s*["']${key.replace(/[:.]/g, '\\$&')}["'][^>]*>`, 'i')
  const tag = re.exec(html)?.[0]
  const content = tag && /\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
  return content ? decodeEntities(content[2] ?? content[3] ?? '') : undefined
}

/* ---------------------------------------------------------------- TikTok */

/** TikTok oEmbed JSON: the caption is `title`. */
export function parseTikTokOembed(json: string): Partial<SocialPost> | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const caption = str(o.title)
  const handle = str(o.author_unique_id)
  if (!caption && !str(o.thumbnail_url)) return null
  return {
    caption: caption ?? '',
    author: handle ? '@' + handle : str(o.author_name),
    image: str(o.thumbnail_url),
  }
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

/**
 * TikTok post page: everything is in the rehydration data's itemStruct (phone and desktop pages keep it under
 * different keys). Falls back to plain searches when the data block can't be parsed.
 */
export function parseTikTokPage(html: string): (Partial<SocialPost> & { subtitles: SubtitleLink[] }) | null {
  const block = /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1]
  let item: Json | null = null
  if (block) {
    try {
      const scope = obj(obj(JSON.parse(block))?.__DEFAULT_SCOPE__)
      for (const v of Object.values(scope ?? {})) {
        item = obj(obj(obj(v)?.itemInfo)?.itemStruct)
        if (item) break
      }
    } catch {
      item = null
    }
  }
  if (item) {
    const video = obj(item.video) ?? {}
    const author = obj(item.author)
    const handle = text(author?.uniqueId)
    const subtitles: SubtitleLink[] = []
    for (const s of Array.isArray(video.subtitleInfos) ? video.subtitleInfos : []) {
      const o = obj(s)
      const url = text(o?.Url)
      if (url) subtitles.push({ url, format: text(o?.Format) ?? '', language: text(o?.LanguageCodeName) ?? '', source: text(o?.Source) ?? '' })
    }
    for (const c of Array.isArray(obj(video.claInfo)?.captionInfos) ? (obj(video.claInfo)!.captionInfos as unknown[]) : []) {
      const o = obj(c)
      const url = text(o?.url) ?? (Array.isArray(o?.urlList) ? text(o.urlList[0]) : undefined)
      if (url && !subtitles.some((x) => x.url === url)) {
        subtitles.push({ url, format: text(o?.captionFormat) ?? 'webvtt', language: text(o?.language) ?? '', source: o?.isOriginalCaption ? 'LC' : 'ASR' })
      }
    }
    return {
      caption: text(item.desc)?.trim() ?? '',
      author: handle ? '@' + handle : text(author?.nickname),
      image: text(video.originCover) ?? text(video.cover),
      subtitles,
    }
  }
  const desc = /"desc"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html)?.[1]
  const caption = desc ? jsonString(desc) : (meta(html, 'og:description') ?? '')
  const handle = /"uniqueId"\s*:\s*"([\w.]+)"/.exec(html)?.[1]
  const image = meta(html, 'og:image')
  if (!caption && !image) return null
  return { caption, author: handle ? '@' + handle : undefined, image, subtitles: [] }
}

/** The subtitle most likely to hold the recipe: the creator's own captions, then the original language. */
export function pickSubtitle(subs: SubtitleLink[], userLang = 'en'): SubtitleLink | null {
  if (!subs.length) return null
  const lang2 = (l: string) => l.slice(0, 2).toLowerCase()
  const original = subs.find((s) => s.source === 'LC')?.language
  const score = (s: SubtitleLink) =>
    (s.source === 'LC' ? 4 : 0) +
    (original && s.language === original ? 2 : 0) +
    (lang2(s.language) === lang2(userLang) ? 1 : 0)
  return [...subs].sort((a, b) => score(b) - score(a))[0]
}

/**
 * A subtitle file as plain text, one cue per line in time order: WebVTT / SRT, or TikTok's creator captions
 * ({"utterances":[{"text","start_time"}]}). Cue order in these files is not guaranteed, so they are sorted.
 */
export function subtitleText(raw: string): string {
  const cues: { at: number; text: string }[] = []
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      const utterances = obj(JSON.parse(trimmed))?.utterances
      for (const u of Array.isArray(utterances) ? utterances : []) {
        const o = obj(u)
        const t = text(o?.text)
        if (t) cues.push({ at: Number(o?.start_time) || 0, text: t })
      }
    } catch {
      /* not JSON after all */
    }
  } else {
    const blocks = trimmed.replace(/\r\n?/g, '\n').split(/\n{2,}/)
    for (const b of blocks) {
      const lines = b.split('\n')
      const timing = lines.findIndex((l) => l.includes('-->'))
      if (timing === -1) continue
      const m = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(lines[timing])
      const at = m ? ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, '0')) : 0
      const t = lines
        .slice(timing + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '')
        .trim()
      if (t) cues.push({ at, text: decodeEntities(t) })
    }
  }
  cues.sort((a, b) => a.at - b.at)
  const out: string[] = []
  for (const c of cues) if (out.at(-1) !== c.text) out.push(c.text)
  return out.join('\n')
}

/* ------------------------------------------------------------- Instagram */

/** Instagram's public embed page (/p/CODE/embed/captioned/): caption, username, image. */
export function parseInstagramEmbed(html: string): Partial<SocialPost> | null {
  let caption = ''
  let author: string | undefined

  const block = /<div\s+class="Caption"\s*>([\s\S]*?)(?:<div\s+class="CaptionComments"|<\/div>\s*<\/div>)/i.exec(html)?.[1]
  if (block) {
    const name = /<a\b[^>]*class="CaptionUsername"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
    if (name) author = '@' + decodeEntities(name[1].replace(/<[^>]+>/g, '').trim())
    caption = decodeEntities(
      block
        .replace(/<a\b[^>]*class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/i, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ''),
    )
      .replace(/[ \t]+\n/g, '\n')
      .trim()
  }

  if (!caption) {
    // The same data as JSON, sometimes escaped once more inside a script string.
    const re = /"edge_media_to_caption"\s*:\s*\{\s*"edges"\s*:\s*\[\s*\{\s*"node"\s*:\s*\{\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"/
    const once = html.includes('\\"edge_media_to_caption\\"') ? html.replace(/\\\\/g, '\u0000').replace(/\\"/g, '"').replace(/\u0000/g, '\\') : html
    const m = re.exec(html) ?? re.exec(once)
    if (m) caption = jsonString(m[1])
  }
  if (!author) {
    const u = /"owner"\s*:\s*\{[^{}]*?"username"\s*:\s*"([\w.]+)"/.exec(html)?.[1] ?? /\\"username\\":\\"([\w.]+)\\"/.exec(html)?.[1]
    if (u) author = '@' + u
  }

  const img =
    /<img\b[^>]*class="[^"]*EmbeddedMediaImage[^"]*"[^>]*\bsrc="([^"]+)"/i.exec(html)?.[1] ??
    /<img\b[^>]*\bsrc="([^"]+)"[^>]*class="[^"]*EmbeddedMediaImage/i.exec(html)?.[1]
  const image = img ? decodeEntities(img) : meta(html, 'og:image')

  if (!caption && !image) return null
  return { caption, author, image }
}

/** The caption from an Instagram post page's og:description: '12 likes, 3 comments - user on May 1, 2025: "…"'. */
export function parseInstagramMeta(html: string): Partial<SocialPost> | null {
  let caption = meta(html, 'og:description') ?? meta(html, 'description') ?? ''
  let author: string | undefined
  const ig = /^\s*[\d.,]+[KkMm]?\s+likes?,\s*[\d.,]+[KkMm]?\s+comments?\s*-\s*([\w.]+)\s+on\s+[^:]{3,40}:\s*/.exec(caption)
  if (ig) {
    author = '@' + ig[1]
    caption = caption.slice(ig[0].length)
  }
  caption = caption.trim().replace(/^["“]/, '').replace(/["”]\.?$/, '')
  const image = meta(html, 'og:image')
  if (!caption && !image) return null
  return { caption, author, image }
}

/* --------------------------------------------------------------- YouTube */

/** YouTube watch page: the full description is videoDetails.shortDescription in ytInitialPlayerResponse. */
export function parseYouTubeWatch(html: string): Partial<SocialPost> | null {
  const desc = /"shortDescription"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html)?.[1]
  const caption = desc != null ? jsonString(desc) : ''
  const rawTitle = meta(html, 'og:title') ?? meta(html, 'title') ?? /<title>([^<]*)<\/title>/i.exec(html)?.[1]
  const title = rawTitle ? decodeEntities(rawTitle).replace(/\s*-\s*YouTube\s*$/i, '').trim() : undefined
  const owner = /"ownerChannelName"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html)?.[1] ?? /"author"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(html)?.[1]
  if (!caption && !title) return null
  return { caption, title: title || undefined, author: owner ? jsonString(owner) : undefined }
}

/** YouTube oEmbed JSON: title and channel only (no description). */
export function parseYouTubeOembed(json: string): Partial<SocialPost> | null {
  try {
    const o = JSON.parse(json) as { title?: string; author_name?: string; thumbnail_url?: string }
    if (!o.title) return null
    return { caption: '', title: o.title, author: o.author_name, image: o.thumbnail_url }
  } catch {
    return null
  }
}

/* ---------------------------------------------------------------- captions */

const SOCIAL_OR_SHOP =
  /(^|\.)(instagram\.com|instagr\.am|tiktok\.com|youtube\.com|youtu\.be|facebook\.com|fb\.com|fb\.watch|twitter\.com|x\.com|threads\.net|pinterest\.[a-z.]+|pin\.it|snapchat\.com|twitch\.tv|discord\.gg|patreon\.com|amazon\.[a-z.]+|amzn\.to|amzn\.com|linktr\.ee|beacons\.ai|spotify\.com|apple\.com|ko-fi\.com|buymeacoffee\.com|paypal\.me|cameo\.com|teespring\.com|shopify\.com|etsy\.com|ltk\.app|liketk\.it|shopltk\.com)$/

/**
 * Links in a caption that may lead to the written recipe (a blog), best first: links on a line that mentions a
 * recipe come before others; social sites, shops and link-in-bio pages are skipped.
 */
export function recipeLinks(caption: string, max = 3): string[] {
  const found: { url: string; score: number }[] = []
  const lines = caption.split(/\r?\n/)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/\bhttps?:\/\/[^\s<>"'`)\]]+/gi)) {
      const url = m[0].replace(/[.,;:!?…'"”’]+$/, '')
      let h = ''
      try {
        h = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
      } catch {
        continue
      }
      if (SOCIAL_OR_SHOP.test(h)) continue
      const near = [lines[i - 1] ?? '', line].join(' ')
      const score = /recipe|receta|rezept|ricetta|recette|full\s+(written\s+)?(post|instructions)|ingredients|printable/i.test(near) ? 2 : 1
      if (!found.some((f) => f.url === url)) found.push({ url, score })
    }
  })
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((f) => f.url)
}

/** The caption's link to the full recipe ("Full recipe: https://myblog.com/..."), when it says so near the link. */
export function originalRecipeLink(caption: string): string | null {
  const lines = caption.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/\bhttps?:\/\/[^\s<>"'`)\]]+/gi)) {
      const url = m[0].replace(/[.,;:!?…'"”’]+$/, '')
      let h = ''
      try {
        h = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
      } catch {
        continue
      }
      // A home page isn't the recipe.
      if (SOCIAL_OR_SHOP.test(h) || /^\/?$/.test(new URL(url).pathname)) continue
      const near = [lines[i - 1] ?? '', lines[i]].join(' ').replace(/\bhttps?:\/\/\S+/gi, ' ')
      if (/recipe|receta|rezept|ricetta|recette|full\s+(written\s+)?(post|instructions)|ingredients|printable|blog/i.test(near)) return url
    }
  }
  return null
}

/**
 * Tidies a caption before it is read as a recipe: drops YouTube chapter timestamps, hashtag-only lines,
 * "follow me / subscribe / gear / music" lines and lines that are just a link.
 */
export function cleanCaption(caption: string): string {
  return caption
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .split('\n')
    .filter((line) => {
      const t = line.trim()
      if (!t) return true
      if (/^\(?\d{1,2}:\d{2}(?::\d{2})?\)?\s/.test(t)) return false // 0:00 Intro
      if (/^(#[\p{L}\p{N}_]+[\s,.]*)+$/u.test(t)) return false // #pasta #dinner
      if (/^(?:[^\w\s]\s*)?https?:\/\/\S+$/i.test(t)) return false // a bare link
      if (/^(?:[^\w\s]\s*)?(follow|subscribe|instagram|tiktok|facebook|twitter|pinterest|patreon|merch|shop|business|music|song|camera|gear|equipment|my\s+(?:cookbook|kitchen|tools|gear)|affiliate|sponsor|disclaimer|for\s+business)\b.*(https?:\/\/|@\w)/i.test(t))
        return false
      return true
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
