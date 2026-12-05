// Query understanding for Discover: what a search is about, the other names for it, and the simpler searches to try
// when a site finds little.
//
//   "CrockPot salsa chicken" -> concepts: slow cooker (a method: crockpot, crock pot, crock-pot, slow cooker),
//                               salsa, chicken (a protein)
//                            -> sites are asked for "crockpot salsa chicken"; a site with little for that is also
//                               asked for "slow cooker salsa chicken" and "salsa chicken"
//
// The tables below are small on purpose. Edit freely: each line is one thing and the names it goes by.
import { FILLER, stem, words } from './text'

/**
 * Different names for the same thing. The first is the usual one; a search that uses another name is also tried with
 * the first (and a search that uses the first, with the second). "crock-pot", "Crock Pot" and "CrockPot" all read as
 * "crock pot" or "crockpot", so they need no line of their own.
 */
export const SYNONYMS: string[][] = [
  ['slow cooker', 'crock pot', 'crockpot', 'slowcooker'],
  ['instant pot', 'pressure cooker', 'instapot', 'instantpot'],
  ['air fryer', 'air fried', 'airfryer'],
  ['bbq', 'barbecue', 'barbeque'],
  ['mac and cheese', 'macaroni and cheese', 'macaroni cheese', 'mac n cheese', 'mac cheese'],
  ['shrimp', 'prawn'],
  ['zucchini', 'courgette'],
  ['eggplant', 'aubergine'],
  ['cilantro', 'coriander'],
  ['chickpea', 'garbanzo'],
  ['ground beef', 'minced beef', 'beef mince'],
  ['scallion', 'green onion', 'spring onion'],
]

/** Ways of cooking: they matter less than the dish ("salsa chicken" is the point of "crockpot salsa chicken"). */
const METHODS: string[][] = [
  ['sheet pan'], ['one pot'], ['one pan'], ['dutch oven'], ['skillet'], ['stovetop'], ['oven'], ['grill'], ['grilled'],
  ['baked'], ['roasted'], ['fried'], ['smoked'], ['no bake'], ['microwave'],
]
const METHOD_GROUPS = new Set(['slow cooker', 'instant pot', 'air fryer'])

/**
 * The main protein of a dish, for spotting a result about something else ("carnitas" is pork, so it isn't
 * "salsa chicken"). One line per kind; "veg" marks dishes that say they have no meat.
 */
export const PROTEINS: Record<string, string[]> = {
  chicken: ['chicken', 'hen'],
  turkey: ['turkey'],
  beef: ['beef', 'steak', 'brisket', 'barbacoa', 'bulgogi', 'sirloin', 'ribeye', 'veal', 'carne asada', 'pot roast', 'short rib'],
  pork: ['pork', 'carnitas', 'bacon', 'ham', 'prosciutto', 'pancetta', 'chorizo', 'al pastor', 'porchetta', 'char siu', 'tonkatsu'],
  lamb: ['lamb', 'mutton'],
  shrimp: ['shrimp', 'prawn', 'scampi'],
  shellfish: ['scallop', 'crab', 'lobster', 'mussel', 'clam', 'oyster'],
  salmon: ['salmon'],
  tuna: ['tuna'],
  fish: ['fish', 'cod', 'tilapia', 'halibut', 'haddock', 'mahi', 'snapper', 'trout', 'catfish', 'sea bass'],
  seafood: ['seafood'],
  tofu: ['tofu', 'tempeh', 'seitan'],
  veg: ['vegan', 'vegetarian', 'meatless', 'plant based'],
}

/** Kinds that a broader word covers: "fish tacos" may be salmon; "seafood pasta" may be shrimp. */
const COVERS: Record<string, string[]> = {
  fish: ['salmon', 'tuna'],
  seafood: ['salmon', 'tuna', 'fish', 'shrimp', 'shellfish'],
  veg: ['tofu'],
}

