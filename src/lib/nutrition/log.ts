// "I ate this": servings eaten, logged on this device for whoever's recipes are showing (one log per account, like
// their recipes: lib/accounts), and handed to every calorie-tracker bridge.
//
// The seam for trackers: a bridge (Igloo CalTally, Android Health Connect...) calls addBridge() once and hears about
// each entry as it is logged or taken back. Nothing here waits for a bridge, and a bridge that fails never loses an
// entry: the device's log is the record. An entry maps onto Health Connect's NutritionRecord as
//   startTime = endTime = at, mealType = meal, name = title, energy = per.calories x servings (kcal),
//   protein, totalCarbohydrate, totalFat, dietaryFiber, sugar = per x servings (g), sodium = per.sodium x servings (mg).
// eatenCsv() and nutritionCsv() are the plain exports (a day's log; every recipe's numbers per serving).
import { useEffect } from 'react'
import { create } from 'zustand'
import type { MealSlot, Nutrition, Recipe } from '../../types'
import { useData } from '../../store/data'
import { load, save } from '../persist'
import { uid } from '../id'
import { todayKey, toKey } from '../dates'
import { madeCount, perServing } from './index'

export interface EatenEntry {
  id: string
  /** when it was eaten, ms since the epoch */
  at: number
  /** the local day, "YYYY-MM-DD" */
  day: string
  meal: MealSlot | null
  /** the recipe it was, if it still exists */
  recipeId: string | null
  title: string
  /** how many servings */
  servings: number
  /** one serving as it was when logged: later edits to the recipe don't rewrite the log */
  per: Nutrition
  /** worked out from the ingredients, the recipe's own figure, or typed in */
  from: 'ingredients' | 'recipe' | 'manual'
}

export interface NutritionBridge {
  /** stable id, e.g. "caltally" or "health-connect" */
  id: string
  /** what the app calls it: "Igloo CalTally" */
  name: string
  /** an entry was logged here; send it on. It may throw or reject: the entry stays logged on the device either way. */
  logged(entry: EatenEntry): void | Promise<void>
  /** an entry was taken back (Undo, or removed from the list) */
  removed?(entry: EatenEntry): void | Promise<void>
}

const bridges = new Map<string, NutritionBridge>()

/** Connects a calorie-tracker bridge. Returns a function that disconnects it. */
export function addBridge(b: NutritionBridge): () => void {
  bridges.set(b.id, b)
  return () => {
    if (bridges.get(b.id) === b) bridges.delete(b.id)
  }
}

/** The bridges connected now. */
export function connectedBridges(): NutritionBridge[] {
  return [...bridges.values()]
}

