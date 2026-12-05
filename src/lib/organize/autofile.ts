// Every recipe lives in a cookbook. Recipes that arrive with none picked (a link sent to the phone, a friend's share
// saved, a bulk file import, an editor save with every cookbook cleared) are filed into their best guess at once,
// with a small "Filed in Weeknight" toast whose Change opens the cookbook picker. The Import review and the editor
// pre-select the same guess (guessFor), so the cook only confirms. Main bundle: score.ts is small and synchronous.
import type { Collection, ID, Recipe } from '../../types'
import { useData, type RecipeDraft } from '../../store/data'
import { toast } from '../../store/toast'
import { bestGuess } from './score'
import { isFiled, openCookbookChange } from './store'

/** A recipe being written or imported, as the scorer sees it. */
function asRecipe(d: RecipeDraft | Recipe): Recipe {
  return {
    servings: 4,
    tags: [],
    favorite: false,
    timesCooked: 0,
    createdAt: 0,
    updatedAt: 0,
    ...d,
    id: 'id' in d && d.id ? d.id : '__draft',
    ingredients: (d.ingredients ?? []).map((i, n) => ({ ...i, id: (i as { id?: string }).id ?? `d${n}` })),
    steps: (d.steps ?? []).map((s, n) => ({ ...s, id: s.id ?? `s${n}` })),
    collectionIds: [],
  } as Recipe
}

/** The cookbook a recipe (or a draft) most likely belongs in, for pre-selecting it. Null when there are none. */
export function guessFor(d: RecipeDraft | Recipe): Collection | null {
  const { recipes, collections } = useData.getState()
  const fit = bestGuess(asRecipe(d), recipes, collections)
  return fit ? collections[fit.collectionId] : null
}

/**
 * Puts a recipe that is in no cookbook into its best guess (one change, synced like any other). Returns the cookbook,
 * or null when it is filed already or no cookbook could take it.
 */
export function fileIfUnfiled(id: ID): Collection | null {
  const { recipes, collections, setRecipeCollections } = useData.getState()
  const r = recipes[id]
  if (!r || isFiled(r, collections)) return null
  const fit = bestGuess(r, recipes, collections)
  if (!fit) return null
  setRecipeCollections(id, [...r.collectionIds.filter((c) => collections[c]), fit.collectionId])
  return collections[fit.collectionId]
}

/**
 * fileIfUnfiled, saying so: "Filed in Weeknight" (or `lead` + " · in Weeknight") with Change, which opens the
 * cookbook picker for it.
 */
export function autoFile(id: ID, opts: { lead?: string; ms?: number } = {}): Collection | null {
  const c = fileIfUnfiled(id)
  if (c) {
    toast(
      {
        text: opts.lead ? `${opts.lead} · in ${c.name}` : `Filed in ${c.name}`,
        icon: 'check',
        action: { label: 'Change', run: () => openCookbookChange(id) },
      },
      opts.ms ?? 6000,
    )
  }
  return c
}

/** The name of the first cookbook a recipe is in, if any. */
export function cookbookOf(id: ID): string | null {
  const { recipes, collections } = useData.getState()
  const c = recipes[id]?.collectionIds.map((x) => collections[x]).find(Boolean)
  return c?.name ?? null
}

/**
 * A recipe that just arrived (saved from Discover, a friend's share, a link sent to the phone): filed into its best
 * guess if it has no cookbook, and one toast that says where it went (`filed(name)`, with Change). When there is no
 * cookbook at all, the `plain` toast with its `action` instead.
 */
export function fileNew(
  id: ID,
  opts: { filed: (cookbook: string) => string; plain: string; action?: { label: string; run: () => void }; ms?: number },
): void {
  const name = fileIfUnfiled(id)?.name ?? cookbookOf(id)
  toast(
    name
      ? { text: opts.filed(name), icon: 'check', action: { label: 'Change', run: () => openCookbookChange(id) } }
      : { text: opts.plain, icon: 'check', action: opts.action },
    opts.ms ?? 6000,
  )
}

/** Several at once (a bulk import): files each into its best guess. Returns the cookbooks' names, most used first. */
export function fileAllUnfiled(ids: ID[]): string[] {
  const count = new Map<string, number>()
  for (const id of ids) {
    const c = fileIfUnfiled(id)
    if (c) count.set(c.name, (count.get(c.name) ?? 0) + 1)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

/** "Weeknight", "Weeknight and Brunch", "Weeknight, Brunch and 2 more". */
export function cookbookList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`
}
