// Nutrition and cost per serving, worked out from the ingredients (lib/nutrition).
//
//   key.ts      main  name keys, Settings > Nutrition with defaults, the inputs hash, NUTRITION_VERSION
//   index.ts    main  this: freshness, the idle-time queue, hooks, the cook's fixes, prices and matches
//   log.ts      main  "I ate this": the local log and the seam for calorie-tracker bridges (Igloo CalTally...)
//   format.ts   main  kcal, grams and money as the UI shows them
//   compute.ts  lazy  works a recipe out: match.ts (which food), grams.ts (how much), foods.ts (the table)
//   foods.json  lazy  ~440 common ingredients from USDA SR28, with portion weights and typical US prices
//   ai.ts       lazy  "Estimate with AI": Claude fills in what the table can't match, marked as estimates
//
// Results are cached on the recipe (Recipe.nutritionCalc, with `hash` of what they came from), so they sync, back up
// and work offline. A stale or missing one is worked out in idle time and stored without touching `updatedAt`.
import { useEffect, useMemo } from 'react'
import type { Ingredient, Nutrition, NutritionCalc, NutritionFix, NutritionPrefs, Recipe } from '../../types'
import { useData } from '../../store/data'
import { onIdle } from '../motion'
import { NUTRITION_VERSION, inputsHash, lineKey, nutritionPrefs, type Prefs } from './key'

export { NUTRITION_VERSION, nutritionPrefs, lineKey, nameKey, DEFAULT_GOAL, type Prefs } from './key'

type Compute = typeof import('./compute')
let computeModule: Promise<Compute> | null = null

/** The lazy half: matcher, food table, prices. */
export function loadCompute(): Promise<Compute> {
  return (computeModule ??= import('./compute'))
}

/** Settings > Nutrition with its defaults, as a hook. */
export function useNutritionPrefs(): Prefs {
  const n = useData((s) => s.settings.nutrition)
  return useMemo(() => nutritionPrefs({ nutrition: n }), [n])
}

/**
 * A cached result still holds when it came from the same inputs. One from a newer app version is kept (an older app
 * never overwrites it); one from an older version is worked out again.
 */
export function isFresh(r: Pick<Recipe, 'ingredients' | 'servings' | 'nutritionCalc'>, prefs: Prefs): boolean {
  const c = r.nutritionCalc
  if (!c?.per || !c.lines) return false
  return c.v >= NUTRITION_VERSION && c.hash === inputsHash(r, prefs)
}

// ---------------------------------------------------------------------------
// The idle-time queue
// ---------------------------------------------------------------------------

const queue = new Set<string>()
/** Recipes that failed to work out this session: not retried in a loop. */
const failed = new Set<string>()
let pending: (() => void) | null = null
/** Recipes per idle slice. */
const SLICE = 12

/** Works these recipes out in idle time (if they are stale) and caches the results on them. */
export function requestNutrition(ids: Iterable<string>): void {
  for (const id of ids) if (!failed.has(id)) queue.add(id)
  if (!queue.size || pending) return
  pending = onIdle(() => void runQueue(), 1500)
}

async function runQueue(): Promise<void> {
  let m: Compute
  try {
    m = await loadCompute()
  } catch {
    pending = null
    return
  }
  const s = useData.getState()
  const prefs = nutritionPrefs(s.settings)
  const out: Record<string, NutritionCalc> = {}
  let n = 0
  for (const id of [...queue]) {
    queue.delete(id)
    const r = s.recipes[id]
    if (!r || isFresh(r, prefs)) continue
    try {
      out[id] = m.computeNutrition(r, prefs)
    } catch {
      failed.add(id)
    }
    if (++n >= SLICE) break
  }
  if (Object.keys(out).length) useData.getState().cacheNutrition(out)
  pending = null
  if (queue.size) pending = onIdle(() => void runQueue(), 1500)
}

/** Works a recipe out now (the breakdown sheet, a fix) and caches it. */
export async function computeNow(id: string): Promise<NutritionCalc | null> {
  const m = await loadCompute()
  const s = useData.getState()
  const r = s.recipes[id]
  if (!r) return null
  const prefs = nutritionPrefs(s.settings)
  if (isFresh(r, prefs)) return r.nutritionCalc!
  const calc = m.computeNutrition(r, prefs)
  useData.getState().cacheNutrition({ [id]: calc })
  return calc
}

// ---------------------------------------------------------------------------
// Reading it
// ---------------------------------------------------------------------------

export interface PerServing {
  per: Nutrition
  /** worked out from the ingredients, or the figure the recipe's source gave */
  from: 'ingredients' | 'recipe'
  /** estimated cost of one serving, US dollars */
  cost: number | null
}

/** Whether any line of a result counts towards it. */
export function hasCounted(c: NutritionCalc | null | undefined): boolean {
  return !!c?.lines?.some((l) => l.n && l.n[0] > 0 && l.s !== 'skip')
}

/** How many a batch made as written comes to: the cook's own count ("I made 36") when given, else the servings. */
export function madeCount(r: Pick<Recipe, 'servings' | 'madeYield'>): number {
  if (r.madeYield && r.madeYield > 0) return r.madeYield
  return r.servings > 0 ? r.servings : 1
}

function scaled(n: Nutrition, f: number): Nutrition {
  if (f === 1) return n
  const out: Nutrition = {}
  for (const [k, v] of Object.entries(n) as [keyof Nutrition, number | undefined][]) if (v != null) out[k] = v * f
  return out
}