/** Words that describe rather than name a dish: they count for little. */
const GENERIC = new Set(
  [
    'quick', 'healthy', 'creamy', 'crispy', 'crunchy', 'spicy', 'cheesy', 'sticky', 'skinny', 'light', 'low', 'carb', 'keto',
    'paleo', 'whole30', 'gluten', 'free', 'dairy', 'weeknight', 'dinner', 'lunch', 'breakfast', 'brunch', 'dessert', 'snack',
    'side', 'dish', 'meal', 'prep', 'minute', 'min', 'hour', 'ingredient', 'one', 'two', 'three', 'four', 'five', 'big',
    'mini', 'classic', 'authentic', 'traditional', 'ultimate', 'favorite', 'favourite', 'family', 'kid', 'friendly', 'budget',
    'cheap', 'delicious', 'tasty', 'yummy', 'amazing', 'style', 'veggie', 'leftover', 'fall', 'summer',
    'winter', 'spring', 'holiday',
  ].map(stem),
)

/** Short words WordPress and people both ignore. */
const STOP = new Set(['in', 'on', 'for', 'or', 'at', 'by', 'from', 'n', 'is', 'it', 'you', 'your', 'i', 'we', 'without'])

export type ConceptRole = 'protein' | 'word' | 'method' | 'generic'

/** One thing a search asks for, with every way a title might say it (each a run of stemmed words). */
export interface Concept {
  /** as typed ("crockpot") */
  text: string
  forms: string[][]
  role: ConceptRole
  /** the synonym line it came from, when it has one */
  group?: string[]
}

export interface QueryInfo {
  /** lower case, single spaces: what the sites are asked for first */
  norm: string
  concepts: Concept[]
  /** the protein kinds the search names (PROTEINS keys) */
  proteins: string[]
}

const toForm = (phrase: string) => words(phrase).map(stem)

interface Phrase {
  forms: string[][]
  group?: string[]
  method: boolean
}

const PHRASES: Phrase[] = [
  ...SYNONYMS.map((g) => ({ forms: g.map(toForm), group: g, method: METHOD_GROUPS.has(g[0]) })),
  ...METHODS.map((g) => ({ forms: g.map(toForm), method: true })),
]

const PROTEIN_FORMS: { kind: string; form: string[] }[] = Object.entries(PROTEINS).flatMap(([kind, list]) =>
  list.map((p) => ({ kind, form: toForm(p) })),
)

/** Where `form` starts in `tokens` (a run of words), or -1. */
function findRun(tokens: string[], form: string[], from = 0): number {
  outer: for (let i = from; i + form.length <= tokens.length; i++) {
    for (let j = 0; j < form.length; j++) if (tokens[i + j] !== form[j]) continue outer
    return i
  }
  return -1
}

/** The protein kinds named in some stemmed words ("Easy Crockpot Carnitas" -> pork). */
export function proteinsIn(tokens: string[]): string[] {
  const kinds = new Set<string>()
  for (const p of PROTEIN_FORMS) if (findRun(tokens, p.form) >= 0) kinds.add(p.kind)
  return [...kinds]
}

/** True when two protein kinds can be the same dish (chicken and chicken; fish and salmon; vegan and tofu). */
export function compatibleProteins(a: string, b: string): boolean {
  return a === b || !!COVERS[a]?.includes(b) || !!COVERS[b]?.includes(a)
}

/**
 * True when a title is clearly about a different protein than the search ("salsa chicken" -> "Easy Crockpot
 * Carnitas", "Beef Chili" for "vegan chili"). A title naming no protein never conflicts.
 */
export function proteinConflict(queryKinds: string[], titleKinds: string[]): boolean {
  if (!queryKinds.length || !titleKinds.length) return false
  return !queryKinds.some((q) => titleKinds.some((t) => compatibleProteins(q, t)))
}

