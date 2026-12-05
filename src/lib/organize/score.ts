// How well a recipe fits each cookbook: its name (concepts.ts) and what is already filed in it (learn.ts), combined.
// Small and synchronous, so the main bundle can file a new recipe at once (bestGuess); the review sheet and its
// batches build on the same scores (offline.ts).
import type { Collection, ID, Recipe } from '../../types'
import { nameScore, readName, VETO, type NameReading } from './concepts'
import { libraryOf, profileOf, resemblance, votes, type Library, type Profile } from './learn'
import { signalsOf } from './signals'

/** A suggestion is pre-selected as sure from here. */
export const SURE = 0.5
/** Below this a cookbook is not a fit at all, not even as a best guess. */
export const GUESS = 0.12

export interface Fit {
  collectionId: ID
  /** 0..1 */
  confidence: number
  /** from the name alone (null: the name says nothing we understand) */
  name: number | null
  /** from the recipes filed in it (null: too few to learn from) */
  learned: number | null
}

export interface Context {
  collections: Collection[]
  readings: Map<ID, NameReading>
  profiles: Map<ID, Profile>
  lib: Library
  /** recipes in at least one cookbook: what there is to learn from */
  filed: Recipe[]
  has: (id: ID) => boolean
}

let last: { recipes: unknown; collections: unknown; ctx: Context } | null = null

/**
 * Everything scoring needs, built once per state of the data (cached by the identity of the recipes and cookbooks
 * records, which change whenever anything in them does).
 */
export function contextOf(recipes: Record<ID, Recipe>, collections: Record<ID, Collection>): Context {
  if (last && last.recipes === recipes && last.collections === collections) return last.ctx
  const list = Object.values(recipes)
  const cols = Object.values(collections).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  const lib = libraryOf(list)
  const byCol = new Map<ID, Recipe[]>()
  for (const r of list) for (const c of r.collectionIds) if (collections[c]) byCol.set(c, [...(byCol.get(c) ?? []), r])
  const ctx: Context = {
    collections: cols,
    readings: new Map(cols.map((c) => [c.id, readingIn(c.name, list)])),
    profiles: new Map(cols.map((c) => [c.id, profileOf(byCol.get(c.id) ?? [], lib)])),
    lib,
    filed: list.filter((r) => r.collectionIds.some((c) => collections[c])),
    has: (id) => !!collections[id],
  }
  last = { recipes, collections, ctx }
  return ctx
}

/**
 * A cookbook's name as read for this library. A name read word for word ("Tacos") whose words appear in no recipe
 * here ("Shelf A", "Grandpa Joe") says nothing after all: only its recipes can teach what it means.
 */
function readingIn(name: string, recipes: Recipe[]): NameReading {
  const r = readName(name)
  if (r.opaque || r.kinds.length !== 1 || r.kinds[0][0].kind !== 'words') return r
  const literal = r.kinds[0][0]
  return recipes.some((x) => literal.score(signalsOf(x)) > 0) ? r : { kinds: [], opaque: true }
}

/** Name and learned evidence as one confidence: either can carry it, and agreement makes it surer. */
export function combine(name: number | null, learned: number | null): number {
  if (name === VETO) return 0
  // A name that is understood but says little for this recipe ("Brunch" for cookies) lets what's filed count less.
  if (name != null && learned != null) return 1 - (1 - 0.92 * name) * (1 - (0.3 + 0.42 * name) * learned)
  if (name != null) return 0.92 * name
  if (learned != null) return 0.85 * learned
  return 0
}

/**
 * How well `r` fits each cookbook, best first. Cookbooks it is already in and cookbooks that rule it out (chicken in
 * "Vegetarian") are left out.
 */
export function fitsFor(r: Recipe, ctx: Context): Fit[] {
  const s = signalsOf(r)
  const near = ctx.filed.length ? votes(r, ctx.filed, ctx.lib, ctx.has) : null
  const out: Fit[] = []
  for (const c of ctx.collections) {
    if (r.collectionIds?.includes(c.id)) continue
    const name = nameScore(s, ctx.readings.get(c.id)!)
    if (name === VETO) continue
    const like = resemblance(r, ctx.profiles.get(c.id)!, ctx.lib)
    const learned = like == null ? null : Math.min(1, 0.55 * like + 0.65 * (near?.get(c.id) ?? 0))
    out.push({ collectionId: c.id, confidence: combine(name, learned), name, learned })
  }
  return out.sort((a, b) => b.confidence - a.confidence)
}

/**
 * The one cookbook a recipe most likely belongs in, for filing it straight away (a recipe saved with no cookbook
 * picked). Always an answer when any cookbook could take it: when nothing fits well, the closest one. Null only
 * when there are no cookbooks, or every one rules the recipe out.
 */
export function bestGuess(r: Recipe, recipes: Record<ID, Recipe>, collections: Record<ID, Collection>): Fit | null {
  const ctx = contextOf(recipes, collections)
  const fits = fitsFor({ ...r, collectionIds: [] }, ctx)
  if (!fits.length) return null
  if (fits[0].confidence > 0) return fits[0]
  // Nothing fits at all: a cookbook for main meals for a main meal, else the biggest one (most likely a catch-all).
  const s = signalsOf(r)
  const mains = s.main ? fits.find((f) => /\b(dinner|main|supper|meal|weeknight|everyday)/i.test(ctx.collections.find((c) => c.id === f.collectionId)?.name ?? '')) : undefined
  if (mains) return mains
  return [...fits].sort((a, b) => (ctx.profiles.get(b.collectionId)?.members.length ?? 0) - (ctx.profiles.get(a.collectionId)?.members.length ?? 0))[0]
}
