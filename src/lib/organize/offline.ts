// Suggestions for many recipes at once, on the device: for each, up to two cookbooks it surely belongs in, or its
// best guess (marked as such), or, for recipes no cookbook fits, a new cookbook named after what they are ("Soups &
// stews", "Drinks", "Mains"). Every recipe leaves with at least one cookbook pre-selected. Pure; the review sheet
// loads it on first use, and it is also the fallback when Claude can't be reached.
import type { Collection, ID, Recipe } from '../../types'
import { readName } from './concepts'
import { contextOf, fitsFor, GUESS, SURE, type Fit } from './score'
import { signalsOf, type Signals } from './signals'
import { norm } from './text'

export interface Pick {
  /** a cookbook's id, or "new:<key>" for a proposed one */
  id: string
  confidence: number
}

export interface Plan {
  recipeId: ID
  /** pre-selected, best first (at most two) */
  picks: Pick[]
  /** the picks are a best guess rather than a sure match: worth a glance */
  guess: boolean
  /** other likely cookbooks, offered but not selected */
  alternatives: Pick[]
}

export interface Idea {
  key: string
  name: string
  icon: string
  color: string
  recipeIds: ID[]
  from: 'claude' | 'device'
}

export interface Suggestions {
  plans: Record<ID, Plan>
  ideas: Idea[]
}

/** Most new cookbooks one review proposes. */
export const MAX_IDEAS = 3
/** A best guess weaker than this is better off in a new cookbook, when a few recipes share one. */
const WEAK = 0.3

export type Category = 'soups' | 'salads' | 'drinks' | 'baking' | 'desserts' | 'breakfast' | 'snacks' | 'sides' | 'mains'

export const CATEGORIES: Record<Category, { name: string; icon: string; color: string; concept: string }> = {
  mains: { name: 'Mains', icon: 'UtensilsCrossed', color: '#6f8cff', concept: 'mains' },
  soups: { name: 'Soups & stews', icon: 'Soup', color: '#4fc3ee', concept: 'soup' },
  salads: { name: 'Salads', icon: 'Salad', color: '#9ccc65', concept: 'salad' },
  sides: { name: 'Sides', icon: 'Carrot', color: '#3fcfa6', concept: 'side' },
  breakfast: { name: 'Breakfast', icon: 'Egg', color: '#f0a35e', concept: 'breakfast' },
  baking: { name: 'Baking', icon: 'Croissant', color: '#f2c879', concept: 'baking' },
  desserts: { name: 'Desserts', icon: 'Cake', color: '#ff7ab8', concept: 'sweet' },
  snacks: { name: 'Snacks', icon: 'Cookie', color: '#ff8a7a', concept: 'snack' },
  drinks: { name: 'Drinks', icon: 'Coffee', color: '#c879ff', concept: 'drink' },
}

/** The kind of dish a recipe is, for naming a cookbook it could start. */
export function categoryOf(s: Signals): Category {
  if (s.course === 'drink') return 'drinks'
  if (s.soup) return 'soups'
  if (/\b(salads?|slaw|tabbouleh|fattoush)\b/.test(s.title)) return 'salads'
  if (s.sweet || s.course === 'dessert') {
    return s.flour && /\b(bread|loaf|loaves|muffins?|scones?|rolls?|buns?|cookies?|cakes?|bars|pie|tarts?|brownies?|biscuits?|cupcakes?)\b/.test(s.title) ? 'baking' : 'desserts'
  }
  if (s.course === 'breakfast') return 'breakfast'
  if (s.course === 'snack') return 'snacks'
  if (s.course === 'side') return 'sides'
  if (s.flour && s.leavening && !s.main) return 'baking'
  return 'mains'
}

const pick = (f: Fit): Pick => ({ id: f.collectionId, confidence: f.confidence })

/**
 * Suggestions for `ids`, offline. `reserved` ideas already proposed elsewhere (Claude's) count against the limit and
 * are reused by name.
 */