function tell(kind: 'logged' | 'removed', e: EatenEntry): void {
  for (const b of bridges.values()) {
    try {
      const fn = kind === 'logged' ? b.logged : b.removed
      void Promise.resolve(fn?.call(b, e)).catch(() => {})
    } catch {
      // a bridge's failure is the bridge's: the device keeps the entry
    }
  }
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

/** Entries kept per account; older ones drop off. */
const KEEP = 2000

interface EatenState {
  /** whose log this is (useData's slot) */
  slot: string | null
  entries: EatenEntry[]
  ready: boolean
}

export const useEaten = create<EatenState>()(() => ({ slot: null, entries: [], ready: false }))

const keyFor = (slot: string) => `nutrition:eaten:${slot}`

let loading: Promise<void> | null = null

/** Loads the log of whoever's recipes are showing (again when that changes). */
export function loadEaten(): Promise<void> {
  const slot = useData.getState().slot
  if (useEaten.getState().slot === slot && useEaten.getState().ready) return Promise.resolve()
  if (loading) return loading
  loading = (async () => {
    const entries = await load<EatenEntry[]>(keyFor(slot)).catch(() => undefined)
    // the person showing may have changed while it loaded
    if (useData.getState().slot === slot) useEaten.setState({ slot, entries: Array.isArray(entries) ? entries : [], ready: true })
  })().finally(() => {
    loading = null
    if (useData.getState().slot !== useEaten.getState().slot) void loadEaten()
  })
  return loading
}

// A switch to another account shows their log.
useData.subscribe((s, prev) => {
  if (s.slot !== prev.slot && useEaten.getState().slot !== null) {
    useEaten.setState({ slot: null, entries: [], ready: false })
    void loadEaten()
  }
})

function write(entries: EatenEntry[]): void {
  const slot = useEaten.getState().slot ?? useData.getState().slot
  const kept = entries.length > KEEP ? entries.slice(entries.length - KEEP) : entries
  useEaten.setState({ slot, entries: kept, ready: true })
  void save(keyFor(slot), kept)
}

/** A meal for the time of day. */
export function mealAt(t: number): MealSlot {
  const d = new Date(t)
  const h = d.getHours() + d.getMinutes() / 60
  if (h >= 4 && h < 10.5) return 'breakfast'
  if (h >= 10.5 && h < 15) return 'lunch'
  if (h >= 17 && h < 22) return 'dinner'
  return 'snack'
}

export interface LogInput {
  recipe: Pick<Recipe, 'id' | 'title' | 'servings' | 'nutrition' | 'nutritionCalc'>
  servings: number
  meal?: MealSlot | null
  at?: number
}

/** Logs servings of a recipe as eaten. Returns the entry (and its undo), or null when the recipe has no numbers. */
export async function logServing(input: LogInput): Promise<{ entry: EatenEntry; undo: () => void } | null> {
  const p = perServing(input.recipe)
  if (!p || !(input.servings > 0)) return null
  await loadEaten()
  const at = input.at ?? Date.now()
  const entry: EatenEntry = {
    id: uid('e'),
    at,
    day: toKey(new Date(at)),
    meal: input.meal === undefined ? mealAt(at) : input.meal,
    recipeId: input.recipe.id,
    title: input.recipe.title,
    servings: Math.round(input.servings * 100) / 100,
    per: p.per,
    from: p.from,
  }
  write([...useEaten.getState().entries, entry])
  tell('logged', entry)
  return { entry, undo: () => removeEaten(entry.id) }
}

/** Takes an entry back. */
export function removeEaten(id: string): void {
  const entries = useEaten.getState().entries
  const gone = entries.find((e) => e.id === id)
  if (!gone) return
  write(entries.filter((e) => e.id !== id))
  tell('removed', gone)
}

/** Puts entries from a backup back (ones already here are kept as they are). */
export async function mergeEaten(incoming: EatenEntry[]): Promise<number> {
  await loadEaten()
  const have = new Set(useEaten.getState().entries.map((e) => e.id))
  const add = incoming.filter((e) => e && typeof e.id === 'string' && !have.has(e.id))
  if (add.length) write([...useEaten.getState().entries, ...add].sort((a, b) => a.at - b.at))
  return add.length
}

/** One entry's numbers: a serving times how many. */
export function entryTotals(e: Pick<EatenEntry, 'per' | 'servings'>): Nutrition {
  const out: Nutrition = {}
  for (const k of ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const) {
    const v = e.per[k]
    if (v != null) out[k] = v * e.servings
  }
  return out
}

/** The day's entries and their sum. */
export function dayTotals(entries: EatenEntry[], day: string): { entries: EatenEntry[]; total: Nutrition } {
  const today = entries.filter((e) => e.day === day)
  const total: Nutrition = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }
  for (const e of today) {
    const t = entryTotals(e)
    for (const k of Object.keys(total) as (keyof Nutrition)[]) total[k] = (total[k] ?? 0) + (t[k] ?? 0)
  }
  return { entries: today, total }
}

/** Today's log, for the person showing. */
export function useEatenToday(): { entries: EatenEntry[]; total: Nutrition; ready: boolean } {
  const entries = useEaten((s) => s.entries)
  const ready = useEaten((s) => s.ready)
  useEffect(() => {
    if (!ready) void loadEaten()
  }, [ready])
  return { ...dayTotals(entries, todayKey()), ready }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n'
const fix1 = (n: number | undefined) => (n == null ? '' : Math.round(n * 10) / 10)

/** The log as CSV: one row per entry, totals for the servings eaten. */
export function eatenCsv(entries: EatenEntry[]): string {
  const rows: unknown[][] = [['date', 'time', 'meal', 'recipe', 'servings', 'calories_kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'sodium_mg', 'source']]
  for (const e of entries) {
    const t = entryTotals(e)
    const d = new Date(e.at)
    rows.push([e.day, `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, e.meal ?? '', e.title, e.servings,
      Math.round(t.calories ?? 0), fix1(t.protein), fix1(t.carbs), fix1(t.fat), fix1(t.fiber), fix1(t.sugar), Math.round(t.sodium ?? 0), e.from])
  }
  return csv(rows)
}

/** Every recipe's numbers per serving, as CSV. */
export function nutritionCsv(recipes: Recipe[]): string {
  const rows: unknown[][] = [['recipe', 'servings', 'calories_kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g', 'sodium_mg', 'cost_per_serving_usd', 'source']]
  for (const r of [...recipes].sort((a, b) => a.title.localeCompare(b.title))) {
    const p = perServing(r)
    if (!p) continue
    rows.push([r.title, madeCount(r), Math.round(p.per.calories ?? 0), fix1(p.per.protein), fix1(p.per.carbs), fix1(p.per.fat), fix1(p.per.fiber),
      fix1(p.per.sugar), Math.round(p.per.sodium ?? 0), p.cost != null ? Math.round(p.cost * 100) / 100 : '', p.from])
  }
  return csv(rows)
}
