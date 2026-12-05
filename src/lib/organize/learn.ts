// Learning from what is already filed: each recipe becomes a weighted bag of words (title, tags, cuisine, course,
// ingredients, a little of the description, and a few derived flags such as quick or meatless), weighted by how rare
// each word is in this library. A cookbook's profile is its recipes together; a recipe fits a cookbook as much as it
// resembles the profile and its nearest members. That is how "Date night" or "Mum's classics" come to mean what this
// cook means by them.
import type { ID, Recipe } from '../../types'
import { signalsOf } from './signals'
import { stem, words } from './text'

export type Vec = Map<string, number>

const STOP = new Set(
  (
    'a an and the of with in on for to from my your our easy best perfect classic simple homemade recipe style ultimate favorite favourite ' +
    'whole fresh freshly ground large small medium chopped minced sliced diced grated extra virgin divided plus more taste optional unsalted ' +
    'kosher sea salt pepper black water oil olive cup cups tbsp tsp tablespoon teaspoon clove cloves pinch about into or finely roughly ' +
    'thinly room temperature packed cut pieces piece inch serving garnish needed if like lightly beaten cold warm hot juice zest wedges ' +
    'leaves sprigs handful bunch can tin jar drained rinsed peeled trimmed halved quartered softened melted at least you it this that is are ' +
    'be will so as all its into over then until up out one two three four make made get your'
  ).split(' '),
)

function add(v: Vec, key: string, w: number) {
  if (w > (v.get(key) ?? 0)) v.set(key, w)
}

function addWords(v: Vec, text: string, w: number, limit = 60) {
  let n = 0
  for (const word of words(text)) {
    if (word.length < 3 || STOP.has(word) || /^\d/.test(word)) continue
    add(v, stem(word), w)
    if (++n >= limit) break
  }
}

const termCache = new WeakMap<Recipe, Vec>()

/** A recipe's terms and their weights, before rarity is taken into account. */
export function termsOf(r: Recipe): Vec {
  let v = termCache.get(r)
  if (v) return v
  const s = signalsOf(r)
  v = new Map()
  addWords(v, s.title, 3)
  addWords(v, s.tags, 2)
  const cuisine = s.cuisine ?? s.guessedCuisine
  if (cuisine) add(v, `c:${cuisine}`, s.cuisine ? 2 : 1.2)
  if (s.course) add(v, `k:${s.course}`, 1.5)
  for (const i of (r.ingredients ?? []).slice(0, 16)) addWords(v, (i.name || i.raw || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim(), 1, 4)
  addWords(v, s.desc, 0.5, 30)
  const flag = (k: string, on: boolean) => on && add(v!, `f:${k}`, 1.5)
  flag('quick', s.minutes != null && s.minutes <= 35)
  flag('slow', s.minutes != null && s.minutes > 90)
  flag('meatless', s.hasIngredients && !s.meat && !s.seafood)
  flag('sweet', s.sweet)
  flag('main', s.main)
  flag('soup', s.soup)
  flag('pasta', s.pasta)
  for (const p of s.proteins) add(v, `p:${p}`, 1.5)
  termCache.set(r, v)
  return v
}

/** Word rarity across a library, and each recipe's weighted, unit-length vector. */
export interface Library {
  size: number
  vec(r: Recipe): Vec
}

export function libraryOf(recipes: Recipe[]): Library {
  const df = new Map<string, number>()
  for (const r of recipes) for (const k of termsOf(r).keys()) df.set(k, (df.get(k) ?? 0) + 1)
  const n = recipes.length
  const vecs = new WeakMap<Recipe, Vec>()
  return {
    size: n,
    vec(r) {
      let out = vecs.get(r)
      if (out) return out
      out = new Map()
      let sq = 0
      for (const [k, w] of termsOf(r)) {
        const x = w * (Math.log((n + 1) / ((df.get(k) ?? 0) + 1)) + 1)
        out.set(k, x)
        sq += x * x
      }
      const len = Math.sqrt(sq) || 1
      for (const [k, x] of out) out.set(k, x / len)
      vecs.set(r, out)
      return out
    },
  }
}

export function cosine(a: Vec, b: Vec): number {
  if (a.size > b.size) [a, b] = [b, a]
  let dot = 0
  for (const [k, x] of a) {
    const y = b.get(k)
    if (y) dot += x * y
  }
  return dot
}

/** What a cookbook's recipes have in common. */
export interface Profile {
  members: Recipe[]
  /** the members' vectors added up (not unit length) */
  sum: Vec
}

export function profileOf(members: Recipe[], lib: Library): Profile {
  const sum: Vec = new Map()
  for (const m of members) for (const [k, x] of lib.vec(m)) sum.set(k, (sum.get(k) ?? 0) + x)
  return { members, sum }
}

/** Fewest recipes a cookbook needs before what's in it says anything. */
export const MIN_MEMBERS = 2

/**
 * Where the recipes most like this one are filed: cookbook id -> the share (0..1) of its nearest filed neighbours'
 * likeness that sits in that cookbook. A recipe is never its own neighbour.
 */
export function votes(r: Recipe, filed: Recipe[], lib: Library, valid: (id: ID) => boolean, k = 6): Map<ID, number> {
  const v = lib.vec(r)
  const near: { m: Recipe; sim: number }[] = []
  for (const m of filed) {
    if (m.id === r.id) continue
    const sim = cosine(v, lib.vec(m))
    if (sim <= 0.05) continue
    near.push({ m, sim })
  }
  near.sort((a, b) => b.sim - a.sim)
  const top = near.slice(0, k)
  const total = top.reduce((t, x) => t + x.sim, 0)
  const out = new Map<ID, number>()
  if (!total) return out
  for (const { m, sim } of top) for (const c of m.collectionIds) if (valid(c)) out.set(c, (out.get(c) ?? 0) + sim / total)
  return out
}

/**
 * How much a recipe resembles a cookbook's recipes, 0..1 (calibrated so that about 0.5 means "clearly like them"),
 * or null when the cookbook has too few other recipes to learn from. A recipe already in the cookbook is left out of
 * its profile, so it never resembles itself.
 */
export function resemblance(r: Recipe, p: Profile, lib: Library, self: ID = r.id): number | null {
  const others = p.members.filter((m) => m.id !== self)
  if (others.length < MIN_MEMBERS) return null
  const v = lib.vec(r)
  let centroid = p.sum
  if (others.length !== p.members.length) {
    centroid = new Map(p.sum)
    for (const m of p.members) if (m.id === self) for (const [k, x] of lib.vec(m)) centroid.set(k, (centroid.get(k) ?? 0) - x)
  }
  let sq = 0
  for (const x of centroid.values()) sq += x * x
  const len = Math.sqrt(sq) || 1
  let dot = 0
  for (const [k, x] of v) {
    const y = centroid.get(k)
    if (y) dot += x * y
  }
  const centre = dot / len
  // the two nearest members
  let a = 0
  let b = 0
  for (const m of others) {
    const c = cosine(v, lib.vec(m))
    if (c > a) {
      b = a
      a = c
    } else if (c > b) b = c
  }
  const raw = 0.5 * centre + 0.5 * ((a + b) / 2)
  const sure = others.length >= 4 ? 1 : 0.8
  return Math.max(0, Math.min(1, (raw - LOW) / (HIGH - LOW))) * sure
}

/** Raw resemblance that means nothing, and that means a sure match (tuned on the fixtures). */
const LOW = 0.1
const HIGH = 0.42
