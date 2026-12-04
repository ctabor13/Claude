// Small string helpers shared by the parsers. Pure functions, no DOM.

/** Remove diacritics: "jalapeño" -> "jalapeno", "crème" -> "creme". */
export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Escape a string for use inside a RegExp source. */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Collapse runs of whitespace (including NBSP and thin spaces) into single spaces and trim. */
export function collapseSpaces(s: string): string {
  return s.replace(/[\s\u00a0\u2000-\u200a\u202f\u205f\u3000]+/g, ' ').trim()
}

// ---------------------------------------------------------------------------
// HTML entities and tags
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  shy: '', zwj: '', zwnj: '', lrm: '', rlm: '',
  ndash: '–', mdash: '—', minus: '−', hellip: '…', bull: '•', middot: '·',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  prime: '′', Prime: '″', deg: '°', times: '×', divide: '÷', frasl: '⁄', plusmn: '±',
  frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔', frac15: '⅕', frac16: '⅙',
  frac18: '⅛', frac38: '⅜', frac58: '⅝', frac78: '⅞',
  copy: '©', reg: '®', trade: '™', cent: '¢', pound: '£', euro: '€', yen: '¥', sect: '§', para: '¶',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', aring: 'å', Aring: 'Å',
  ccedil: 'ç', Ccedil: 'Ç', ntilde: 'ñ', Ntilde: 'Ñ', eth: 'ð', thorn: 'þ', iexcl: '¡', iquest: '¿',
  sup1: '¹', sup2: '²', sup3: '³', ordm: 'º', ordf: 'ª', micro: 'µ',
}
// Accented vowels: &eacute; &Egrave; &ouml; &atilde; ...
for (const v of 'aeiouyAEIOUY') {
  const marks: Record<string, string> = { acute: '́', grave: '̀', circ: '̂', uml: '̈', tilde: '̃' }
  for (const [name, mark] of Object.entries(marks)) NAMED_ENTITIES[v + name] = (v + mark).normalize('NFC')
}

/**
 * Decode HTML entities (named, decimal and hex). Runs twice so double-encoded
 * text from CMS exports ("&amp;#39;") comes out clean.
 */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  const once = (t: string) =>
    t.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/gi, (m, body: string) => {
      if (body[0] === '#') {
        const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m
        if (code === 160) return ' '
        try {
          return String.fromCodePoint(code)
        } catch {
          return m
        }
      }
      return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? m
    })
  return once(once(s))
}

/** Remove HTML tags, turning block-level boundaries and <br> into newlines. */
export function stripTags(s: string): string {
  if (!s.includes('<')) return s
  return s
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|section|article|blockquote)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
}

/**
 * Turn a string that may contain HTML tags and entities into plain text.
 * With `keepNewlines` the line structure is kept (each line trimmed, blank lines dropped).
 */
