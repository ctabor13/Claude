// App data: recipes, cookbooks, plan, groceries, settings. One zustand store, persisted as one document under the key
// of whoever's recipes are showing (`slot`: an account's 'data:<uid>', or 'data' for this device's own; lib/accounts).
// In a household (lib/cloud/household) the plan and list are the household's: they are also saved under `shared`
// ('hh:<hid>'), which every member's slot on this device opens, so switching between them shows the same ones.
import { create } from 'zustand'
import type {
  Collection,
  GroceryItem,
  ID,
  Ingredient,
  MealSlot,
  NutritionCalc,
  PlanEntry,
  Recipe,
  Settings,
} from '../types'
import { uid } from '../lib/id'
import { slotSaver } from '../lib/persist'
import { initAccounts } from '../lib/accounts/registry'
import { loadPins, openActiveSlot } from '../lib/accounts/slots'
import { aggregateGroceries, aisleFor, groceryKey, parseIngredient } from '../lib/parse'
import { setPhrasePlural } from '../lib/parse/util'
import { buildSeed } from '../data/load'
import { deleteImage } from '../lib/images'
import { addDays, fromKey, toKey } from '../lib/dates'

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
  /** Opens the recipes of whoever's showing (lib/accounts), or the samples on a device's first launch. */
  hydrate(): Promise<void>
  /**
   * Shows another person's recipes (lib/cloud/session, switching accounts): the current ones are saved under their own
   * key first, then `data` shows and saves under `key`. With `persist`, `data` is new and is saved now.
   */
  swapSlot(key: string, data: Data, opts?: { persist?: boolean; shared?: string | null }): Promise<void>
  /**
   * The plan and list showing become a household's (`key`: 'hh:<hid>') or stop being one (null). With `lists`, those
   * show (and are saved there); without, the ones showing now are saved under the key.
   */
  setShared(key: string | null, lists?: Lists): Promise<void>
  /** Replaces just the plan and the list (a household's first sync, an earlier copy). */
  replaceLists(lists: Lists): void
  /** Resolves once every change so far is saved. */
  flushSaves(): Promise<void>
  // recipes
  addRecipe(draft: RecipeDraft): ID
  updateRecipe(id: ID, patch: Partial<Recipe>): void
  deleteRecipe(id: ID): () => void
  /** Deletes several recipes at once (their plan entries too); the returned undo brings them all back. */
  deleteRecipes(ids: ID[]): () => void
  toggleFavorite(id: ID): void
  setRating(id: ID, rating: number | null): void
  markCooked(id: ID): void
  /**
   * Stores worked-out nutrition on recipes (lib/nutrition). A cache, not an edit: `updatedAt` stays, so an untouched
   * sample recipe still counts as untouched. Sync carries it like any change.
   */
  cacheNutrition(calcs: Record<ID, NutritionCalc>): void
  // collections
  addCollection(name: string, color: string, icon?: string): ID
  updateCollection(id: ID, patch: Partial<Collection>): void
  deleteCollection(id: ID): () => void
  setRecipeCollections(recipeId: ID, ids: ID[]): void
  /** Earlier copies (lib/safety): cookbooks come back and recipes go back into them, in one change. Returns the undo. */
  applyCookbookRestore(plan: { recipes: Record<ID, ID[]>; collections: Collection[] }): () => void
  /** Puts several recipes in a cookbook (ones already in it are left as they are). Returns how many were added. */
  addRecipesToCollection(recipeIds: ID[], collectionId: ID): number
  /** Takes several recipes out of a cookbook (they stay in the library). The undo puts them back. */
  removeRecipesFromCollection(recipeIds: ID[], collectionId: ID): () => void
  /** Moves several recipes from one cookbook to another. Returns how many moved and an undo. */
  moveRecipesToCollection(recipeIds: ID[], fromId: ID, toId: ID): { moved: number; undo: () => void }
  /**
   * Files recipes into cookbooks in one change (Organize for me): `plan` maps recipe ids to the cookbooks to add them
   * to; it never takes a recipe out of one. `create` makes new cookbooks first, which the plan names "new:<key>" (one
   * nothing is filed into isn't made). Returns how many recipes changed, the new cookbooks' ids by key, and one undo
   * that puts every changed recipe's cookbooks back and takes the new cookbooks away again.
   */
  fileRecipes(plan: Record<ID, string[]>, create?: NewCookbook[]): { filed: number; created: Record<string, ID>; undo: () => void }
  // plan
  addPlanEntry(date: string, slot: MealSlot, recipeId: ID | null, note?: string | null): ID
  updatePlanEntry(id: ID, patch: Partial<PlanEntry>): void
  removePlanEntry(id: ID): () => void
  /**
   * Plans recipes one per day from `from` at `slot`. With `skipTaken`, days that already have that meal are passed
   * over. Returns the new entries' ids, in the recipes' order.
   */
  planRecipes(recipeIds: ID[], from: string, slot: MealSlot, opts?: { skipTaken?: boolean }): ID[]
  /** Removes several planned meals; one undo brings them all back. */
  removePlanEntries(ids: ID[]): () => void
  /** Moves planned meals to another day (each keeps its meal). The undo puts them back where they were. */
  movePlanEntries(ids: ID[], date: string): () => void
  /**
   * Copies `days` days of meals starting `from` to the same weekdays starting `to` ("repeat last week"). A meal
   * already there is not doubled. Returns the new entries' ids.
   */
  copyPlanDays(from: string, to: string, days: number): ID[]
  // groceries
  addRecipeToGroceries(recipeId: ID, factor?: number, ingredientIds?: ID[]): number
  /** Every ingredient of several recipes, merged into the list in one go. Returns the items touched. */
  addRecipesToGroceries(recipeIds: ID[]): number
  addPlanToGroceries(fromKey: string, toKey: string): number
  /** The ingredients of these planned meals (at their servings). Returns the items touched. */
  addPlanEntriesToGroceries(ids: ID[]): number
  /**
   * Runs a change to the shopping list and returns an undo for just that change: lines it added go, amounts it merged
   * go back, and anything changed since (a tick, a new line) stays.
   */
  trackGroceries(change: () => void): () => void
  /** Adds typed lines; a line matching an unchecked item (same name + unit) adds to it. Returns the ids touched. */
  addGroceryText(text: string): ID[]
  toggleGrocery(id: ID): void
  updateGrocery(id: ID, patch: Partial<GroceryItem>): void
  removeGrocery(id: ID): () => void
  clearCheckedGroceries(): () => void
  clearGroceries(): () => void
  /** Ticks (or unticks) several items. The undo sets each back as it was. */
  setGroceriesChecked(ids: ID[], checked: boolean): () => void
  /** Removes several items; the undo puts them back where they were. */
  removeGroceries(ids: ID[]): () => void
  // settings & data
  setSettings(patch: Partial<Settings>): void
  replaceAll(data: Data): void
  resetToSamples(): void
  /** Changes that arrived from another device (cloud sync). Applied as they are: nothing is re-stamped. */
  applyRemote(patch: RemotePatch): void
}

