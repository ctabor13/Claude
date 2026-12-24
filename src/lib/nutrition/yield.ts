// "Does it really make 4?" Calories and cost are per serving, and a recipe whose source didn't say how many it makes
// is imported as 4 servings. For a batch of candy or cookies that gives thousands of calories a serving. This spots a
// serving count that can't be right (or that was only a guess) and suggests what the recipe probably makes: a number
// the recipe's own text gives ("makes about 5 dozen"), or one worked out from a typical portion of that kind of dish.
import type { Recipe } from '../../types'

export interface YieldSuggestion {
  n: number
  /** what one is called, plural: "pieces", "cookies", "servings" */
  label: string
  /** said by the recipe itself */
  fromText?: boolean
}

export interface ServingCheck {
  /** calories in the whole recipe */
  total: number
  /** best first */
  suggestions: YieldSuggestion[]
}

/** More than this a serving is more than a big meal: almost always a batch counted as a few servings. */
export const TOO_MUCH = 1500
/** A serving count that was only a guess is questioned from here. */
const GUESS_TOO_MUCH = 900

interface Kind {
  words: RegExp
  label: string
  /** calories in a typical portion */
  portion: number
  /** round to a multiple of this once it's this many or more */
  step: number
}

// First match wins: specific treats before broad ones.
const KINDS: Kind[] = [
  { words: /\b(candy|candies|bark|fudge|truffles?|clusters?|brittle|toffee|bonbons?|caramels?|turtles?|haystacks?|bites|balls|buckeyes|pralines?|peanut butter cups?)\b/i, label: 'pieces', portion: 110, step: 6 },
  { words: /\b(cookies?|snickerdoodles?|macarons?|macaroons?|biscotti|shortbread)\b/i, label: 'cookies', portion: 150, step: 6 },
  { words: /\b(brownies?|blondies?|bars|squares)\b/i, label: 'bars', portion: 220, step: 4 },
  { words: /\b(cupcakes?|muffins?)\b/i, label: 'muffins', portion: 300, step: 6 },
  { words: /\b(cakes?|pies?|cheesecakes?|tarts?|loaf|bread|cobbler|crisp)\b/i, label: 'slices', portion: 350, step: 2 },
  { words: /\b(dips?|salsa|sauce|dressing|spread|hummus|guacamole|queso)\b/i, label: 'servings', portion: 150, step: 2 },
]
const MAIN: Kind = { words: /$^/, label: 'servings', portion: 600, step: 2 }

/** The recipe's own word for its pieces, when it uses one: "bite-size clusters", "makes 30 truffles". */
const PIECE_WORDS = /\b(clusters|truffles|balls|bites|haystacks|turtles|squares|bars|cookies|muffins|cupcakes|brownies)\b/i

function kindOf(r: Pick<Recipe, 'title' | 'tags' | 'servingsLabel'> & { description?: string }): Kind {
  const hay = [r.title, ...(r.tags ?? [])].join(' ')
  const found = KINDS.find((k) => k.words.test(hay)) ?? (r.description ? KINDS.find((k) => k.words.test(r.description!)) : undefined)
  if (found) {
    const own = found.label === 'pieces' ? (r.description ?? '').match(PIECE_WORDS)?.[1]?.toLowerCase() : undefined
    return own ? { ...found, label: own } : found
  }
  if (r.servingsLabel) {
    const fromLabel = KINDS.find((k) => k.words.test(r.servingsLabel!))
    if (fromLabel) return fromLabel
  }
  return MAIN
}

const NUM: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 }
const num = (s: string) => NUM[s.toLowerCase()] ?? Number(s)

/**
 * "Makes about 5 dozen", "yields 48 pieces", "makes 2 dozen cookies", "about 60 clusters": what the recipe's own
 * words say it makes. Null when they don't say.
 */
export function yieldFromText(text: string): YieldSuggestion | null {
  const t = text.replace(/\s+/g, ' ')
  const re =
    /\b(?:makes?|yields?|yielding|about|approximately|around|roughly)\s+(?:about\s+|approximately\s+|around\s+)?(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?:\s*(?:-|to)\s*(\d+))?\s*(dozen)?\s*([a-z]+)?/gi
  for (const m of t.matchAll(re)) {
    let n = num(m[1])
    if (m[2]) n = Math.round((n + Number(m[2])) / 2)
    const dozen = !!m[3]
    if (dozen) n *= 12
    const word = (m[4] ?? '').toLowerCase()
    const unit = /^(pieces?|candies|cookies?|bars?|squares?|clusters?|balls?|truffles?|bites|muffins?|cupcakes?|slices?|servings?|portions?|brownies?|cups?)$/.test(word)
    if (!n || n < 2 || n > 300) continue
    // "about 10 minutes", "about 2 cups flour": only a count of things, or dozens, is a yield.
    if (!dozen && !unit) continue
    if (/^cups?$/.test(word)) continue
    const label = dozen && !unit ? '' : word.replace(/^piece$/, 'pieces').replace(/^serving$/, 'servings').replace(/^portion$/, 'portions')
    return { n, label: label || 'pieces', fromText: true }
  }
  return null
}

/**
 * The recipe never said how many it makes: either it was marked a guess on import, or it is an older import still on
 * the importer's default of 4. Those are worked out without asking (the cook doesn't know either). A count the recipe
 * gave that looks wrong is still asked about.
 */
export function unknownCount(r: Pick<Recipe, 'servings' | 'servingsGuessed'> & Pick<Partial<Recipe>, 'madeYield'>): boolean {
  if (r.madeYield || r.servingsGuessed === false) return false
  return r.servingsGuessed === true || r.servings === 4
}

const roundTo = (n: number, step: number) => (n >= step * 4 ? Math.max(step, Math.round(n / step) * step) : Math.max(1, Math.round(n)))

/**
 * Null when the servings look right. Otherwise the whole recipe's calories and what it probably makes.
 * `perKcal` is the calories a serving at the recipe's current count.
 */
export function servingCheck(
  r: Pick<Recipe, 'title' | 'tags' | 'servings' | 'servingsLabel' | 'servingsGuessed' | 'description' | 'notes' | 'steps'> & Pick<Partial<Recipe>, 'madeYield'>,
  perKcal: number | null | undefined,
): ServingCheck | null {
  if (perKcal == null || !(r.servings > 0)) return null
  // The cook said how many it made: nothing to ask.
  if (r.madeYield) return null
  if (r.servingsGuessed === false) return null
  const limit = r.servingsGuessed ? GUESS_TOO_MUCH : TOO_MUCH
  if (perKcal <= limit) return null
  const total = perKcal * r.servings
  const kind = kindOf(r)
  const out: YieldSuggestion[] = []
  const said = yieldFromText([r.description ?? '', r.notes ?? '', ...r.steps.map((s) => s.text)].join(' \n '))
  if (said && said.n !== r.servings && total / said.n <= TOO_MUCH) {
    out.push({ ...said, label: said.label === 'pieces' && kind !== MAIN ? kind.label : said.label })
  }
  const guess = roundTo(total / kind.portion, kind.step)
  if (guess > r.servings && !out.some((s) => s.n === guess)) out.push({ n: guess, label: kind.label })
  // A second, smaller option for bigger portions.
  const bigger = roundTo(total / (kind.portion * 1.6), kind.step)
  if (bigger > r.servings && bigger !== guess && !out.some((s) => s.n === bigger)) out.push({ n: bigger, label: kind.label })
  return out.length ? { total, suggestions: out.slice(0, 3) } : null
}
