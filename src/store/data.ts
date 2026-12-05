// App data: recipes, cookbooks, plan, groceries, settings. One zustand store, persisted as one document.
import { create } from 'zustand'
import type {
  Collection,
  GroceryItem,
  ID,
  Ingredient,
  MealSlot,
  PlanEntry,
  Recipe,
  Settings,
} from '../types'
import { uid } from '../lib/id'
import { debouncedSaver, load } from '../lib/persist'
import { aggregateGroceries, aisleFor, groceryKey, parseIngredient } from '../lib/parse'
import { setPhrasePlural } from '../lib/parse/util'
import { buildSeed } from '../data/load'
import { deleteImage } from '../lib/images'

export interface Data {
  version: 1
  recipes: Record<ID, Recipe>
  collections: Record<ID, Collection>
  plan: PlanEntry[]
  groceries: GroceryItem[]
  settings: Settings
}

export const defaultSettings: Settings = {
  theme: 'dark',
  units: 'original',
  haptics: true,
  keepAwake: true,
  weekStart: 1,
}

export type RecipeDraft = Partial<Omit<Recipe, 'id' | 'createdAt' | 'updatedAt'>> & { title: string }

interface Actions {
  hydrate(): Promise<void>
  // recipes
  addRecipe(draft: RecipeDraft): ID
  updateRecipe(id: ID, patch: Partial<Recipe>): void
  deleteRecipe(id: ID): () => void
  /** Deletes several recipes at once (their plan entries too); the returned undo brings them all back. */
  deleteRecipes(ids: ID[]): () => void
  toggleFavorite(id: ID): void
  setRating(id: ID, rating: number | null): void
  markCooked(id: ID): void
  // collections
  addCollection(name: string, color: string, icon?: string): ID
  updateCollection(id: ID, patch: Partial<Collection>): void
  deleteCollection(id: ID): () => void
  setRecipeCollections(recipeId: ID, ids: ID[]): void
  /** Puts several recipes in a cookbook (ones already in it are left as they are). Returns how many were added. */
  addRecipesToCollection(recipeIds: ID[], collectionId: ID): number
  // plan
  addPlanEntry(date: string, slot: MealSlot, recipeId: ID | null, note?: string | null): ID
  updatePlanEntry(id: ID, patch: Partial<PlanEntry>): void
  removePlanEntry(id: ID): () => void
  // groceries
  addRecipeToGroceries(recipeId: ID, factor?: number, ingredientIds?: ID[]): number
  /** Every ingredient of several recipes, merged into the list in one go. Returns the items touched. */
  addRecipesToGroceries(recipeIds: ID[]): number
  addPlanToGroceries(fromKey: string, toKey: string): number
  /** Adds typed lines; a line matching an unchecked item (same name + unit) adds to it. Returns the ids touched. */
  addGroceryText(text: string): ID[]
  toggleGrocery(id: ID): void
  updateGrocery(id: ID, patch: Partial<GroceryItem>): void
  removeGrocery(id: ID): () => void
  clearCheckedGroceries(): () => void
  clearGroceries(): () => void
  // settings & data
  setSettings(patch: Partial<Settings>): void
  replaceAll(data: Data): void
  resetToSamples(): void
  /** Changes that arrived from another device (cloud sync). Applied as they are: nothing is re-stamped. */
  applyRemote(patch: RemotePatch): void
}

/** Puts and deletes by id, per kind; settings replace the synced ones (the device's own aiKey is kept). */
export interface RemotePatch {
  recipes?: { put?: Recipe[]; del?: ID[] }
  collections?: { put?: Collection[]; del?: ID[] }
  plan?: { put?: PlanEntry[]; del?: ID[] }
  groceries?: { put?: GroceryItem[]; del?: ID[] }
  settings?: Omit<Settings, 'aiKey'>
}