/** A cookbook fileRecipes makes on the way, named in its plan as "new:<key>". */
export interface NewCookbook {
  key: string
  name: string
  color: string
  icon?: string
}

/** The meal plan and the shopping list: the part a household shares. */
export type Lists = Pick<Data, 'plan' | 'groceries'>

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

export type Store = Data & {
  ready: boolean
  /** the persist key these recipes are saved under (whose they are: lib/accounts/registry slotKey) */
  slot: string
  /** the persist key the plan and list are also saved under while they are a household's ('hh:<hid>'), else null */
  shared: string | null
} & Actions

const saver = slotSaver('data')
const saveData = (d: Data) => saver.save(d)
const sharedSaver = slotSaver('hh:')

// Set by the household module (lib/cloud/household): who is adding things to a shared plan or list, and the recipes
// of the other members that the shared plan uses (so their meals can go on the list too).
let author: () => string | null = () => null
let otherRecipe: (id: ID) => Recipe | undefined = () => undefined
export function setPlanAuthor(fn: () => string | null): void {
  author = fn
}
export function setOtherRecipes(fn: (id: ID) => Recipe | undefined): void {
  otherRecipe = fn
}
/** `by` for something new on the plan or the list: who added it, in a household. */
const byNow = (): { by?: string } => {
  const a = author()
  return a ? { by: a } : {}
}

