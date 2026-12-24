// What a recipe's nutrition is worked out from: the name key of an ingredient (shared by the matcher, the fixes and
// the personal lists) and the hash that says whether a cached result still holds. Small and dataset-free, so it
// lives in the main chunk; the matcher and the food table load lazily (./compute).
import type { Ingredient, NutritionPrefs, Recipe, Settings } from '../../types'
import { singularize, stripAccents } from '../parse/util'

/** Bumped whenever the food table or the matcher changes what a recipe adds up to. */
export const NUTRITION_VERSION = 1

/** Words that say how an ingredient is prepared or how much of it is wanted, not what it is. */
const NOISE = new Set([
  'chopped', 'finely', 'roughly', 'coarsely', 'thinly', 'thickly', 'minced', 'diced', 'sliced', 'grated',
  'julienned', 'julienne', 'cubed', 'halved', 'quartered', 'peeled', 'deveined', 'seeded', 'deseeded', 'cored',
  'trimmed', 'rinsed', 'drained', 'softened', 'melted', 'chilled', 'warmed', 'beaten', 'lightly', 'whisked', 'packed',
  'firmly', 'loosely', 'sifted', 'divided', 'freshly', 'ripe', 'very', 'organic', 'good', 'quality', 'about',
  'approximately', 'optional', 'room', 'temperature', 'cut', 'into', 'bite', 'sized', 'size', 'crumbled', 'zested',
  'juiced', 'squeezed', 'heaping', 'heaped', 'level', 'scant', 'generous', 'store', 'bought', 'storebought',
  'homemade', 'taste', 'garnish', 'needed', 'desired', 'the', 'a', 'an', 'crushed', 'smashed', 'torn', 'pitted',
  'stemmed', 'removed', 'toasted', 'baby', 'young', 'thick', 'thin', 'cracked', 'pure', 'plain', 'natural',
  'extra', 'virgin', 'premium', 'raw', 'uncooked', 'unpeeled', 'unshaken', 'full', 'unbleached', 'bleached',
  'enriched', 'grade', 'ceremonial', 'culinary', 'large', 'small', 'medium', 'big', 'jumbo', 'mini', 'petite', 'xl',
  'style', 'type', 'brand', 'any', 'your', 'favorite', 'favourite', 'such', 'lean',
])

/** Size words, kept aside: "3 large eggs" -> large. */
const SIZES: Record<string, string> = { large: 'large', big: 'large', small: 'small', medium: 'medium', jumbo: 'jumbo', mini: 'small', petite: 'small', xl: 'extra large' }

/** Spellings folded together after singularising. */
const FOLD: Record<string, string> = {
  leave: 'leaf', loave: 'loaf', halve: 'half', chily: 'chili', chilly: 'chili', chile: 'chili', chilli: 'chili',
  chillie: 'chili', yoghurt: 'yogurt', whisky: 'whiskey', catsup: 'ketchup', filet: 'fillet', yogourt: 'yogurt',
  confectioner: 'confectioners',
}

export interface NameKey {
  /** "large eggs" -> "egg"; "Boneless, Skinless Chicken Thighs" -> "boneless skinless chicken thigh" */
  key: string
  /** a size word the name carried: "large", "small"... */
  size?: string
}

/**
 * The normal form of an ingredient name: lowercase, no accents, brackets, punctuation, prep or size words, each word
 * singular. Words that change the food (fresh, dried, ground, whole, cooked, unsalted, low-fat...) stay.
 */
export function nameKey(name: string): NameKey {
  let s = stripAccents(name.toLowerCase())
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[’'`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/(\d)\s*%/g, '$1% ')
    .replace(/[^a-z0-9%/\s-]+/g, ' ')
    .replace(/(^|\s)-+|-+(\s|$)/g, ' ')
  let size: string | undefined
  if (/\bextra[\s-]large\b/.test(s)) {
    size = 'extra large'
    s = s.replace(/\bextra[\s-]large\b/g, ' ')
  }
  const words: string[] = []
  for (const raw of s.split(/\s+/)) {
    if (!raw) continue
    if (SIZES[raw]) size ??= SIZES[raw]
    if (NOISE.has(raw)) continue
    // a hyphenated word is matched as words: "all-purpose" -> "all purpose", "bone-in" -> "bone in"
    for (const part of raw.split('-')) {
      if (!part || NOISE.has(part)) continue
      const one = singularize(part)
      words.push(FOLD[one] ?? one)
    }
  }
  return { key: words.join(' '), size }
}

/** The key the cook's fixes and remembered matches use for an ingredient line. */
export function lineKey(ing: Pick<Ingredient, 'name'>): string {
  return nameKey(ing.name).key || ing.name.trim().toLowerCase()
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const DEFAULT_GOAL = 2000

export interface Prefs {
  calories: boolean
  cost: boolean
  cardKcal: boolean
  goal: number
  prices: Record<string, [number, string]>
  foods: Record<string, string>
}

const EMPTY: Record<string, never> = {}

/** Settings > Nutrition with the defaults filled in. */
export function nutritionPrefs(s: Pick<Settings, 'nutrition'> | undefined): Prefs {
  const n: NutritionPrefs = s?.nutrition ?? {}
  return {
    calories: n.calories !== false,
    cost: n.cost !== false,
    cardKcal: n.cardKcal === true,
    goal: n.goal && n.goal > 0 ? n.goal : DEFAULT_GOAL,
    prices: n.prices ?? EMPTY,
    foods: n.foods ?? EMPTY,
  }
}

// ---------------------------------------------------------------------------
// Hash: does a cached result still hold?
// ---------------------------------------------------------------------------

/** FNV-1a, 32 bits, as base 36. */
export function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** JSON with sorted keys, so the same map always hashes the same. */
function stable(v: unknown): string {
  if (v == null || typeof v !== 'object') return JSON.stringify(v ?? null)
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  const o = v as Record<string, unknown>
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}'
}

const prefsMemo = new WeakMap<object, { foods: object; h: string }>()
function prefsHash(p: Pick<Prefs, 'prices' | 'foods'>): string {
  const hit = prefsMemo.get(p.prices)
  if (hit && hit.foods === p.foods) return hit.h
  const h = fnv(stable([p.prices, p.foods]))
  prefsMemo.set(p.prices, { foods: p.foods, h })
  return h
}

const recipeMemo = new WeakMap<object, { prefs: string; h: string }>()

/** What a recipe's nutrition is worked out from, as a short hash (cached per recipe object). */
export function inputsHash(r: Pick<Recipe, 'ingredients' | 'servings' | 'nutritionCalc'>, p: Pick<Prefs, 'prices' | 'foods'>): string {
  const ph = prefsHash(p)
  const hit = recipeMemo.get(r)
  if (hit && hit.prefs === ph) return hit.h
  const lines = r.ingredients.map((i) => [i.name, i.quantity, i.quantityMax ?? null, i.unit, i.note ?? null])
  const h = fnv(stable([r.servings, lines, r.nutritionCalc?.fixes ?? null])) + ph
  recipeMemo.set(r, { prefs: ph, h })
  return h
}