export function suggestOffline(
  ids: ID[],
  recipes: Record<ID, Recipe>,
  collections: Record<ID, Collection>,
  opts: { maxIdeas?: number } = {},
): Suggestions {
  const ctx = contextOf(recipes, collections)
  const existing = new Set(Object.values(collections).map((c) => norm(c.name)))
  const covered = new Set(Object.values(collections).flatMap((c) => readName(c.name).kinds.flat().map((k) => k.id)))
  /** the shelf has no cookbook for this kind of dish (no "Drinks", nothing that means breakfast...) */
  const homeless = (cat: Category) => !existing.has(norm(CATEGORIES[cat].name)) && !covered.has(CATEGORIES[cat].concept)
  const plans: Record<ID, Plan> = {}
  /** recipes no cookbook fits well, by the kind of dish they are */
  const loose = new Map<Category, { id: ID; best: Fit | null }[]>()
  const fitsById = new Map<ID, Fit[]>()

  for (const id of ids) {
    const r = recipes[id]
    if (!r) continue
    const fits = fitsFor(r, ctx)
    fitsById.set(id, fits)
    const sure = fits.filter((f) => f.confidence >= SURE).slice(0, 2)
    const alternatives = (taken: string[]) =>
      fits
        .filter((f) => f.confidence >= GUESS && !taken.includes(f.collectionId))
        .slice(0, 2)
        .map(pick)
    if (sure.length) {
      plans[id] = { recipeId: id, picks: sure.map(pick), guess: false, alternatives: alternatives(sure.map((f) => f.collectionId)) }
      continue
    }
    const best = fits[0] && fits[0].confidence >= GUESS ? fits[0] : null
    const cat = categoryOf(signalsOf(r))
    // Only a guess, and a weak one or for a kind of dish the shelf has no cookbook for: maybe a new cookbook. (A guess
    // learned from a cookbook whose name says nothing is kept: that cookbook may well be its home.)
    if (best && best.confidence >= WEAK && (!homeless(cat) || best.name === null)) {
      plans[id] = { recipeId: id, picks: [pick(best)], guess: true, alternatives: alternatives([best.collectionId]) }
      continue
    }
    loose.set(cat, [...(loose.get(cat) ?? []), { id, best }])
  }

  // New cookbooks for the kinds of dish nothing fits: those with no fit at all first, then the biggest groups.
  const groups = [...loose.entries()]
    .map(([cat, list]) => ({ cat, list, homeless: list.filter((x) => !x.best).length }))
    .filter(({ cat }) => homeless(cat))
    .sort((a, b) => b.homeless - a.homeless || b.list.length - a.list.length)
  const ideas: Idea[] = []
  const max = opts.maxIdeas ?? MAX_IDEAS
  for (const g of groups) {
    if (ideas.length >= max) break
    // Two or more with only a guess are worth a cookbook of their own; one alone keeps its guess.
    if (!g.homeless && g.list.length < 2) continue
    const info = CATEGORIES[g.cat]
    ideas.push({ key: g.cat, name: info.name, icon: info.icon, color: info.color, recipeIds: g.list.map((x) => x.id), from: 'device' })
  }

  const inIdea = new Map<ID, Idea>()
  for (const idea of ideas) for (const id of idea.recipeIds) inIdea.set(id, idea)
  for (const list of loose.values()) {
    for (const { id, best } of list) {
      const idea = inIdea.get(id)
      const fits = fitsById.get(id) ?? []
      if (idea) {
        plans[id] = { recipeId: id, picks: [{ id: `new:${idea.key}`, confidence: 0.6 }], guess: false, alternatives: fits.filter((f) => f.confidence >= GUESS).slice(0, 2).map(pick) }
      } else if (best || fits.length) {
        // Its best guess, however weak: every recipe leaves with a cookbook.
        const top = best ?? fits[0]
        plans[id] = { recipeId: id, picks: [pick(top)], guess: true, alternatives: fits.filter((f) => f !== top && f.confidence >= GUESS).slice(0, 2).map(pick) }
      } else {
        // No cookbook could take it and no room for another idea: it joins the biggest new cookbook.
        const home = ideas.reduce<Idea | null>((a, b) => (!a || b.recipeIds.length > a.recipeIds.length ? b : a), null) ?? startIdea(ideas, 'mains')
        if (!home.recipeIds.includes(id)) home.recipeIds.push(id)
        plans[id] = { recipeId: id, picks: [{ id: `new:${home.key}`, confidence: 0.3 }], guess: true, alternatives: [] }
      }
    }
  }
  return { plans, ideas }
}

function startIdea(ideas: Idea[], cat: Category): Idea {
  const info = CATEGORIES[cat]
  const idea: Idea = { key: cat, name: info.name, icon: info.icon, color: info.color, recipeIds: [], from: 'device' }
  ideas.push(idea)
  return idea
}

/** How the suggestions file the recipes: recipe id -> cookbook ids to add (existing ids and "new:<key>"). */
export function selectionOf(s: Suggestions): Record<ID, string[]> {
  const out: Record<ID, string[]> = {}
  for (const p of Object.values(s.plans)) out[p.recipeId] = p.picks.map((x) => x.id)
  return out
}