/** An account's recipes before its first sync: nothing (its own recipes arrive from the cloud). */
export function emptyData(settings: Settings = defaultSettings): Data {
  return { version: 1, recipes: {}, collections: {}, plan: [], groceries: [], settings: { ...defaultSettings, ...settings } }
}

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
    const before = get()
    set((s) => fn(s))
    const after = get()
    saveData(snapshot(after))
    if (after.shared && (after.plan !== before.plan || after.groceries !== before.groceries)) {
      sharedSaver.save({ plan: after.plan, groceries: after.groceries })
    }
  }

  return {
    version: 1,
    ready: false,
    slot: 'data',
    shared: null,
    recipes: {},
    collections: {},
    plan: [],
    groceries: [],
    settings: defaultSettings,

    async hydrate() {
      const reg = initAccounts()
      const { key, owner, data: opened, shared } = await openActiveSlot().catch(() => ({ key: 'data', owner: null, data: undefined, shared: null }))
      await saver.moveTo(key)
      await sharedSaver.moveTo(shared ?? 'hh:')
      let data = opened
      if (!data || !data.recipes) {
        // A device's first launch gets the sample recipes; an account whose recipes aren't here starts empty and
        // fills from its cloud copy.
        data = owner ? emptyData() : buildSeed(defaultSettings)
        saveData(data)
      }
      set({ ...renameSampleSource(data), settings: { ...defaultSettings, ...data.settings }, slot: key, shared: shared ?? null, ready: true })
      // Photos the other people on this device use are kept (lib/photoPins).
      void loadPins(reg, key)
    },

    async swapSlot(key, data, opts) {
      await saver.moveTo(key)
      const shared = opts?.shared ?? null
      await sharedSaver.moveTo(shared ?? 'hh:')
      set({ ...data, settings: { ...defaultSettings, ...data.settings }, slot: key, shared, ready: true })
      if (opts?.persist) {
        saveData(snapshot(get()))
        await saver.flush()
      }
      if (shared) {
        sharedSaver.save({ plan: get().plan, groceries: get().groceries })
        await sharedSaver.flush()
      }
    },

    async setShared(key, lists) {
      await sharedSaver.moveTo(key ?? 'hh:')
      set({ shared: key })
      if (lists) commit(() => ({ plan: lists.plan, groceries: lists.groceries }))
      if (key) sharedSaver.save({ plan: get().plan, groceries: get().groceries })
      await Promise.all([saver.flush(), sharedSaver.flush()])
    },

    replaceLists(lists) {
      commit(() => ({ plan: lists.plan, groceries: lists.groceries }))
    },

    flushSaves: () => Promise.all([saver.flush(), sharedSaver.flush()]).then(() => {}),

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

    cacheNutrition(calcs) {
      const ids = Object.keys(calcs).filter((id) => get().recipes[id])
      if (!ids.length) return
      commit((s) => {
        const recipes = { ...s.recipes }
        for (const id of ids) if (recipes[id]) recipes[id] = { ...recipes[id], nutritionCalc: calcs[id] }
        return { recipes }
      })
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

    applyCookbookRestore(plan) {
      const ids = Object.keys(plan.recipes)
      const undoRecipes = collectionsUndo(ids)
      const added = plan.collections.filter((c) => !get().collections[c.id]).map((c) => c.id)
      commit((s) => {
        const collections = { ...s.collections }
        for (const c of plan.collections) if (!collections[c.id]) collections[c.id] = c
        const recipes = { ...s.recipes }
        const now = Date.now()
        for (const [id, collectionIds] of Object.entries(plan.recipes)) {
          const r = recipes[id]
          if (r) recipes[id] = { ...r, collectionIds: collectionIds.filter((c) => collections[c]), updatedAt: now }
        }
        return { collections, recipes }
      })
      return () => {
        undoRecipes()
        if (added.length)
          commit((s) => {
            const collections = { ...s.collections }
            for (const id of added) delete collections[id]
            return { collections }
          })
      }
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

    removeRecipesFromCollection(recipeIds, collectionId) {
      const undo = collectionsUndo(recipeIds)
      let removed = 0
      commit((s) => {
        const recipes = { ...s.recipes }
        const now = Date.now()
        for (const id of recipeIds) {
          const r = recipes[id]
          if (!r || !r.collectionIds.includes(collectionId)) continue
          recipes[id] = { ...r, collectionIds: r.collectionIds.filter((c) => c !== collectionId), updatedAt: now }
          removed++
        }
        return removed ? { recipes } : {}
      })
      return removed ? undo : () => {}
    },

    moveRecipesToCollection(recipeIds, fromId, toId) {
      if (!get().collections[toId] || fromId === toId) return { moved: 0, undo: () => {} }
      const undo = collectionsUndo(recipeIds)
      let moved = 0
      commit((s) => {
        const recipes = { ...s.recipes }
        const now = Date.now()
        for (const id of recipeIds) {
          const r = recipes[id]
          if (!r) continue
          const ids = r.collectionIds.filter((c) => c !== fromId)
          if (!ids.includes(toId)) ids.push(toId)
          recipes[id] = { ...r, collectionIds: ids, updatedAt: now }
          moved++
        }
        return moved ? { recipes } : {}
      })
      return { moved, undo: moved ? undo : () => {} }
    },

    fileRecipes(plan, create = []) {
      const s0 = get()
      const now = Date.now()
      const wanted = new Set(Object.values(plan).flat())
      const created: Record<string, ID> = {}
      const made: Record<ID, Collection> = {}
      let order = Math.max(-1, ...Object.values(s0.collections).map((c) => c.order)) + 1
      for (const c of create) {
        if (!wanted.has(`new:${c.key}`) || created[c.key]) continue
        const id = uid('c')
        created[c.key] = id
        made[id] = { id, name: c.name.trim().slice(0, 40) || 'New cookbook', color: c.color, icon: c.icon, order: order++, createdAt: now }
      }
      // What each recipe gains, worked out first so the undo only touches recipes that changed.
      const gains = new Map<ID, ID[]>()
      for (const [rid, targets] of Object.entries(plan)) {
        const r = s0.recipes[rid]
        if (!r) continue
        const add = [...new Set(targets.map((t) => (t.startsWith('new:') ? created[t.slice(4)] : t)))].filter(
          (t) => t && (s0.collections[t] || made[t]) && !r.collectionIds.includes(t),
        )
        if (add.length) gains.set(rid, add)
      }
      const before = new Map([...gains.keys()].map((id) => [id, s0.recipes[id].collectionIds]))
      const madeIds = Object.keys(made).filter((id) => [...gains.values()].some((g) => g.includes(id)))
      if (!gains.size) return { filed: 0, created: {}, undo: () => {} }
      commit((s) => {
        const recipes = { ...s.recipes }
        for (const [rid, add] of gains) {
          const r = recipes[rid]
          if (r) recipes[rid] = { ...r, collectionIds: [...r.collectionIds, ...add.filter((a) => !r.collectionIds.includes(a))], updatedAt: now }
        }
        const collections = { ...s.collections }
        for (const id of madeIds) collections[id] = made[id]
        return { recipes, collections }
      })
      const undo = () =>
        commit((s) => {
          const recipes = { ...s.recipes }
          const t = Date.now()
          for (const [rid, ids] of before) {
            const r = recipes[rid]
            if (r) recipes[rid] = { ...r, collectionIds: ids, updatedAt: t }
          }
          // The new cookbooks go too, unless something else has been put in one since.
          const inUse = new Set(Object.values(recipes).flatMap((r) => r.collectionIds))
          const collections = { ...s.collections }
          for (const id of madeIds) if (!inUse.has(id)) delete collections[id]
          return { recipes, collections }
        })
      for (const k of Object.keys(created)) if (!madeIds.includes(created[k])) delete created[k]
      return { filed: gains.size, created, undo }
    },

    addPlanEntry(date, slot, recipeId, note) {
      const id = uid('p')
      commit((s) => ({
        plan: [
          ...s.plan,
          { id, date, slot, recipeId, note: note ?? null, order: s.plan.filter((p) => p.date === date).length, ...byNow() },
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

    planRecipes(recipeIds, from, slot, opts) {
      const ids = recipeIds.filter((id) => get().recipes[id])
      if (!ids.length) return []
      const days = planDays(get().plan, from, ids.length, slot, !!opts?.skipTaken)
      const added: PlanEntry[] = []
      commit((s) => {
        const plan = [...s.plan]
        ids.forEach((recipeId, i) => {
          const date = days[i]
          const entry: PlanEntry = { id: uid('p'), date, slot, recipeId, note: null, order: plan.filter((p) => p.date === date).length, ...byNow() }
          plan.push(entry)
          added.push(entry)
        })
        return { plan }
      })
      return added.map((p) => p.id)
    },

    removePlanEntries(ids) {
      const gone = new Set(ids)
      const removed = get().plan.filter((p) => gone.has(p.id))
      if (!removed.length) return () => {}
      commit((s) => ({ plan: s.plan.filter((p) => !gone.has(p.id)) }))
      return () =>
        commit((s) => {
          const have = new Set(s.plan.map((p) => p.id))
          return { plan: [...s.plan, ...removed.filter((p) => !have.has(p.id))] }
        })
    },

    movePlanEntries(ids, date) {
      const moving = new Set(ids)
      const before = new Map(get().plan.filter((p) => moving.has(p.id)).map((p) => [p.id, { date: p.date, order: p.order }]))
      if (!before.size) return () => {}
      commit((s) => {
        let order = s.plan.filter((p) => p.date === date && !moving.has(p.id)).length
        return { plan: s.plan.map((p) => (moving.has(p.id) && p.date !== date ? { ...p, date, order: order++ } : p)) }
      })
      return () =>
        commit((s) => ({
          plan: s.plan.map((p) => {
            const b = before.get(p.id)
            return b && p.date === date ? { ...p, ...b } : p
          }),
        }))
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

    copyPlanDays(from, to, days) {
      const shift = Math.round((fromKey(to).getTime() - fromKey(from).getTime()) / 86_400_000)
      const last = toKey(addDays(fromKey(from), days - 1))
      const s = get()
      const src = s.plan.filter((p) => p.date >= from && p.date <= last && (p.recipeId ? s.recipes[p.recipeId] ?? otherRecipe(p.recipeId) : p.note))
      if (!src.length || !shift) return []
      const same = (a: PlanEntry, date: string, b: PlanEntry) =>
        a.date === date && a.slot === b.slot && a.recipeId === b.recipeId && (a.recipeId || a.note === b.note)
      const added: ID[] = []
      commit((st) => {
        const plan = [...st.plan]
        for (const p of src) {
          const date = toKey(addDays(fromKey(p.date), shift))
          if (plan.some((x) => same(x, date, p))) continue
          const id = uid('p')
          const { by: _by, ...rest } = p
          plan.push({ ...rest, id, date, order: plan.filter((x) => x.date === date).length, ...byNow() })
          added.push(id)
        }
        return added.length ? { plan } : {}
      })
      return added
    },

    addPlanToGroceries(fromKey, toKey) {
      return mergeIntoGroceries(planInputs((p) => p.date >= fromKey && p.date <= toKey))
    },

    addPlanEntriesToGroceries(ids) {
      const want = new Set(ids)
      return mergeIntoGroceries(planInputs((p) => want.has(p.id)))
    },

    trackGroceries(change) {
      const before = get().groceries
      change()
      const after = get().groceries
      if (after === before) return () => {}
      return () => commit((s) => ({ groceries: revertGroceryChange(before, after, s.groceries) }))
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
            ...byNow(),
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

    setGroceriesChecked(ids, checked) {
      const want = new Set(ids)
      const flipped = get().groceries.filter((g) => want.has(g.id) && g.checked !== checked).map((g) => g.id)
      if (!flipped.length) return () => {}
      const set = new Set(flipped)
      commit((s) => ({ groceries: s.groceries.map((g) => (set.has(g.id) ? { ...g, checked } : g)) }))
      return () => commit((s) => ({ groceries: s.groceries.map((g) => (set.has(g.id) && g.checked === checked ? { ...g, checked: !checked } : g)) }))
    },

    removeGroceries(ids) {
      const gone = new Set(ids)
      return removeGroceriesWhere((g) => gone.has(g.id))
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

  /** An undo that sets these recipes' cookbooks back to what they are now (other edits to them stay). */
  function collectionsUndo(ids: ID[]): () => void {
    const before = new Map<ID, ID[]>()
    for (const id of ids) {
      const r = get().recipes[id]
      if (r) before.set(id, r.collectionIds)
    }
    return () =>
      commit((s) => {
        const recipes = { ...s.recipes }
        const now = Date.now()
        for (const [id, collectionIds] of before) {
          const r = recipes[id]
          if (r) recipes[id] = { ...r, collectionIds, updatedAt: now }
        }
        return { recipes }
      })
  }

  /** Ingredient lines for the planned meals that match, each at its meal's servings. */
  function planInputs(match: (p: PlanEntry) => boolean): Parameters<typeof aggregateGroceries>[0] {
    const s = get()
    const inputs: Parameters<typeof aggregateGroceries>[0] = []
    for (const p of s.plan) {
      if (!p.recipeId || !match(p)) continue
      // another household member's recipe: from what they shared with the household
      const r = s.recipes[p.recipeId] ?? otherRecipe(p.recipeId)
      if (!r) continue
      const factor = p.servings && r.servings ? p.servings / r.servings : 1
      for (const ingredient of r.ingredients) inputs.push({ ingredient, factor, recipeId: r.id, title: r.title })
    }
    return inputs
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
          items.push({ ...d, id: uid('g'), checked: false, manual: false, order: items.length, createdAt: now, ...byNow() })
        }
        touched++
      }
      return { groceries: items }
    })
    return touched
  }
})

/**
 * The days `count` recipes land on when planned one per day from `from` at `slot`. With `skipTaken`, a day that
 * already has that meal is passed over (so "plan 3 dinners" fills the gaps in the week).
 */
export function planDays(plan: PlanEntry[], from: string, count: number, slot: MealSlot, skipTaken: boolean): string[] {
  const taken = new Set(skipTaken ? plan.filter((p) => p.slot === slot).map((p) => p.date) : [])
  const out: string[] = []
  let d = fromKey(from)
  // (a year of full days is the most it will ever look ahead)
  for (let guard = 0; out.length < count && guard < count + 366; guard++, d = addDays(d, 1)) {
    const key = toKey(d)
    if (!taken.has(key)) out.push(key)
  }
  return out
}

/**
 * The shopping list as it was before a change (`before` -> `after`), applied to how it is now (`current`): lines the
 * change added go, fields it changed go back unless they have changed again since, lines it removed come back. A tick or
 * a new line made in between is kept.
 */
export function revertGroceryChange(before: GroceryItem[], after: GroceryItem[], current: GroceryItem[]): GroceryItem[] {
  const was = new Map(before.map((g) => [g.id, g]))
  const now = new Map(after.map((g) => [g.id, g]))
  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
  const items: GroceryItem[] = []
  for (const c of current) {
    const b = was.get(c.id)
    const a = now.get(c.id)
    if (!b) {
      if (a) continue // the change added it
      items.push(c)
      continue
    }
    if (!a) {
      items.push(c)
      continue
    }
    let next = c
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)]) as Set<keyof GroceryItem>) {
      if (!same(b[k], a[k]) && same(c[k], a[k])) next = { ...next, [k]: b[k] }
    }
    items.push(next)
  }
  // lines the change removed come back at their old places
  const have = new Set(items.map((g) => g.id))
  before.forEach((g, i) => {
    if (!now.has(g.id) && !have.has(g.id)) items.splice(Math.min(i, items.length), 0, g)
  })
  return items
}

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