/** Pure: the data after a remote patch. Kinds the patch doesn't mention keep their identity. */
export function applyRemotePatch(d: Data, p: RemotePatch): Data {
  const keyed = <T extends { id: ID }>(cur: Record<ID, T>, ch?: { put?: T[]; del?: ID[] }) => {
    if (!ch?.put?.length && !ch?.del?.length) return cur
    const next = { ...cur }
    for (const id of ch.del ?? []) delete next[id]
    for (const x of ch.put ?? []) next[x.id] = x
    return next
  }
  // Lists keep their order: an update stays in place; a new grocery line goes where it would have been added locally
  // (typed lines on top, recipe lines at the bottom).
  const listed = <T extends { id: ID }>(cur: T[], ch: { put?: T[]; del?: ID[] } | undefined, front: (x: T) => boolean) => {
    if (!ch?.put?.length && !ch?.del?.length) return cur
    const del = new Set(ch.del ?? [])
    const put = new Map((ch.put ?? []).map((x) => [x.id, x]))
    const next = cur.filter((x) => !del.has(x.id)).map((x) => put.get(x.id) ?? x)
    const have = new Set(next.map((x) => x.id))
    const head: T[] = []
    for (const x of put.values()) {
      if (have.has(x.id)) continue
      if (front(x)) head.unshift(x)
      else next.push(x)
    }
    return head.length ? [...head, ...next] : next
  }
  const aiKey = d.settings.aiKey
  return {
    version: 1,
    recipes: keyed(d.recipes, p.recipes),
    collections: keyed(d.collections, p.collections),
    plan: listed(d.plan, p.plan, () => false),
    groceries: listed(d.groceries, p.groceries, (g) => g.manual),
    settings: p.settings ? { ...defaultSettings, ...p.settings, ...(aiKey ? { aiKey } : {}) } : d.settings,
  }
}

export type Store = Data & { ready: boolean } & Actions

const saveData = debouncedSaver('data')

function snapshot(s: Store): Data {
  return {
    version: 1,
    recipes: s.recipes,
    collections: s.collections,
    plan: s.plan,
    groceries: s.groceries,
    settings: s.settings,
  }
}

function newIngredient(i: Omit<Ingredient, 'id'> | Ingredient): Ingredient {
  return { ...i, id: 'id' in i && i.id ? i.id : uid('i') }
}

