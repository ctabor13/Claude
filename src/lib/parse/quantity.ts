// Reading and displaying amounts: "1 1/2", "½", "2-3", "one", "a dozen" <-> 1.5, 0.5, ...

/** Unicode vulgar fractions and their values. */
export const UNICODE_FRACTIONS: Record<string, number> = {
  '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8,
  '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅐': 1 / 7, '⅑': 1 / 9, '⅒': 1 / 10,
}

/** Character class source matching any unicode fraction. */
export const UNICODE_FRACTION_CLASS = `[${Object.keys(UNICODE_FRACTIONS).join('')}]`

const SMALL_NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
}

export interface ParsedQuantity {
  /** The amount, or the lower bound of a range. */
  value: number
  /** Upper bound when the text is a range ("2-3"). */
  max?: number
  /** Number of characters of the input consumed (including leading whitespace). */
  length: number
}

interface NumberMatch {
  value: number
  end: number
  /** True when the number was written as a word ("one", "a", "half"). */
  word: boolean
}

const UF = UNICODE_FRACTION_CLASS
const RE = {
  space: /\s*/y,
  // 1½, 1 ½, 1-½
  mixedUnicode: new RegExp(String.raw`(\d+)(?:\s*|\s*-\s*)(${UF})`, 'y'),
  // 1 1/2, 1-1/2, 1 and 1/2, 1+1/2
  mixed: /(\d+)(?:\s+and\s+|\s+|-|\s*\+\s*)(\d+)\s*[/⁄]\s*(\d+)(?!\d)/y,
  fraction: /(\d+)\s*[/⁄]\s*(\d+)(?!\d)/y,
  decimal: /(\d*)([.,])(\d+)/y,
  integer: /\d+/y,
  unicode: new RegExp(`(${UF})`, 'y'),
  wordFraction:
    /(?:(?:a|one)[\s-]+(half|third|quarter)|(two)[\s-]+thirds|(three)[\s-]+quarters|(half)\s+(?:a\s+)?dozen|(?:a|an|one)\s+(dozen)|(half)(?:\s+an?(?=\s))?|(?:a\s+)?(couple)(?:\s+of)?)(?![\p{L}])/iuy,
  smallWord: /(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![\p{L}])/iuy,
  article: /(an?)(?=\s+(?!(?:few|little|bit|lot|touch|good deal|number|variety|mix|selection|couple)\b)\S)/iy,
  andAHalf: /\s+and\s+(?:a\s+)?half(?![\p{L}])/iuy,
  dozen: /\s+dozen(?![\p{L}])/iuy,
  rangeSep: /\s*(?:-|–|—|‒|~)\s*|\s+(?:to|or)\s+/iy,
}

function at(re: RegExp, s: string, pos: number): RegExpExecArray | null {
  re.lastIndex = pos
  return re.exec(s)
}

/** Read one number (no ranges) at `pos`. */
function readNumber(s: string, pos: number, allowArticle: boolean): NumberMatch | null {
  let m: RegExpExecArray | null

  if ((m = at(RE.mixedUnicode, s, pos))) {
    return { value: parseInt(m[1], 10) + UNICODE_FRACTIONS[m[2]], end: pos + m[0].length, word: false }
  }
  if ((m = at(RE.mixed, s, pos))) {
    const num = parseInt(m[2], 10)
    const den = parseInt(m[3], 10)
    if (den > 0 && num < den) return { value: parseInt(m[1], 10) + num / den, end: pos + m[0].length, word: false }
  }
  if ((m = at(RE.fraction, s, pos))) {
    const den = parseInt(m[2], 10)
    if (den > 0) return { value: parseInt(m[1], 10) / den, end: pos + m[0].length, word: false }
  }
  if ((m = at(RE.decimal, s, pos))) {
    const [, int, sep, frac] = m
    if (sep === '.' || int) {
      // "1,500" is a thousands separator; "1,5" is a European decimal.
      if (sep === ',' && frac.length === 3 && int.length <= 3 && int !== '0') {
        return { value: parseInt(int, 10) * 1000 + parseInt(frac, 10), end: pos + m[0].length, word: false }
      }
      return { value: parseFloat(`${int || '0'}.${frac}`), end: pos + m[0].length, word: false }
    }
  }
  if ((m = at(RE.integer, s, pos))) {
    return { value: parseInt(m[0], 10), end: pos + m[0].length, word: false }
  }
  if ((m = at(RE.unicode, s, pos))) {
    return { value: UNICODE_FRACTIONS[m[1]], end: pos + m[0].length, word: false }
  }
  if ((m = at(RE.wordFraction, s, pos))) {
    const end = pos + m[0].length
    const [, aFrac, twoThirds, threeQuarters, halfDozen, dozen, half, couple] = m
    if (aFrac) {
      const f = aFrac.toLowerCase()
      return { value: f === 'half' ? 0.5 : f === 'third' ? 1 / 3 : 0.25, end, word: true }
    }
    if (twoThirds) return { value: 2 / 3, end, word: true }
    if (threeQuarters) return { value: 0.75, end, word: true }
    if (halfDozen) return { value: 6, end, word: true }
    if (dozen) return { value: 12, end, word: true }
    if (half) return { value: 0.5, end, word: true }
    if (couple) return { value: 2, end, word: true }
  }
  if ((m = at(RE.smallWord, s, pos))) {
    return { value: SMALL_NUMBER_WORDS[m[1].toLowerCase()], end: pos + m[0].length, word: true }
  }
  if (allowArticle && (m = at(RE.article, s, pos))) {
    return { value: 1, end: pos + m[0].length, word: true }
  }
  return null
}