export function cleanText(s: string | null | undefined, keepNewlines = false): string {
  if (s == null) return ''
  let t = stripTags(String(s))
  t = decodeEntities(t)
  t = stripTags(t) // entity-encoded tags ("&lt;p&gt;") only appear after decoding
  t = t.replace(/[\u200b\u2060\ufeff]/g, '')
  if (!keepNewlines) return collapseSpaces(t)
  return t
    .split(/\r?\n/)
    .map(collapseSpaces)
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Decorations: bullets, checkboxes, emoji
// ---------------------------------------------------------------------------

const BULLET_CHARS = String.raw`\-–—•*·∙▪▫●◦‣⁃○◯■□▢☐☑☒✓✔✗✘➤➢►▶▸▹→⇒➔➜>~+=`
const EMOJI = String.raw`\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\ufe0f\ufe0e\u200d\u20e3`

const LEADING_DECORATION = new RegExp(`^(?:[\\s${BULLET_CHARS}]|[${EMOJI}])+`, 'u')
const LEADING_EMOJI = new RegExp(`^(?:\\s|[${EMOJI}])+`, 'u')
const TRAILING_DECORATION = new RegExp(`(?:[\\s${BULLET_CHARS}]|[${EMOJI}])+$`, 'u')
const ANY_EMOJI = new RegExp(`[${EMOJI}]`, 'gu')

/** Strip leading bullets ("- ", "• ", "* ", "▢ "), checkboxes and emoji. */
export function stripLeadingDecoration(s: string): string {
  // A leading "-" directly followed by a digit is a bullet, never a negative amount in recipes.
  return s.replace(LEADING_DECORATION, '')
}

/** Strip leading emoji only (keeps "- " bullets). */
export function stripLeadingEmoji(s: string): string {
  return s.replace(LEADING_EMOJI, '')
}

/** Strip decoration (bullets, emoji, markdown emphasis) from both ends. */
export function stripDecorations(s: string): string {
  let t = s.trim()
  t = t.replace(/^#{1,6}\s*/, '')
  t = stripLeadingDecoration(t)
  t = t.replace(TRAILING_DECORATION, '')
  t = t.replace(/^[*_]+|[*_]+$/g, '')
  return t.trim()
}

/** Remove every emoji from a string. */
export function removeEmoji(s: string): string {
  return s.replace(ANY_EMOJI, '')
}

// ---------------------------------------------------------------------------
// Plurals
// ---------------------------------------------------------------------------

const SINGULAR_EXCEPTIONS: Record<string, string> = {
  leaves: 'leaf', loaves: 'loaf', halves: 'half', knives: 'knife', calves: 'calf', wolves: 'wolf',
  cookies: 'cookie', brownies: 'brownie', smoothies: 'smoothie', veggies: 'veggie', chilies: 'chili',
  chillies: 'chilli', pies: 'pie', ties: 'tie', movies: 'movie', calories: 'calorie', zucchinis: 'zucchini',
  molasses: 'molasses', hummus: 'hummus', couscous: 'couscous', asparagus: 'asparagus', citrus: 'citrus',
  swiss: 'swiss', brussels: 'brussels', grits: 'grits', oats: 'oats', series: 'series', species: 'species',
  bitters: 'bitters', shoes: 'shoe', mice: 'mouse', geese: 'goose', teeth: 'tooth', feet: 'foot',
  children: 'child', men: 'man', women: 'woman', people: 'person', dice: 'die', anise: 'anise',
  cheeses: 'cheese', sauces: 'sauce', spices: 'spice', juices: 'juice', pieces: 'piece', slices: 'slice',
  ounces: 'ounce', glasses: 'glass', radishes: 'radish', dishes: 'dish', lentils: 'lentil', pancakes: 'pancake',
  gas: 'gas', bus: 'bus', plus: 'plus', yes: 'yes', this: 'this', his: 'his', was: 'was', is: 'is', us: 'us',
  its: 'its', less: 'less', chips: 'chip', schnapps: 'schnapps', mayonnaise: 'mayonnaise',
}

/** Best-effort English singular of one lowercase word: "tomatoes" -> "tomato", "berries" -> "berry". */
export function singularize(word: string): string {
  const w = word.toLowerCase()
  if (w.length < 3) return w
  const exc = SINGULAR_EXCEPTIONS[w]
  if (exc) return exc
  if (w.endsWith('ss') || w.endsWith('us') || w.endsWith('is') || w.endsWith('ous')) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('oes') && w.length > 4) return w.slice(0, -2)
  if (/(ch|sh|x|zz|ss)es$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

const PLURAL_EXCEPTIONS: Record<string, string> = {
  leaf: 'leaves', loaf: 'loaves', half: 'halves', knife: 'knives', calf: 'calves', tomato: 'tomatoes',
  potato: 'potatoes', mango: 'mangoes', hero: 'heroes', echo: 'echoes', person: 'people', mouse: 'mice',
  goose: 'geese', fish: 'fish', sheep: 'sheep', deer: 'deer', shrimp: 'shrimp', salmon: 'salmon',
  squid: 'squid', tuna: 'tuna', cod: 'cod', trout: 'trout', halibut: 'halibut', tofu: 'tofu', garlic: 'garlic',
  rice: 'rice', flour: 'flour', sugar: 'sugar', butter: 'butter', milk: 'milk', water: 'water', salt: 'salt',
  broccoli: 'broccoli', spinach: 'spinach', kale: 'kale', bread: 'bread', cheese: 'cheese', celery: 'celery',
  parsley: 'parsley', cilantro: 'cilantro', basil: 'basil', thyme: 'thyme', ginger: 'ginger', corn: 'corn',
}

/** Best-effort English plural of one word, preserving a leading capital. */
export function pluralize(word: string): string {
  if (!word) return word
  const lower = word.toLowerCase()
  const cap = word[0] !== lower[0]
  let out: string
  const exc = PLURAL_EXCEPTIONS[lower]
  if (exc) out = exc
  else if (/[^aeiou]y$/.test(lower)) out = lower.slice(0, -1) + 'ies'
  else if (/(s|x|z|ch|sh)$/.test(lower)) out = lower + 'es'
  else out = lower + 's'
  if (word === word.toUpperCase() && word.length > 1) return out.toUpperCase()
  return cap ? out[0].toUpperCase() + out.slice(1) : out
}

/** True when the word already looks plural ("eggs", "tomatoes", "leaves"). */
export function looksPlural(word: string): boolean {
  const w = word.toLowerCase()
  return singularize(w) !== w
}

/**
 * Change the head noun (last word of the part before any comma) of a phrase to
 * singular or plural: ("large egg", true) -> "large eggs".
 */
export function setPhrasePlural(phrase: string, plural: boolean): string {
  const m = phrase.match(/^(.*?)([A-Za-zÀ-ɏ]+)(\s*(?:\(.*)?)$/)
  if (!m) return phrase
  const [, head, last, tail] = m
  const isPlural = looksPlural(last)
  if (plural === isPlural) return phrase
  let next: string
  if (plural) {
    next = pluralize(last)
  } else {
    const s = singularize(last)
    next = last[0] !== last[0].toLowerCase() ? s[0].toUpperCase() + s.slice(1) : s
  }
  return head + next + tail
}

// ---------------------------------------------------------------------------
// Name / note split
// ---------------------------------------------------------------------------

/** Adjectives that can be followed by a comma inside a name: "boneless, skinless chicken". */
const LEADING_DESCRIPTORS = new Set([
  'boneless', 'skinless', 'bone-in', 'skin-on', 'large', 'small', 'medium', 'big', 'extra-large', 'jumbo', 'fresh',
  'ripe', 'firm', 'soft', 'cold', 'warm', 'unsalted', 'salted', 'organic', 'peeled', 'cooked', 'uncooked', 'raw',
  'thick', 'thin', 'thick-cut', 'lean', 'fatty', 'whole', 'dry', 'dried', 'sweet', 'hot', 'mild', 'young', 'mature',
  'aged', 'seedless', 'pitted', 'unpeeled', 'frozen', 'thawed', 'day-old', 'stale', 'good', 'quality', 'good-quality',
  'free-range', 'pasture-raised', 'grass-fed', 'wild', 'wild-caught', 'low-sodium', 'reduced-sodium', 'full-fat',
  'low-fat', 'fat-free', 'plain', 'unsweetened', 'sweetened', 'smoked', 'toasted', 'roasted', 'heaping', 'packed',
])

/**
 * Split "name, note" at the first top-level comma, semicolon or spaced dash,
 * skipping commas that only separate leading adjectives ("boneless, skinless
 * chicken breasts, cut into strips" -> ["boneless, skinless chicken breasts", "cut into strips"]).
 */
export function splitAtNote(s: string): [string, string | null] {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0) {
      const isDash = (c === '-' || c === '–' || c === '—') && s[i - 1] === ' ' && s[i + 1] === ' '
      if (c === ',' || c === ';' || isDash) {
        const before = s.slice(0, i).trim().toLowerCase().split(/[\s,]+/).filter(Boolean)
        if (c === ',' && before.length && before.every((w) => LEADING_DESCRIPTORS.has(w))) continue
        return [s.slice(0, i), s.slice(i + 1)]
      }
    }
  }
  return [s, null]
}

// ---------------------------------------------------------------------------
// Number words
// ---------------------------------------------------------------------------

export const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
}
