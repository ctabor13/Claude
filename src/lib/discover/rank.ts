// Relevance for Discover: how well a result fits the search, and which results to leave out.
//
// A result scores by the search's concepts (query.ts) it mentions: in its TITLE (full weight) or only in its excerpt
// (a third). Dish words and proteins weigh most, cooking methods less, descriptions ("easy", "creamy") least. Left out:
//   roundups ("Favorite Mexican Crockpot Recipes")       they have no recipe card to open
//   another protein ("Easy Crockpot Carnitas" for chicken)   clearly a different dish
//   off-topic (none of the telling words in the title, nor all of them in the excerpt, or a score under MIN_SCORE)
import type { DiscoverResult } from './types'
import { analyzeQuery, distinctive, proteinConflict, proteinsIn, compatibleProteins, type Concept, type QueryInfo } from './query'
import { isRoundup, stem, words } from './text'

const WEIGHT: Record<Concept['role'], number> = { protein: 1, word: 1, method: 0.7, generic: 0.4 }
/** An excerpt mention counts for this much of a title mention. */
const EXCERPT = 0.35
/** Below this a result is too loose a match to show (one of three equal concepts scores 0.33). */
export const MIN_SCORE = 0.34
/** A search names a protein the result never mentions (title or excerpt): it is probably a side or a sauce. */
const MISSING_PROTEIN = 0.6
/** A title without any of the search's dish words (it only shares the protein or the cooking method). */
const DISH_MISSING = 0.72

export type Verdict =
  | { keep: true; score: number }
  | { keep: false; score: 0; why: 'roundup' | 'protein' | 'offtopic' }

const tokens = (s: string | undefined) => (s ? words(s).map(stem) : [])

/** A concept in some words: any of its forms as a run; one long word also as the start of a word ("tacos", "salsas"). */
export function mentions(tokens: string[], c: Concept): boolean {
  return c.forms.some((f) => {
    if (f.length === 1) return tokens.some((t) => t === f[0] || (f[0].length >= 4 && t.startsWith(f[0])))
    outer: for (let i = 0; i + f.length <= tokens.length; i++) {
      for (let j = 0; j < f.length; j++) if (tokens[i + j] !== f[j]) continue outer
      return true
    }
    return false
  })
}

/** How well one result fits the search (0..1), or why it is left out. */
export function judge(r: Pick<DiscoverResult, 'title' | 'excerpt'>, query: string | QueryInfo): Verdict {
  const info = typeof query === 'string' ? analyzeQuery(query) : query
  if (isRoundup(r.title)) return { keep: false, score: 0, why: 'roundup' }
  const title = tokens(r.title)
  const titleKinds = proteinsIn(title)
  if (proteinConflict(info.proteins, titleKinds)) return { keep: false, score: 0, why: 'protein' }
  if (!info.concepts.length) return { keep: true, score: 0.5 }

  const excerpt = tokens(r.excerpt)
  const telling = new Set(distinctive(info))
  let total = 0
  let got = 0
  let tellingInTitle = false
  let tellingAnywhere = 0
  for (const c of info.concepts) {
    const w = WEIGHT[c.role]
    total += w
    const inTitle = mentions(title, c)
    const inExcerpt = !inTitle && mentions(excerpt, c)
    if (inTitle) got += w
    else if (inExcerpt) got += w * EXCERPT
    if (telling.has(c)) {
      if (inTitle) tellingInTitle = true
      if (inTitle || inExcerpt) tellingAnywhere++
    }
  }
  // A telling word in the title, or every telling word at least in the excerpt.
  if (!tellingInTitle && tellingAnywhere < telling.size) return { keep: false, score: 0, why: 'offtopic' }
  let score = got / total
  // ("vegan chili" doesn't need "vegan" in the title: what matters there is that no meat is.)
  const meats = info.proteins.filter((k) => k !== 'veg')
  if (meats.length) {
    const named = [...titleKinds, ...proteinsIn(excerpt)]
    if (!meats.some((q) => named.some((t) => compatibleProteins(q, t)))) score *= MISSING_PROTEIN
  }
  // Between equal matches, the more focused title first ("Crockpot Salsa Chicken" before "... Tacos with Lime Crema").
  const extra = Math.max(0, title.length - info.concepts.reduce((n, c) => n + c.forms[0].length, 0))
  score -= Math.min(0.06, extra * 0.01)
  if (score < MIN_SCORE) return { keep: false, score: 0, why: 'offtopic' }
  // The dish words ("salsa" in "crockpot salsa chicken") say what the recipe IS; a title with none of them ("Chicken
  // Fajitas", "Slow Cooker Chicken Peanut Noodles") shares only the method or protein: still shown, below those that do.
  const dishWords = info.concepts.filter((c) => c.role === 'word')
  if (dishWords.length && !dishWords.some((c) => mentions(title, c))) score *= DISH_MISSING
  return { keep: true, score: Math.min(1, score) }
}

/** The results worth showing, best first (each keeps its own order among equals). */
export function relevant(results: DiscoverResult[], query: string | QueryInfo): DiscoverResult[] {
  const info = typeof query === 'string' ? analyzeQuery(query) : query
  return results
    .map((r, i) => ({ r, i, v: judge(r, info) }))
    .filter((x) => x.v.keep)
    .sort((a, b) => b.v.score - a.v.score || a.i - b.i)
    .map((x) => x.r)
}

/** Scores close enough to count as equally good: results within a band are taken in turns from each site. Narrow
 *  bands, so a much better match is never shuffled behind a weaker one just to vary the sites. */
export const BANDS = [0.9, 0.78, 0.66, 0.54, 0.44, MIN_SCORE]

export function bandOf(score: number): number {
  const i = BANDS.findIndex((b) => score >= b)
  return i < 0 ? BANDS.length : i
}

export interface Ranked {
  r: DiscoverResult
  score: number
  /** which source's list it came from */
  source: number
}

/** Every list's results that are worth showing, with their scores. */
export function scoreLists(lists: DiscoverResult[][], query: string | QueryInfo): Ranked[][] {
  const info = typeof query === 'string' ? analyzeQuery(query) : query
  return lists.map((list, source) =>
    list
      .map((r, i) => ({ r, i, v: judge(r, info) }))
      .filter((x) => x.v.keep)
      .sort((a, b) => b.v.score - a.v.score || a.i - b.i)
      .map((x) => ({ r: x.r, score: x.v.score, source })),
  )
}