/** Read a number plus the suffixes that modify it: "and a half", "dozen". */
function readAmount(s: string, pos: number, allowArticle: boolean): NumberMatch | null {
  const n = readNumber(s, pos, allowArticle)
  if (!n) return null
  let m: RegExpExecArray | null
  if (Number.isInteger(n.value) && (m = at(RE.andAHalf, s, n.end))) {
    n.value += 0.5
    n.end += m[0].length
  }
  if (n.value !== 12 && (m = at(RE.dozen, s, n.end))) {
    n.value *= 12
    n.end += m[0].length
  }
  return n
}

/**
 * Read the amount at the start of `s`.
 *
 * Understands integers, decimals ("1.5", European "1,5"), fractions ("1/2", "1⁄2"),
 * mixed numbers ("1 1/2", "1-1/2", "1½", "1 ½"), unicode fractions, ranges
 * ("2-3", "2 – 3", "2 to 3", "1/2-3/4") and words ("one".."twelve", "a", "an",
 * "half", "a dozen", "one and a half", "a couple of").
 *
 * Returns null when the string does not start with an amount. `length` is the
 * number of characters consumed so callers can slice the rest off.
 */
export function parseQuantity(s: string): ParsedQuantity | null {
  if (!s) return null
  const start = at(RE.space, s, 0)?.[0].length ?? 0
  const first = readAmount(s, start, true)
  if (!first) return null

  const result: ParsedQuantity = { value: first.value, length: first.end }

  // Range: "2-3", "2 to 3", "1/2 - 3/4", "two or three".
  const sep = at(RE.rangeSep, s, first.end)
  if (sep) {
    const second = readAmount(s, first.end + sep[0].length, false)
    if (second && second.value > first.value && (second.word === first.word || !second.word)) {
      result.max = second.value
      result.length = second.end
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const GLYPHS: [number, string][] = [
  [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'], [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'],
]
const EIGHTHS_AND_THIRDS = GLYPHS.map(([v]) => v)
const COARSE = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4]
const QUARTERS = [1 / 4, 1 / 2, 3 / 4]

function glyph(v: number): string {
  return GLYPHS.find(([g]) => Math.abs(g - v) < 1e-9)?.[1] ?? ''
}

/** Nearest candidate in [0, ...candidates, 1] to `frac`, if within `tol`. */
function snap(frac: number, candidates: number[], tol: number): number | null {
  let best: number | null = null
  let bestDiff = Infinity
  for (const c of [0, ...candidates, 1]) {
    const d = Math.abs(frac - c)
    if (d < bestDiff - 1e-12) {
      best = c
      bestDiff = d
    }
  }
  return bestDiff <= tol + 1e-9 ? best : null
}

/** Round to at most `decimals` places and drop trailing zeros: 1.50 -> "1.5". */
export function formatDecimal(n: number, decimals = 2): string {
  if (!Number.isFinite(n)) return ''
  const s = String(Number(n.toFixed(decimals)))
  return s === '-0' ? '0' : s
}

function formatSingle(n: number): string {
  if (!Number.isFinite(n)) return ''
  if (n < 0) return '-' + formatSingle(-n)
  if (n === 0) return '0'
  if (n >= 100) return String(Math.round(n))

  const whole = Math.floor(n)
  const frac = n - whole
  let snapped: number | null

  if (n < 1) {
    // Tiny amounts can't be shown as a kitchen fraction.
    if (n < 1 / 16) return formatDecimal(n, 2)
    snapped = snap(frac, EIGHTHS_AND_THIRDS, 1)
  } else if (n >= 10) {
    snapped = snap(frac, QUARTERS, 0.06)
    if (snapped === null) return String(Math.round(n))
  } else {
    // 1..10: prefer measuring-cup fractions, accept exact eighths, else one decimal.
    snapped = snap(frac, COARSE, 0.06) ?? snap(frac, EIGHTHS_AND_THIRDS, 0.02)
    if (snapped === null) return formatDecimal(n, 1)
  }

  if (snapped === null) return formatDecimal(n, 1)
  if (snapped === 0) return String(whole)
  if (snapped === 1) return String(whole + 1)
  return (whole > 0 ? String(whole) : '') + glyph(snapped)
}

/**
 * Format an amount for display with kitchen-friendly unicode fractions.
 *
 * - Below 1: snapped to the nearest eighth or third ("⅓", "⅜", "¾"); below 1/16 shown as a decimal.
 * - 1 to 10: whole number plus ¼ ⅓ ½ ⅔ ¾ when within 0.06, exact eighths ("1⅛"), else one decimal ("1.4").
 * - 10 to 100: quarters ("12½") when close, else a whole number.
 * - 100 and up: whole numbers.
 * - Ranges: "2–3" (en dash).
 */
export function formatQuantity(n: number, max?: number | null): string {
  const a = formatSingle(n)
  if (max == null || !(max > n)) return a
  const b = formatSingle(max)
  return a === b ? a : `${a}–${b}`
}

/**
 * Format a metric amount (grams, millilitres): never fractions.
 * Below 1 two decimals, below 10 one decimal, then whole numbers. With
 * `approximate` (the value came from a unit conversion) amounts above 100 are
 * rounded to the nearest 5 so "1 lb" reads "455 g", not "453.6 g".
 */
export function formatMetric(n: number, approximate = false): string {
  if (!Number.isFinite(n)) return ''
  if (n < 1) return formatDecimal(n, 2)
  if (n < 10) return formatDecimal(n, 1)
  if (approximate && n > 100) return String(Math.round(n / 5) * 5)
  return String(Math.round(n))
}
