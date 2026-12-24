// Works out a recipe's calories, macros and cost from its ingredients: each line matched to a food (./match), weighed
// (./grams), and priced; the cook's fixes and their own prices and matches win. Lazy: ./engine loads this.
import type { Ingredient, Nutrition, NutritionCalc, NutritionFix, NutritionLine, Recipe } from '../../types'
import { getUnit } from '../parse'
import { foodDb, type Food, type FoodDb, type Values } from './foods'
import { amountOf, gramsFor } from './grams'
import { NUTRITION_VERSION, inputsHash, lineKey, type Prefs } from './key'
import { matchIngredient, namePart, plusLine, type Match } from './match'

export { foodDb, searchFoods } from './foods'
export type { Food, FoodDb } from './foods'

type N7 = [number, number, number, number, number, number, number]
const ZERO: N7 = [0, 0, 0, 0, 0, 0, 0]

/** Lines that are there for the pot, not the plate. */
const COOKING_WATER = /for (?:the )?(?:cooking|pasta|boiling|potato) water|for (?:the )?water|to salt the water|for boiling|in the water/i
const FRYING = /for (?:deep[- ]?)?frying|for the fryer|to fry|deep[- ]?fry/i

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

const PRICE_ML: Record<string, number> = { l: 1000, ml: 1, qt: 960, quart: 960, gal: 3840, gallon: 3840, pint: 480, 'fl oz': 30, cup: 240 }
const PRICE_G: Record<string, number> = { lb: 453.592, oz: 28.3495, kg: 1000, g: 1 }

/** The units a price can be per, in the price editor. */
export const PRICE_UNITS = ['lb', 'oz', 'kg', 'each', 'dozen', 'gal', 'qt', 'l', 'can', 'bunch', 'head', 'package'] as const

/** Grams one price unit of this food is, or null when it can't be told. */
export function gramsPerPriceUnit(per: string, food: Food | null): number | null {
  if (PRICE_G[per]) return PRICE_G[per]
  if (!food) return null
  if (food.u[per]) return food.u[per]
  if (PRICE_ML[per]) return PRICE_ML[per] * (food.d ?? 1)
  const each = food.u.each ?? food.u.medium
  if (per === 'each' && each) return each
  if (per === 'dozen' && each) return each * 12
  return null
}

/** US dollars per gram from a price, or null. */
export function perGram(price: [number, string] | undefined, food: Food | null): number | null {
  if (!price) return null
  const g = gramsPerPriceUnit(price[1], food)
  return g ? price[0] / g : null
}

/** The price that counts for a food: the cook's own, else the table's typical one. */
export function priceFor(food: Food, prefs: Pick<Prefs, 'prices'>): { price: [number, string] | undefined; mine: boolean } {
  const mine = prefs.prices[food.id]
  return mine ? { price: mine, mine: true } : { price: food.p, mine: false }
}

/** The personal price key of an ingredient that matched no food. */
export const namePriceKey = (key: string) => 'name:' + key

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

export interface LineOut extends NutritionLine {
  /** the ingredient (or the part after "plus") this line is */
  ing: Ingredient
  /** its fix key (lineKey) */
  key: string
  food: Food | null
  match: Match | null
  fix?: NutritionFix
}

function scaled(v: Values, grams: number): N7 {
  const f = grams / 100
  return v.map((x) => x * f) as N7
}

function round7(n: N7): N7 {
  return [Math.round(n[0]), r1(n[1]), r1(n[2]), r1(n[3]), r1(n[4]), r1(n[5]), Math.round(n[6])]
}
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100

/** A fix's values for the line's amount now: typed-in values scale with the amount when the unit is the same. */
function fixFactor(fix: { q?: number | null; u?: string | null }, ing: Ingredient): number {
  const q = amountOf(ing)
  if (!fix.q || q == null || (fix.u ?? null) !== (ing.unit ?? null)) return 1
  return q / fix.q
}

