// Text tidying for search results: WordPress titles and excerpts arrive as HTML ("Garlic &#038; Herb <em>Chicken</em>").

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', sbquo: '‚', bdquo: '„', laquo: '«', raquo: '»', prime: '′',
  deg: '°', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔', times: '×', middot: '·', bull: '•',
  trade: '™', reg: '®', copy: '©', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', aacute: 'á', agrave: 'à',
  acirc: 'â', auml: 'ä', atilde: 'ã', iacute: 'í', icirc: 'î', iuml: 'ï', oacute: 'ó', ocirc: 'ô', ouml: 'ö',
  otilde: 'õ', uacute: 'ú', ucirc: 'û', uuml: 'ü', ntilde: 'ñ', ccedil: 'ç', szlig: 'ß', oslash: 'ø', aring: 'å',
  aelig: 'æ', oelig: 'œ', Eacute: 'É', Agrave: 'À', Ccedil: 'Ç',
}

/** Decodes HTML character references: named (&amp;), decimal (&#8217;) and hex (&#x2019;). Unknown ones stay as they are. */
export function decodeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return all
      try {
        return String.fromCodePoint(code)
      } catch {
        return all
      }
    }
    return NAMED[e] ?? NAMED[e.toLowerCase()] ?? all
  })
}

/** Plain text from a snippet of HTML: tags dropped (block ends become spaces), entities decoded, spaces collapsed. */
export function htmlToText(html: unknown): string {
  if (typeof html !== 'string' || !html) return ''
  const noTags = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
  // Decoding after stripping, so an escaped "&lt;3" stays text instead of being read as a tag.
  return decodeHtml(noTags).replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim()
}

/** A result title: plain text, without a "(Video)" style tail. */
export function tidyTitle(html: unknown): string {
  return htmlToText(html)
    .replace(/\s*\((?:\+?\s*video|with video|updated|new)\)\s*$/i, '')
    .trim()
}

/** A post's excerpt as one or two plain sentences, without "Read more", "Jump to Recipe" and "[…]". */
export function tidyExcerpt(html: unknown, max = 180): string {
  let s = htmlToText(html)
    .replace(/\b(?:jump to recipe|print recipe|pin recipe)\b/gi, ' ')
    .replace(/\s*(?:\[(?:…|\.\.\.)\]|…|\.\.\.)\s*(?:read more|continue reading|keep reading)?[^.!?]*$/i, '…')
    .replace(/\s*(?:read more|continue reading|keep reading)\b.*$/i, '')
    .replace(/\s*The post .{1,160} appeared first on .{1,80}\.?$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length > max) {
    const cut = s.slice(0, max)
    s = cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,;:–—-]+$/, '') + '…'
  }
  return s === '…' ? '' : s
}

/** Words that say nothing about which dish it is. */
export const FILLER = new Set(['the', 'a', 'an', 'and', 'with', 'of', 'my', 'best', 'easy', 'easiest', 'simple', 'perfect', 'homemade', 'recipe', 'recipes', 'how', 'to', 'make', 'ever'])

/** Light English stemming for matching: "thighs" -> "thigh", "dishes" -> "dish", "cookies" and "cookie" -> "cooki". */
export function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'i'
  if (w.length > 3 && w.endsWith('ie')) return w.slice(0, -1)
  if (w.length > 4 && /(?:ch|sh|x|ss|o)es$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  if (w.length > 3 && w.endsWith('y')) return w.slice(0, -1) + 'i'
  return w
}

/** Lower-case words without accents or punctuation: "Crock-Pot Mac & Cheese" -> crock pot mac and cheese. */
export function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** A title reduced to its words, for spotting the same recipe twice ("Best-Ever Banana Bread!" = "banana bread"). */
export function normTitle(title: string): string {
  return words(title)
    .filter((w) => !FILLER.has(w))
    .map(stem)
    .join(' ')
}

/** Words in a title that mean it lists recipes rather than being one. */
const ROUNDUP_WORDS =
  /\b(?:recipes|ideas|round-?\s?ups?|meal plans?|menus?|gift guides?|giveaway|collection|what (?:i|we) ate|grocery haul|link love|favou?rite things|friday finds|recipe index)\b/

/**
 * Posts that list other recipes rather than being one: "25 Easy Chicken Thigh Recipes", "Favorite Mexican Crockpot
 * Recipes", "Weeknight Dinner Ideas", "Thanksgiving Menu", "What to Serve with Chili", "Easy Freezer Meals". They have
 * no recipe card to read, so they're left out of the results. A recipe called "Recipe" (singular) is kept.
 */
export function isRoundup(title: string): boolean {
  const t = title.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()
  if (ROUNDUP_WORDS.test(t)) return true
  // "What to Make with Leftover Ham", "Ways to Use Zucchini", "Things to Bake This Weekend"
  if (/(?:^|\b)(?:what to (?:make|serve|eat|cook|bake|bring|do)|ways to|things to)\b/.test(t)) return true
  // "Easy Weeknight Dinners", "Freezer Meals", "Meals for Two", "Dinners Under $10"
  if (/\b(?:dinners|meals|lunches|breakfasts)(?:$|\s+(?:for|to|under|that|you|in|with)\b)/.test(t)) return true
  const counted = /^\s*(?:the\s+)?(?:top\s+|our\s+)?\d{1,3}\+?\s+(?!-?\s*(?:minute|min\b|ingredient|hour|step|layer|bean|spice|clove|egg|cheese))/.test(t)
  if (!counted) return false
  // "15 Best Vegan Cookies", "10 Cozy Soups"
  if (/^\s*(?:the\s+)?(?:top\s+|our\s+)?\d{1,3}\+?\s+(?:best|easy|favou?rite|healthy|quick|cozy|cosy|delicious|amazing|essential|must-make)\b/.test(t)) return true
  return /\b(?:ways|dishes|desserts|favou?rites|things|swaps|tips|soups|salads|sides|snacks|cookies|cakes|appetizers)\b/.test(t)
}
