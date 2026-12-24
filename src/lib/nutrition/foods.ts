// The food table (foods.json, built by scripts/nutrition/build-foods.mjs from USDA SR28) and its name index.
// Lazy: only ./compute and the breakdown sheet import this, never the main chunk.
import table from './foods.json'
import { nameKey } from './key'

/** Per 100 g: kcal, protein, carbs, fat, fiber, sugar (g), sodium (mg). */
export type Values = [number, number, number, number, number, number, number]

export interface Food {
  id: string
  name: string
  /** how recipes write it, normalised (nameKey); a loose name ("cheese") is a best guess */
  names: { key: string; loose: boolean }[]
  v: Values
  /** grams per ml */
  d?: number
  /** grams per unit: each, large, clove, stick, can... */
  u: Record<string, number>
  /** typical US price [usd, per] */
  p?: [number, string]
  /** the cooked form */
  ck?: string
  /** share of a can's net weight left once drained */
  dr?: number
  /** share of a bone-in weight that is bone */
  r?: number
  /** juice of the fruit: [food id, grams per fruit] */
  j?: [string, number]
  /** zest of the fruit: [food id, grams per fruit] */
  z?: [string, number]
  /** values are our estimate from typical labels, not USDA's */
  est?: boolean
  /** USDA SR28 number */
  ndb?: string
}

interface Row {
  i: string
  n: string
  s: string
  v: Values
  d?: number
  u?: Record<string, number>
  p?: [number, string]
  ck?: string
  dr?: number
  r?: number
  j?: [string, number]
  z?: [string, number]
  est?: number
  ndb?: string
}

export interface FoodDb {
  foods: Food[]
  byId: Map<string, Food>
  /** name key -> food (a loose name only when no exact one has it) */
  byKey: Map<string, { food: Food; loose: boolean }>
  /** single words that are a food on their own ("almond", "chicken"): a modifier like that makes a match a guess */
  foodWords: Set<string>
  source: string
}

let db: FoodDb | null = null

/** The table, indexed. Built once. */
export function foodDb(): FoodDb {
  if (db) return db
  const rows = (table as unknown as { foods: Row[]; source: string }).foods
  const foods: Food[] = []
  const byId = new Map<string, Food>()
  const byKey = new Map<string, { food: Food; loose: boolean }>()
  for (const r of rows) {
    const names: Food['names'] = []
    for (const raw of r.s.split('|')) {
      const loose = raw.startsWith('~')
      const key = nameKey(loose ? raw.slice(1) : raw).key
      if (!key) continue
      names.push({ key, loose })
    }
    const food: Food = {
      id: r.i, name: r.n, names, v: r.v, d: r.d, u: r.u ?? {}, p: r.p, ck: r.ck, dr: r.dr, r: r.r, j: r.j, z: r.z,
      est: r.est === 1, ndb: r.ndb,
    }
    foods.push(food)
    byId.set(food.id, food)
    for (const n of names) {
      const had = byKey.get(n.key)
      // an exact name beats a loose one; otherwise the first food listed keeps it
      if (!had || (had.loose && !n.loose)) byKey.set(n.key, { food, loose: n.loose })
    }
  }
  const foodWords = new Set<string>()
  for (const k of byKey.keys()) if (!k.includes(' ')) foodWords.add(k)
  db = { foods, byId, byKey, foodWords, source: (table as { source: string }).source }
  return db
}

export interface SearchHit {
  food: Food
  /** the name it was found by */
  label: string
  score: number
}

/** Foods for the "fix the match" search: names containing every typed word, best first. */
export function searchFoods(query: string, limit = 30): SearchHit[] {
  const { foods } = foodDb()
  const q = nameKey(query).key
  if (!q) return []
  const words = q.split(' ')
  const hits: SearchHit[] = []
  for (const food of foods) {
    let best: SearchHit | null = null
    const display = nameKey(food.name).key
    for (const key of [display, ...food.names.map((n) => n.key)]) {
      const parts = key.split(' ')
      if (!words.every((w) => parts.some((p) => p.startsWith(w)))) continue
      let score = key === q ? 100 : key.startsWith(q) ? 60 : 30
      if (key === display) score += 10
      score -= key.length / 10
      if (!best || score > best.score) best = { food, label: key, score }
    }
    if (best) hits.push(best)
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