/**
 * What a serving is: worked out from the ingredients when anything counted, else the source's own figure. With the
 * cook's own count (madeYield), one of those instead: the same batch, cut into more or fewer pieces.
 */
export function perServing(r: Pick<Recipe, 'nutritionCalc' | 'nutrition' | 'servings' | 'madeYield'>): PerServing | null {
  const c = r.nutritionCalc
  const servings = r.servings > 0 ? r.servings : 1
  const made = madeCount(r)
  const f = servings / made
  if (c && hasCounted(c)) return { per: scaled(c.per, f), from: 'ingredients', cost: c.cost != null ? c.cost / made : null }
  if (r.nutrition?.calories) return { per: scaled(r.nutrition, f), from: 'recipe', cost: c?.cost != null ? c.cost / made : null }
  return null
}

/** Lines that need the cook: not matched, a loose guess, or an amount the table had to assume. */
export function needsLook(c: NutritionCalc | null | undefined): { miss: number; guess: number } {
  let miss = 0
  let guess = 0
  for (const l of c?.lines ?? []) {
    if (l.s === 'miss') miss++
    else if (l.s === 'guess' || (l.s === 'size' && !l.n)) guess++
  }
  return { miss, guess }
}

/**
 * The recipe's result, kept up to date: a stale or missing one is queued for idle time. Returns what is cached
 * meanwhile (the last result, or nothing).
 */
export function useNutrition(r: Recipe | undefined): { calc: NutritionCalc | null; fresh: boolean; prefs: Prefs } {
  const prefs = useNutritionPrefs()
  const fresh = r ? isFresh(r, prefs) : true
  const want = !!r && !fresh && r.ingredients.length > 0
  const id = r?.id
  useEffect(() => {
    if (want && id) requestNutrition([id])
  }, [want, id])
  return { calc: r?.nutritionCalc ?? null, fresh, prefs }
}

/** Per-serving calories for several recipes (the plan, recipe cards), queueing the stale ones. */
export function useKcalFor(recipes: (Recipe | undefined)[], enabled = true): Map<string, number> {
  const prefs = useNutritionPrefs()
  const stale: string[] = []
  const out = new Map<string, number>()
  for (const r of recipes) {
    if (!r) continue
    if (enabled && r.ingredients.length && !isFresh(r, prefs)) stale.push(r.id)
    const p = perServing(r)
    if (p?.per.calories != null) out.set(r.id, p.per.calories)
  }
  const key = stale.join(',')
  useEffect(() => {
    if (enabled && key) requestNutrition(key.split(','))
  }, [enabled, key])
  return out
}

// ---------------------------------------------------------------------------
// The cook's fixes, prices and matches
// ---------------------------------------------------------------------------

/** Sets (or clears, with null) the cook's fix for one ingredient, then works the recipe out again. */
export function setFix(recipeId: string, ing: Pick<Ingredient, 'name'>, fix: NutritionFix | null): Promise<void> {
  return setFixes(recipeId, { [lineKey(ing)]: fix })
}

/** Sets several fixes at once (by line key; null clears one), then works the recipe out again. */
export async function setFixes(recipeId: string, patch: Record<string, NutritionFix | null>): Promise<void> {
  const m = await loadCompute()
  const s = useData.getState()
  const r = s.recipes[recipeId]
  if (!r) return
  const fixes = { ...(r.nutritionCalc?.fixes ?? {}) }
  for (const [key, fix] of Object.entries(patch)) {
    if (fix) fixes[key] = fix
    else delete fixes[key]
  }
  const base: Recipe = { ...r, nutritionCalc: { ...(r.nutritionCalc ?? emptyCalc()), fixes } }
  const calc = m.computeNutrition(base, nutritionPrefs(s.settings))
  if (!Object.keys(fixes).length) delete calc.fixes
  // a fix is the cook's own edit: it bumps updatedAt like any other
  useData.getState().updateRecipe(recipeId, { nutritionCalc: calc })
}

function emptyCalc(): NutritionCalc {
  return { v: NUTRITION_VERSION, hash: '', per: {}, cost: null, lines: [], at: 0 }
}

function setPrefs(patch: (n: NutritionPrefs) => NutritionPrefs): void {
  const s = useData.getState()
  s.setSettings({ nutrition: patch({ ...(s.settings.nutrition ?? {}) }) })
}

/** Settings > Nutrition switches and the goal. */
export function setNutritionPrefs(patch: Partial<Pick<NutritionPrefs, 'calories' | 'cost' | 'cardKcal' | 'goal'>>): void {
  setPrefs((n) => ({ ...n, ...patch }))
}

/** Remembers which food an ingredient name is, for every recipe (null forgets it). */
export function rememberFood(key: string, foodId: string | null): void {
  setPrefs((n) => {
    const foods = { ...(n.foods ?? {}) }
    if (foodId) foods[key] = foodId
    else delete foods[key]
    return { ...n, foods: Object.keys(foods).length ? foods : undefined }
  })
}

/** The cook's own price for a food (or "name:<key>"), remembered for next time; null goes back to the typical one. */
export function setPrice(key: string, price: [number, string] | null): void {
  setPrefs((n) => {
    const prices = { ...(n.prices ?? {}) }
    if (price) prices[key] = price
    else delete prices[key]
    return { ...n, prices: Object.keys(prices).length ? prices : undefined }
  })
}

/** Forgets every personal price. */
export function clearPrices(): void {
  setPrefs((n) => ({ ...n, prices: undefined }))
}