/** The search's lower-case text, as sent to the sites: no quotes or leading minus signs (WordPress reads those). */
export function normQuery(q: string): string {
  return q
    .toLowerCase()
    .replace(/[“”"«»]/g, ' ')
    .replace(/(^|\s)[-–—]+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function roleOf(form: string[], method: boolean): ConceptRole {
  if (method) return 'method'
  if (PROTEIN_FORMS.some((p) => findRun(form, p.form) >= 0)) return 'protein'
  if (form.length === 1 && (GENERIC.has(form[0]) || /^\d+$/.test(form[0]))) return 'generic'
  return 'word'
}

/** What a search is about: its concepts in order, each with its other names. */
export function analyzeQuery(query: string): QueryInfo {
  const norm = normQuery(query)
  const raw = words(norm)
  const stems = raw.map(stem)
  const concepts: Concept[] = []
  const seen = new Set<string>()
  const add = (c: Concept) => {
    const id = c.forms[0].join(' ')
    if (seen.has(id)) return
    seen.add(id)
    concepts.push(c)
  }
  for (let i = 0; i < stems.length; ) {
    // the longest phrase that starts here ("mac and cheese" before "mac")
    let best: { phrase: Phrase; len: number } | null = null
    for (const phrase of PHRASES) {
      for (const f of phrase.forms) {
        if (f.length > (best?.len ?? 0) && findRun(stems, f, i) === i) best = { phrase, len: f.length }
      }
    }
    if (best) {
      const typed = raw.slice(i, i + best.len).join(' ')
      add({ text: typed, forms: best.phrase.forms, role: roleOf(best.phrase.forms[0], best.phrase.method), group: best.phrase.group })
      i += best.len
      continue
    }
    const w = raw[i]
    if (!FILLER.has(w) && !STOP.has(w) && w.length > 1) add({ text: w, forms: [[stems[i]]], role: roleOf([stems[i]], false) })
    i++
  }
  return { norm, concepts, proteins: proteinsIn(stems) }
}

/** Concepts that pick the dish: proteins and dish words; or, when a search has none ("slow cooker"), all of them. */
export function distinctive(info: QueryInfo): Concept[] {
  const d = info.concepts.filter((c) => c.role === 'protein' || c.role === 'word')
  return d.length ? d : info.concepts
}

/** The other name to try for a concept: the usual one, or the second when the usual one was typed. */
function alternate(c: Concept): string | undefined {
  if (!c.group) return undefined
  const typed = toForm(c.text).join(' ')
  const first = c.group[0]
  return toForm(first).join(' ') === typed ? c.group[1] : first
}

/**
 * The simpler searches to send a site that found little for the whole query, most useful first:
 *   the query with another name swapped in ("crockpot salsa chicken" -> "slow cooker salsa chicken")
 *   its two most telling words, without the cooking method or descriptions ("salsa chicken")
 * Never the query itself, never one word on its own (too broad to be worth a request).
 */
export function fallbackQueries(info: QueryInfo, max = 2): string[] {
  const out: string[] = []
  const push = (q: string) => {
    const s = normQuery(q)
    if (s && s !== info.norm && !out.includes(s)) out.push(s)
  }
  const swap = info.concepts.find((c) => alternate(c))
  if (swap) {
    const alt = alternate(swap)!
    push(info.concepts.map((c) => (c === swap ? alt : c.text)).join(' '))
  }
  const key = distinctive(info).filter((c) => c.role !== 'method' && c.role !== 'generic')
  if (key.length >= 2) {
    // the protein (when there is one) and the first other word, in the order they were typed
    const protein = key.find((c) => c.role === 'protein')
    const other = key.find((c) => c !== protein)!
    const pick = protein ? [protein, other] : key.slice(0, 2)
    const two = key.filter((c) => pick.includes(c)).map((c) => c.text)
    if (two.length === 2 && two.length < info.concepts.length) push(two.join(' '))
  }
  return out.slice(0, max)
}
