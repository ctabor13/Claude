// Find cooking durations inside step text so the UI can offer tappable timers.

import { parseQuantity, UNICODE_FRACTION_CLASS } from './quantity'
import { NUMBER_WORDS } from './util'

export interface FoundTimer {
  /** Offset of the first character of the phrase in the step text. */
  start: number
  /** Offset just past the phrase (text.slice(start, end) === label). */
  end: number
  /** Timer length in seconds. */
  seconds: number
  /** The matched phrase, e.g. "25 minutes", "10-12 minutes", "1 hour 15 minutes". */
  label: string
}

const UF = UNICODE_FRACTION_CLASS
const TENS = '(?:twenty|thirty|forty|fifty)(?:[\\s-](?:one|two|three|four|five|six|seven|eight|nine))?'
const WORDS = `${TENS}|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|sixty|ninety|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve`
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?(?:\s*${UF})?|${UF}|half\s+an?|a\s+couple(?:\s+of)?|${WORDS}|an?)`
const UNIT = String.raw`(hours?|hrs?\.?|h|minutes?|mins?\.?|m|seconds?|secs?\.?)`

/** One "number [range] unit" phrase. Single-letter units must touch the number ("5m", "1h"). */
const ATOM_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}/.,])(${NUM})(?:\s*(?:-|–|—|to|or)\s*(${NUM}))?(\s+and\s+a\s+half)?(\s*-\s*|\s*)${UNIT}(?![\p{L}\p{N}])`,
  'giu',
)

interface Atom {
  start: number
  end: number
  seconds: number
  unitSeconds: number
  isRange: boolean
}

function numberValue(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ')
  const compound = /^(twenty|thirty|forty|fifty)[\s-](one|two|three|four|five|six|seven|eight|nine)$/.exec(t)
  if (compound) return NUMBER_WORDS[compound[1]] + NUMBER_WORDS[compound[2]]
  if (Object.hasOwn(NUMBER_WORDS, t)) return NUMBER_WORDS[t]
  if (/^an?$/.test(t)) return 1
  return parseQuantity(t)?.value ?? null
}

function unitSeconds(u: string): number {
  const c = u.toLowerCase()
  if (c.startsWith('h')) return 3600
  if (c.startsWith('s')) return 1
  return 60
}

function findAtoms(text: string): Atom[] {
  const atoms: Atom[] = []
  ATOM_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = ATOM_RE.exec(text))) {
    const [whole, a, b, andHalf, gap, unit] = m
    // "5 m" with a space is not minutes; "5m" is.
    if (unit.length === 1 && gap.length > 0) continue
    let value = numberValue(a)
    if (value == null || value <= 0) continue
    if (andHalf) value += 0.5
    const per = unitSeconds(unit)
    const upper = b ? numberValue(b) : null
    atoms.push({
      start: m.index,
      end: m.index + whole.length,
      seconds: Math.round(value * per),
      unitSeconds: per,
      isRange: upper != null && upper > value,
    })
  }
  return atoms
}

/**
 * Find durations in a step: "bake for 25 minutes", "simmer 1 hour",
 * "10-12 minutes", "1 hour 15 minutes", "30 seconds", "2 hrs", "half an hour".
 *
 * Ranges ("10-12 minutes", "45 min - 1 hour") start a timer for the LOWER
 * bound: the cook checks for doneness when it rings and can add time, which
 * beats discovering a burnt dish. The label keeps the full phrase.
 *
 * Vague times ("overnight", "a few minutes", "until golden") and days are not
 * timers.
 */
export function findTimers(text: string): FoundTimer[] {
  const atoms = findAtoms(text)
  const out: FoundTimer[] = []
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i]
    let end = a.end
    let seconds = a.seconds
    const next = atoms[i + 1]
    if (next) {
      const gap = text.slice(a.end, next.start)
      // "1 hour 15 minutes", "1 hr and 30 min", "2 minutes, 30 seconds"
      if (!a.isRange && next.unitSeconds < a.unitSeconds && /^\s*,?\s*(?:and\s+)?$/i.test(gap)) {
        seconds += next.seconds
        end = next.end
        i++
      } else if (/^\s*(?:-|–|—|to|or)\s*$/i.test(gap) && next.seconds > a.seconds) {
        // "45 minutes to 1 hour": one timer for the lower bound.
        end = next.end
        i++
      }
    }
    if (seconds > 0) out.push({ start: a.start, end, seconds, label: text.slice(a.start, end) })
  }
  return out
}

/** Cooking actions a timer can belong to. Matched as whole words, nearest to the duration first. */
const COOK_VERBS = new Set([
  'bake', 'boil', 'simmer', 'cook', 'roast', 'fry', 'saute', 'sauté', 'sear', 'brown', 'grill', 'broil', 'toast', 'rest',
  'chill', 'cool', 'marinate', 'rise', 'proof', 'prove', 'steam', 'poach', 'braise', 'stew', 'reduce', 'whisk', 'beat',
  'mix', 'knead', 'blend', 'soak', 'steep', 'freeze', 'refrigerate', 'microwave', 'heat', 'warm', 'melt', 'caramelize',
  'caramelise', 'char', 'blanch', 'stir', 'toss', 'set', 'sit', 'stand', 'drain', 'dry', 'smoke', 'infuse', 'thicken',
  'bubble', 'crisp', 'flip', 'turn', 'cover', 'preheat', 'air-fry', 'deep-fry', 'stir-fry', 'pan-fry',
])
const HEAT_LEVELS = new Set(['low', 'medium', 'high', 'medium-high', 'medium-low', 'moderate', 'gentle', 'full'])

/**
 * The action a timer belongs to, for labelling it ("Simmer", "Bake"): the nearest cooking verb before the duration at
 * `start`, within the same sentence. "Add the onion and cook, stirring, until soft, 8-10 minutes" gives "Cook".
 * Null when the sentence has no such verb before the duration.
 */
export function timerAction(text: string, start: number): string | null {
  const sentence = text.slice(0, start).split(/[.;!?]\s/).pop() ?? ''
  const words = sentence.toLowerCase().match(/[a-zé]+(?:-[a-z]+)*/g) ?? []
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]
    if (!COOK_VERBS.has(w)) continue
    if (w === 'heat' && i > 0 && HEAT_LEVELS.has(words[i - 1])) continue // "over medium heat"
    return w[0].toUpperCase() + w.slice(1)
  }
  return null
}
