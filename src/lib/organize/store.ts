// What the organizer has open, kept in the main bundle (tiny): the review sheet ("Organize your recipes") and the
// one-recipe cookbook picker that a "Filed in Weeknight" toast's Change opens. The sheet itself loads on first use.
import { create } from 'zustand'
import { useMemo } from 'react'
import type { Collection, ID, Recipe } from '../../types'
import { useData } from '../../store/data'

/** Where the review was opened from: it decides where the recipes fly when they're filed. */
export type OrganizeFrom = 'cookbooks' | 'library' | 'selection'

interface OrganizeState {
  open: boolean
  /** the review sheet has been asked for (its chunk loads from then on) */
  used: boolean
  /** the recipes to sort; null means every recipe that is in no cookbook */
  ids: ID[] | null
  from: OrganizeFrom
  /** the recipe whose cookbooks a toast's Change is choosing, if any */
  change: ID | null
  /** when filed recipes land on the shelf (a time from Date.now()): the cookbooks' counts tick up then */
  landAt: number
}

export const useOrganize = create<OrganizeState>()(() => ({ open: false, used: false, ids: null, from: 'cookbooks', change: null, landAt: 0 }))

/** Opens "Organize your recipes" for `ids`, or for every recipe in no cookbook. */
export function openOrganize(opts: { ids?: ID[]; from?: OrganizeFrom } = {}) {
  void preloadOrganize()
  useOrganize.setState({ open: true, used: true, ids: opts.ids?.length ? [...opts.ids] : null, from: opts.from ?? 'cookbooks' })
}

export function closeOrganize() {
  useOrganize.setState({ open: false })
}

/** Starts loading the review sheet (on a press, before the tap lands). */
export function preloadOrganize() {
  return import('../../components/OrganizeSheet').catch(() => null)
}

/** The cookbook picker for one recipe (a filed toast's Change). */
export function openCookbookChange(id: ID) {
  useOrganize.setState({ change: id })
}

/** A recipe is filed when it is in at least one cookbook that still exists. */
export function isFiled(r: Recipe, collections: Record<ID, Collection>): boolean {
  return r.collectionIds.some((c) => collections[c])
}

/** Recipes in no cookbook (one pointing only at cookbooks that are gone counts as in none), newest first. */
export function unfiledIds(recipes: Record<ID, Recipe>, collections: Record<ID, Collection>): ID[] {
  return Object.values(recipes)
    .filter((r) => !isFiled(r, collections))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => r.id)
}

/** How many recipes are in no cookbook, live. */
export function useUnfiledCount(): number {
  const recipes = useData((s) => s.recipes)
  const collections = useData((s) => s.collections)
  return useMemo(() => {
    let n = 0
    for (const r of Object.values(recipes)) if (!isFiled(r, collections)) n++
    return n
  }, [recipes, collections])
}