/** One line, worked out. */
export function workLine(ing: Ingredient, fixes: Record<string, NutritionFix> | undefined, prefs: Prefs, db: FoodDb): LineOut {
  const name = namePart(ing)
  const part = name === ing.name ? ing : { ...ing, name }
  const key = lineKey(part)
  const fix = fixes?.[key]
  const base = { id: ing.id, ing: part, key, fix }

  if (fix?.k === 'skip') return { ...base, s: 'skip', food: null, match: null }
  if (fix?.k === 'own' || fix?.k === 'ai') {
    const f = fixFactor(fix, part)
    const mine = prefs.prices[namePriceKey(key)]
    const q = amountOf(part)
    const c = mine && q != null && mine[1] === (part.unit ?? 'each') ? mine[0] * q : fix.usd != null ? fix.usd * f : undefined
    return {
      ...base, s: fix.k === 'own' ? 'own' : 'est', food: null, match: null,
      n: round7(fix.n.map((x) => x * f) as N7), g: fix.g ? r1(fix.g * f) : undefined, c: c != null ? r2(c) : undefined,
    }
  }

  let match: Match | null = null
  let food: Food | null = null
  if (fix?.k === 'food' && db.byId.has(fix.food)) {
    food = db.byId.get(fix.food)!
    match = { food, loose: false, key }
  } else {
    match = matchIngredient(part, db, prefs.foods)
    food = match.food
  }

  const q = amountOf(part)
  if (!food) {
    const mine = prefs.prices[namePriceKey(key)]
    const c = mine && q != null && mine[1] === (part.unit ?? 'each') ? r2(mine[0] * q) : undefined
    return { ...base, s: q == null ? 'none' : 'miss', food: null, match, c }
  }
  if (q == null) return { ...base, s: 'none', f: food.id, food, match }

  // "juice of 1 lemon", "zest of 2 limes": the juice or the zest, by the fruit
  let counted = food
  let grams = gramsFor(part, food, { size: match?.size, unitNoun: match?.unitNoun })
  const note = part.note ?? ''
  if (!part.unit && (food.j || food.z)) {
    const juice = /juice/i.test(note) && food.j ? food.j : null
    const zest = !juice && /zest/i.test(note) && food.z ? food.z : null
    const take = juice ?? zest
    const into = take && db.byId.get(take[0])
    if (take && into) {
      counted = into
      grams = { g: q * take[1], bought: q * take[1], sure: true }
    }
  }
  if (!grams) return { ...base, s: 'size', f: food.id, food, match }

  let share = 1
  let why: string | undefined
  if (COOKING_WATER.test(note)) {
    share = 0
    why = 'for the cooking water, not counted'
  } else if (FRYING.test(note) && getUnit(part.unit)?.kind === 'volume' && grams.g >= 200) {
    share = 0.1
    why = 'frying oil: about a tenth soaks in'
  }

  const n = round7(scaled(counted.v, grams.g * share))
  const { price } = priceFor(counted, prefs)
  const pg = perGram(price, counted)
  const c = pg != null ? r2(pg * grams.bought * (share || 0)) : undefined
  const loose = !!match?.loose && fix?.k !== 'food'
  return {
    ...base, s: loose ? 'guess' : grams.sure ? 'ok' : 'size', f: counted.id, food: counted, match,
    g: r1(grams.g * share), n, c: share === 0 ? 0 : c, why,
  }
}

/** Every line of a recipe, with the part after "plus" as a line of its own. */
export function workLines(r: Pick<Recipe, 'ingredients' | 'nutritionCalc'>, prefs: Prefs, db: FoodDb = foodDb()): LineOut[] {
  const out: LineOut[] = []
  const fixes = r.nutritionCalc?.fixes
  for (const ing of r.ingredients) {
    out.push(workLine(ing, fixes, prefs, db))
    const extra = plusLine(ing)
    if (extra) out.push(workLine(extra, fixes, prefs, db))
  }
  return out
}

/** Sum of the lines that count. */
export function totals(lines: Pick<NutritionLine, 'n' | 's'>[]): N7 {
  const t: N7 = [...ZERO]
  for (const l of lines) {
    if (!l.n || l.s === 'skip') continue
    for (let i = 0; i < 7; i++) t[i] += l.n[i]
  }
  return t
}

export function toNutrition(n: N7): Nutrition {
  return { calories: Math.round(n[0]), protein: r1(n[1]), carbs: r1(n[2]), fat: r1(n[3]), fiber: r1(n[4]), sugar: r1(n[5]), sodium: Math.round(n[6]) }
}

/** The whole recipe, worked out: what Recipe.nutritionCalc caches. */
export function computeNutrition(r: Recipe, prefs: Prefs, db: FoodDb = foodDb(), now = Date.now()): NutritionCalc {
  const lines = workLines(r, prefs, db)
  const servings = r.servings > 0 ? r.servings : 1
  const t = totals(lines)
  const per = toNutrition(t.map((x) => x / servings) as N7)
  const priced = lines.filter((l) => l.c != null)
  const cost = priced.length ? r2(priced.reduce((a, l) => a + (l.c ?? 0), 0)) : null
  const calc: NutritionCalc = {
    v: NUTRITION_VERSION,
    hash: inputsHash(r, prefs, lines.map((l) => ({ f: l.f }))),
    per,
    cost,
    lines: lines.map(({ id, s, f, g, n, c, why }) => {
      const l: NutritionLine = { id, s }
      if (f) l.f = f
      if (g != null) l.g = g
      if (n) l.n = n
      if (c != null) l.c = c
      if (why) l.why = why
      return l
    }),
    at: now,
  }
  if (r.nutritionCalc?.fixes && Object.keys(r.nutritionCalc.fixes).length) calc.fixes = r.nutritionCalc.fixes
  return calc
}