export const useData = create<Store>()((set, get) => {
  // wrap set so every change persists
  const commit = (fn: (s: Store) => Partial<Store>) => {
    set((s) => fn(s))
    saveData(snapshot(get()))
  }

  return {
    version: 1,
    ready: false,
    recipes: {},
    collections: {},
    plan: [],
    groceries: [],
    settings: defaultSettings,

    async hydrate() {
      let data: Data | undefined
      try {
        data = await load<Data>('data')
      } catch {
        data = undefined
      }
      if (!data || !data.recipes) {
        data = buildSeed(defaultSettings)
        saveData(data)
      }
      set({ ...renameSampleSource(data), settings: { ...defaultSettings, ...data.settings }, ready: true })
    },

    addRecipe(draft) {
      const id = uid('r')
      const now = Date.now()
      const recipe: Recipe = {
        servings: 4,
        ingredients: [],
        steps: [],
        tags: [],
        collectionIds: [],
        favorite: false,
        timesCooked: 0,
        ...draft,
        id,
        createdAt: now,
        updatedAt: now,
      }
      recipe.ingredients = recipe.ingredients.map(newIngredient)
      recipe.steps = recipe.steps.map((st) => ({ ...st, id: st.id || uid('s') }))
      commit((s) => ({ recipes: { ...s.recipes, [id]: recipe } }))
      return id
    },

    updateRecipe(id, patch) {
      commit((s) => {
        const r = s.recipes[id]
        if (!r) return {}
        const recipes = { ...s.recipes, [id]: { ...r, ...patch, updatedAt: Date.now() } }
        const title = patch.title?.trim()
        if (!title || title === r.title || !s.groceries.some((g) => g.sources.some((x) => x.recipeId === id))) {
          return { recipes }
        }
        // Keep "for <recipe>" on the shopping list in step with a renamed recipe.
        const groceries = s.groceries.map((g) =>
          g.sources.some((x) => x.recipeId === id)
            ? { ...g, sources: g.sources.map((x) => (x.recipeId === id ? { ...x, title } : x)) }
            : g,
        )
        return { recipes, groceries }
      })
    },

    deleteRecipe(id) {
      return get().deleteRecipes([id])
    },

    deleteRecipes(ids) {
      const s = get()
      const gone = ids.map((id) => s.recipes[id]).filter((r): r is Recipe => !!r)
      if (!gone.length) return () => {}
      const goneIds = new Set(gone.map((r) => r.id))
      const removedPlan = s.plan.filter((p) => p.recipeId && goneIds.has(p.recipeId))
      commit((st) => {
        const recipes = { ...st.recipes }
        for (const id of goneIds) delete recipes[id]
        return { recipes, plan: st.plan.filter((p) => !(p.recipeId && goneIds.has(p.recipeId))) }
      })
      let undone = false
      // Delete stored photos only if the user doesn't undo and no other recipe (e.g. a duplicate) still uses them.
      const t = setTimeout(() => {
        if (undone) return
        const inUse = new Set(Object.values(get().recipes).map((o) => o.image))
        for (const image of new Set(gone.map((r) => r.image))) if (image && !inUse.has(image)) void deleteImage(image)
      }, 8000)
      return () => {
        undone = true
        clearTimeout(t)
        commit((st) => {
          const recipes = { ...st.recipes }
          for (const r of gone) recipes[r.id] = r
          const have = new Set(st.plan.map((p) => p.id))
          return { recipes, plan: [...st.plan, ...removedPlan.filter((p) => !have.has(p.id))] }
        })
      }
    },

    toggleFavorite(id) {
      const r = get().recipes[id]
      if (r) get().updateRecipe(id, { favorite: !r.favorite })
    },

    setRating(id, rating) {
      get().updateRecipe(id, { rating })
    },

    markCooked(id) {
      const r = get().recipes[id]
      if (r) get().updateRecipe(id, { timesCooked: (r.timesCooked || 0) + 1, lastCookedAt: Date.now() })
    },

    addCollection(name, color, icon) {
      const id = uid('c')
      const order = Math.max(-1, ...Object.values(get().collections).map((c) => c.order)) + 1
      commit((s) => ({
        collections: { ...s.collections, [id]: { id, name, color, icon, order, createdAt: Date.now() } },
      }))
      return id
    },

    updateCollection(id, patch) {
      commit((s) => ({ collections: { ...s.collections, [id]: { ...s.collections[id], ...patch } } }))
    },

    deleteCollection(id) {
      const collection = get().collections[id]
      if (!collection) return () => {}
      const members = Object.values(get().recipes)
        .filter((r) => r.collectionIds.includes(id))
        .map((r) => r.id)
      commit((s) => {
        const collections = { ...s.collections }
        delete collections[id]
        const recipes: Record<ID, Recipe> = {}
        for (const r of Object.values(s.recipes)) {
          recipes[r.id] = r.collectionIds.includes(id)
            ? { ...r, collectionIds: r.collectionIds.filter((c) => c !== id) }
            : r
        }
        return { collections, recipes }
      })
      return () =>
        commit((s) => {
          const recipes = { ...s.recipes }
          for (const rid of members) {
            const r = recipes[rid]
            if (r && !r.collectionIds.includes(id)) recipes[rid] = { ...r, collectionIds: [...r.collectionIds, id] }
          }
          return { collections: { ...s.collections, [id]: collection }, recipes }
        })
    },

    setRecipeCollections(recipeId, ids) {
      get().updateRecipe(recipeId, { collectionIds: ids })
    },

    addRecipesToCollection(recipeIds, collectionId) {
      if (!get().collections[collectionId]) return 0
      let added = 0
      commit((s) => {
        const recipes = { ...s.recipes }
        const now = Date.now()
        for (const id of recipeIds) {
          const r = recipes[id]
          if (!r || r.collectionIds.includes(collectionId)) continue
          recipes[id] = { ...r, collectionIds: [...r.collectionIds, collectionId], updatedAt: now }
          added++
        }
        return added ? { recipes } : {}
      })
      return added
    },

    addPlanEntry(date, slot, recipeId, note) {
      const id = uid('p')
      commit((s) => ({
        plan: [
          ...s.plan,
          { id, date, slot, recipeId, note: note ?? null, order: s.plan.filter((p) => p.date === date).length },
        ],
      }))
      return id
    },

    updatePlanEntry(id, patch) {
      commit((s) => ({ plan: s.plan.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
    },

    removePlanEntry(id) {
      const entry = get().plan.find((p) => p.id === id)
      commit((s) => ({ plan: s.plan.filter((p) => p.id !== id) }))
      return () => entry && commit((s) => ({ plan: [...s.plan, entry] }))
    },

    addRecipeToGroceries(recipeId, factor = 1, ingredientIds) {
      const r = get().recipes[recipeId]
      if (!r) return 0
      const ings = ingredientIds ? r.ingredients.filter((i) => ingredientIds.includes(i.id)) : r.ingredients
      return mergeIntoGroceries(
        ings.map((ingredient) => ({ ingredient, factor, recipeId: r.id, title: r.title })),
      )
    },

    addRecipesToGroceries(recipeIds) {
      const s = get()
      const inputs: Parameters<typeof aggregateGroceries>[0] = []
      for (const id of recipeIds) {
        const r = s.recipes[id]
        if (!r) continue
        for (const ingredient of r.ingredients) inputs.push({ ingredient, factor: 1, recipeId: r.id, title: r.title })
      }
      return mergeIntoGroceries(inputs)
    },

    addPlanToGroceries(fromKey, toKey) {
      const s = get()
      const inputs: Parameters<typeof aggregateGroceries>[0] = []
      for (const p of s.plan) {
        if (p.date < fromKey || p.date > toKey || !p.recipeId) continue
        const r = s.recipes[p.recipeId]
        if (!r) continue
        const factor = p.servings && r.servings ? p.servings / r.servings : 1
        for (const ingredient of r.ingredients) inputs.push({ ingredient, factor, recipeId: r.id, title: r.title })
      }
      return mergeIntoGroceries(inputs)
    },

    addGroceryText(text) {
      const lines = text.split(/\n|,(?![^(]*\))/).map((l) => l.trim()).filter(Boolean)
      const now = Date.now()
      const touched: ID[] = []
      commit((s) => {
        const items = [...s.groceries]
        for (const line of lines) {
          const p = parseIngredient(line)
          const name = p.name || line
          const key = groceryKey(name)
          const hit = items.findIndex(
            (g) => !g.checked && groceryKey(g.name) === key && (g.unit ?? null) === (p.unit ?? null),
          )
          if (hit !== -1) {
            const g = items[hit]
            const quantity =
              g.quantity != null && p.quantity != null ? g.quantity + p.quantity : (g.quantity ?? p.quantity)
            items[hit] = { ...g, quantity, name: countName(g.name, g.unit, quantity) }
            touched.push(g.id)
            continue
          }
          const id = uid('g')
          touched.push(id)
          items.unshift({
            id,
            name,
            quantity: p.quantity,
            unit: p.unit,
            aisle: aisleFor(name),
            checked: false,
            sources: [],
            manual: true,
            order: 0,
            createdAt: now,
          })
        }
        return { groceries: items }
      })
      return touched
    },

    toggleGrocery(id) {
      commit((s) => ({ groceries: s.groceries.map((g) => (g.id === id ? { ...g, checked: !g.checked } : g)) }))
    },

    updateGrocery(id, patch) {
      commit((s) => ({ groceries: s.groceries.map((g) => (g.id === id ? { ...g, ...patch } : g)) }))
    },

    removeGrocery(id) {
      return removeGroceriesWhere((g) => g.id === id)
    },

    clearCheckedGroceries() {
      return removeGroceriesWhere((g) => g.checked)
    },

    clearGroceries() {
      return removeGroceriesWhere(() => true)
    },

    setSettings(patch) {
      commit((s) => ({ settings: { ...s.settings, ...patch } }))
    },

    replaceAll(data) {
      commit(() => ({ ...data, settings: { ...defaultSettings, ...data.settings } }))
    },

    resetToSamples() {
      const seed = buildSeed(get().settings)
      commit(() => seed)
    },

    applyRemote(patch) {
      commit((s) => applyRemotePatch(snapshot(s), patch))
    },
  }

  /** Removes matching grocery items. The undo puts back only those items, at their old positions,
   *  so anything ticked or added in the meantime survives. */
  function removeGroceriesWhere(match: (g: GroceryItem) => boolean): () => void {
    const before = get().groceries
    const removed = before.map((g, index) => ({ g, index })).filter(({ g }) => match(g))
    if (!removed.length) return () => {}
    const ids = new Set(removed.map(({ g }) => g.id))
    commit((s) => ({ groceries: s.groceries.filter((g) => !ids.has(g.id)) }))
    return () =>
      commit((s) => {
        const items = s.groceries.filter((g) => !ids.has(g.id))
        for (const { g, index } of removed) items.splice(Math.min(index, items.length), 0, g)
        return { groceries: items }
      })
  }

  /** Aggregates new ingredient lines and merges them into the unchecked grocery list. Returns lines touched. */
  function mergeIntoGroceries(inputs: Parameters<typeof aggregateGroceries>[0]): number {
    if (!inputs.length) return 0
    const drafts = aggregateGroceries(inputs)
    const now = Date.now()
    let touched = 0
    commit((s) => {
      const items = s.groceries.map((g) => ({ ...g }))
      for (const d of drafts) {
        const key = groceryKey(d.name)
        const hit = items.find(
          (g) => !g.checked && groceryKey(g.name) === key && (g.unit ?? null) === (d.unit ?? null),
        )
        if (hit) {
          if (hit.quantity != null && d.quantity != null) hit.quantity += d.quantity
          else hit.quantity = hit.quantity ?? d.quantity
          hit.name = countName(hit.name, hit.unit, hit.quantity)
          for (const src of d.sources) {
            if (!hit.sources.some((x) => x.recipeId === src.recipeId)) hit.sources = [...hit.sources, src]
          }
        } else {
          items.push({ ...d, id: uid('g'), checked: false, manual: false, order: items.length, createdAt: now })
        }
        touched++
      }
      return { groceries: items }
    })
    return touched
  }
})

/** A counted item with no unit reads with the right number after a merge: "1 lemon" + "1 lemon" -> "2 lemons". */
function countName(name: string, unit: string | null | undefined, quantity: number | null | undefined): string {
  return unit == null && quantity != null ? setPhrasePlural(name, quantity > 1) : name
}

export const recipeList = (s: Data) => Object.values(s.recipes)

/** The app was called Mise: its sample recipes said "Mise Kitchen". Relabel them once. */
function renameSampleSource(data: Data): Data {
  if (!Object.values(data.recipes).some((r) => r.sourceName === 'Mise Kitchen')) return data
  const recipes: Record<ID, Recipe> = {}
  for (const r of Object.values(data.recipes)) recipes[r.id] = r.sourceName === 'Mise Kitchen' ? { ...r, sourceName: 'Igloo Kitchen' } : r
  const next = { ...data, recipes }
  saveData(next)
  return next
}
