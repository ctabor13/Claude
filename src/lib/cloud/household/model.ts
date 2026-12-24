// A household: up to six people who share one meal plan and one shopping list, while their recipes, cookbooks,
// favourites and notes stay their own. The data model and its pure rules; no Firebase, so the UI (main bundle), the
// Firestore code (./api, lazy) and plain unit tests share it.
//
//   households/{hid}                 { name, owner, members[] (1 to 6, in the order they joined), createdAt, updatedAt }
//   households/{hid}/plan/{id}       { data: PlanEntry, updatedAt, deleted, syncedAt }    the sync engine's envelopes
//   households/{hid}/groceries/{id}  { data: GroceryItem, updatedAt, deleted, syncedAt }  (last writer wins, tombstones)
//   households/{hid}/recipes/{rid}   { from, title, image, imageColor, thumb, updatedAt, recipe }
//                                    a recipe someone planned, as the household sees it (read-only for the others)
//   households/{hid}/activity/{id}   { by, at, items, meals[], mealCount }   a batch of what someone added, for the
//                                    others' notifications (functions/ sends it, then deletes it)
//   householdInvites/{hid_toUid}     { hid, name, from, to, createdAt }      one invitation; accepting it is the only way in
//   users/{uid}/meta/household       { data: { copied }, updatedAt, deleted, syncedAt }   which household's plan and
//                                    list this account already kept a copy of when it left (so its other devices don't)
//
// Security rules: firestore.rules, "Households". Limits here mirror them.
import type { GroceryItem, ID, MealSlot, PlanEntry, Recipe } from '../../../types'
import type { Lists } from '../../../store/data'
import { aggregateGroceries, groceryKey } from '../../parse'
import { fmtMonthDay, fmtWeekdayLong, fromKey, toKey } from '../../dates'
import type { SharedRecipe } from '../social/model'

/** Mirrored by firestore.rules: change both together. */
export const HOUSEHOLD = {
  /** people in one household */
  members: 6,
  /** characters in its name */
  name: 40,
  /** a planned meal's note ("Leftovers") */
  note: 200,
  /** a list line's name */
  item: 200,
  /** recipes one list line says it is for */
  sources: 30,
  title: 200,
  unit: 24,
  aisle: 24,
  /** a recipe's thumbnail (data URL) */
  thumb: 60_000,
  /** meals named in one notification */
  meals: 3,
  mealTitle: 80,
  day: 24,
} as const

export interface Household {
  id: string
  name: string
  owner: string
  /** uids, in the order they joined */
  members: string[]
  createdAt: number | null
}

export interface Invite {
  id: string
  hid: string
  /** the household's name when the invitation went out */
  name: string
  from: string
  to: string
  createdAt: number | null
}

/** A recipe a member planned, as the other members see it. */
export interface HouseholdRecipe {
  /** the recipe's id in its owner's box (what plan entries point at) */
  id: ID
  from: string
  title: string
  image: string | null
  imageColor: string | null
  thumb: string | null
  updatedAt: number
  recipe: SharedRecipe
}

export const inviteIdFor = (hid: string, to: string): string => `${hid}_${to}`

const clip = (s: string | null | undefined, max: number): string | null => {
  if (s == null) return null
  const t = String(s)
  return t.length > max ? t.slice(0, max) : t
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

const SLOTS: readonly MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']

// ---------------------------------------------------------------------------
// What goes into the household's documents: only the fields the rules know, within their limits
// ---------------------------------------------------------------------------

/** A planned meal fit for the household's rules. The same object when it already is. */
export function sharedPlanEntry(p: PlanEntry): PlanEntry {
  const ok =
    Object.keys(p).every((k) => PLAN_KEYS.has(k)) &&
    SLOTS.includes(p.slot) &&
    /^\d{4}-\d{2}-\d{2}$/.test(p.date) &&
    (p.recipeId == null || (typeof p.recipeId === 'string' && p.recipeId.length <= 128)) &&
    (p.note == null || (typeof p.note === 'string' && p.note.length <= HOUSEHOLD.note)) &&
    (p.servings == null || num(p.servings) != null) &&
    num(p.order) != null &&
    (p.by == null || (typeof p.by === 'string' && p.by.length <= 128))
  if (ok) return p
  const out: PlanEntry = {
    id: p.id,
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : toKey(new Date()),
    slot: SLOTS.includes(p.slot) ? p.slot : 'dinner',
    recipeId: typeof p.recipeId === 'string' && p.recipeId.length <= 128 ? p.recipeId : null,
    note: clip(p.note, HOUSEHOLD.note),
    servings: num(p.servings),
    order: num(p.order) ?? 0,
  }
  if (typeof p.by === 'string' && p.by.length <= 128) out.by = p.by
  return out
}
const PLAN_KEYS = new Set(['id', 'date', 'slot', 'recipeId', 'note', 'servings', 'order', 'by'])

/** A list line fit for the household's rules. The same object when it already is. */
export function sharedGrocery(g: GroceryItem): GroceryItem {
  const ok =
    Object.keys(g).every((k) => GROCERY_KEYS.has(k)) &&
    typeof g.name === 'string' && g.name.length <= HOUSEHOLD.item &&
    (g.quantity == null || num(g.quantity) != null) &&
    (g.unit == null || (typeof g.unit === 'string' && g.unit.length <= HOUSEHOLD.unit)) &&
    typeof g.aisle === 'string' && g.aisle.length <= HOUSEHOLD.aisle &&
    typeof g.checked === 'boolean' &&
    Array.isArray(g.sources) && g.sources.length <= HOUSEHOLD.sources &&
    g.sources.every((s) => s && typeof s.recipeId === 'string' && s.recipeId.length <= 128 && typeof s.title === 'string' && s.title.length <= HOUSEHOLD.title && Object.keys(s).length === 2) &&
    typeof g.manual === 'boolean' &&
    num(g.order) != null &&
    num(g.createdAt) != null &&
    (g.by == null || (typeof g.by === 'string' && g.by.length <= 128))
  if (ok) return g
  const out: GroceryItem = {
    id: g.id,
    name: clip(typeof g.name === 'string' ? g.name : String(g.name ?? ''), HOUSEHOLD.item) || 'Item',
    quantity: num(g.quantity),
    unit: typeof g.unit === 'string' ? clip(g.unit, HOUSEHOLD.unit) : null,
    aisle: (typeof g.aisle === 'string' && g.aisle.length <= HOUSEHOLD.aisle ? g.aisle : 'other') as GroceryItem['aisle'],
    checked: g.checked === true,
    sources: (Array.isArray(g.sources) ? g.sources : [])
      .filter((s) => s && typeof s.recipeId === 'string' && s.recipeId.length <= 128)
      .slice(0, HOUSEHOLD.sources)
      .map((s) => ({ recipeId: s.recipeId, title: clip(String(s.title ?? ''), HOUSEHOLD.title) ?? '' })),
    manual: g.manual === true,
    order: num(g.order) ?? 0,
    createdAt: num(g.createdAt) ?? 0,
  }
  if (typeof g.by === 'string' && g.by.length <= 128) out.by = g.by
  return out
}
const GROCERY_KEYS = new Set(['id', 'name', 'quantity', 'unit', 'aisle', 'checked', 'sources', 'manual', 'order', 'createdAt', 'by'])

const listCache = new WeakMap<object, unknown[]>()
function mapCached<T extends object>(list: T[], fn: (x: T) => T): T[] {
  const hit = listCache.get(list) as T[] | undefined
  if (hit) return hit
  let changed = false
  const out = list.map((x) => {
    const y = fn(x)
    if (y !== x) changed = true
    return y
  })
  const res = changed ? out : list
  listCache.set(list, res)
  return res
}

/** The plan and list as the household engine sends them (cached by the lists' identity, so unchanged lists are free). */
export function sharedLists<T extends Lists>(d: T): T {
  const plan = mapCached(d.plan, sharedPlanEntry)
  const groceries = mapCached(d.groceries, sharedGrocery)
  return plan === d.plan && groceries === d.groceries ? d : { ...d, plan, groceries }
}

// ---------------------------------------------------------------------------
// Joining: "Combine our plans and lists"
// ---------------------------------------------------------------------------

/** The two meals are the same one (planned by both before they joined). */
const sameMeal = (a: PlanEntry, b: PlanEntry) =>
  a.date === b.date && a.slot === b.slot && (a.recipeId ?? null) === (b.recipeId ?? null) && (a.recipeId != null || (a.note ?? '') === (b.note ?? ''))

/**
 * One plan and one list out of the household's and mine: every meal of both (the same meal on the same day once),
 * and list lines merged the way the list always merges them (aggregateGroceries: the same thing in compatible units
 * becomes one line with the amounts added up). The household's lines keep their ids; mine get `by: me`.
 */
export function combineLists(household: Lists, mine: Lists, me: string): Lists {
  const plan = [...household.plan]
  for (const p of mine.plan) {
    if (plan.some((x) => x.id === p.id || sameMeal(x, p))) continue
    plan.push({ ...p, by: p.by ?? me, order: plan.filter((x) => x.date === p.date).length })
  }
  const groceries = household.groceries.map((g) => ({ ...g }))
  for (const m of mine.groceries) {
    if (groceries.some((g) => g.id === m.id)) continue
    const key = groceryKey(m.name)
    const hit = key ? groceries.find((g) => g.checked === m.checked && groceryKey(g.name) === key) : undefined
    const merged = hit && mergeLine(hit, m)
    if (hit && merged) {
      Object.assign(hit, merged)
      continue
    }
    groceries.push({ ...m, by: m.by ?? me })
  }
  return { plan, groceries: sortGroceries(groceries) }
}

/** Two lines of the same thing as one (the aggregate logic decides), or null when their units don't add up. */
function mergeLine(a: GroceryItem, b: GroceryItem): Pick<GroceryItem, 'name' | 'quantity' | 'unit' | 'sources'> | null {
  const asInput = (g: GroceryItem) => ({
    ingredient: { id: g.id, raw: g.name, name: g.name, quantity: g.quantity, unit: g.unit },
    factor: 1,
    recipeId: g.id,
    title: '',
  })
  const out = aggregateGroceries([asInput(a), asInput(b)])
  if (out.length !== 1) return null
  const sources = [...a.sources]
  for (const s of b.sources) if (!sources.some((x) => x.recipeId === s.recipeId)) sources.push(s)
  return { name: out[0].name || a.name, quantity: out[0].quantity, unit: out[0].unit, sources: sources.slice(0, HOUSEHOLD.sources) }
}

/** What joining would bring in from me: counts for the question. */
export function listCounts(l: Lists): { meals: number; items: number } {
  return { meals: l.plan.length, items: l.groceries.filter((g) => !g.checked).length }
}

// ---------------------------------------------------------------------------
// The other members' recipes, as the shared plan uses them
// ---------------------------------------------------------------------------

/** A household recipe as a Recipe (read-only: the plan shows it and its ingredients can go on the list). */
export function recipeFromShared(h: HouseholdRecipe): Recipe {
  const r = h.recipe
  return {
    ...r,
    id: h.id,
    title: r.title || h.title,
    image: h.thumb ?? h.image ?? r.image ?? null,
    imageColor: h.imageColor ?? r.imageColor,
    servings: r.servings || 4,
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    steps: Array.isArray(r.steps) ? r.steps : [],
    tags: Array.isArray(r.tags) ? r.tags : [],
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
    createdAt: h.updatedAt,
    updatedAt: h.updatedAt,
  }
}

/** The recipes the shared plan uses that are mine (what I publish for the others), by id. */
export function plannedRecipesOf(plan: PlanEntry[], mine: Record<ID, Recipe>): Map<ID, Recipe> {
  const out = new Map<ID, Recipe>()
  for (const p of plan) {
    const r = p.recipeId ? mine[p.recipeId] : undefined
    if (r) out.set(r.id, r)
  }
  return out
}

/** The key a published recipe was written with: a new one when the recipe changes. "~" marks one sent without its photo. */
export const publishKey = (r: Pick<Recipe, 'updatedAt' | 'image'>, withThumb: boolean): string =>
  `${r.updatedAt}${withThumb || !r.image ? '' : '~'}`

/** What to write and remove so what I published matches the recipes the plan uses. */
export function planPublish(wanted: Map<ID, Recipe>, published: Record<ID, string>, retry: ReadonlySet<ID> = new Set()): { put: ID[]; remove: ID[] } {
  const put: ID[] = []
  const remove: ID[] = []
  for (const [id, r] of wanted) {
    const had = published[id]
    if (had === publishKey(r, true)) continue
    if (had === publishKey(r, false) && !retry.has(id)) continue
    put.push(id)
  }
  for (const id of Object.keys(published)) if (!wanted.has(id)) remove.push(id)
  return { put, remove }
}

// ---------------------------------------------------------------------------
// Notifications: what someone added, in batches
// ---------------------------------------------------------------------------

export interface Activity {
  /** new lines on the list */
  items: number
  /** meals planned, the first few named */
  meals: { title: string; day: string }[]
  mealCount: number
}

export const noActivity = (): Activity => ({ items: 0, meals: [], mealCount: 0 })

/** "Tuesday" for a day in the coming week, else "Dec 30". */
export function dayWord(date: string, today: string): string {
  const d = fromKey(date)
  const days = Math.round((d.getTime() - fromKey(today).getTime()) / 86_400_000)
  return days >= 0 && days < 7 ? fmtWeekdayLong(d) : fmtMonthDay(d)
}

/**
 * Adds to `a` what I added between two versions of the lists: new lines I put on the list, new meals I planned.
 * Others' additions (arriving from the household) and changes to what was there already don't count.
 */
export function noteActivity(a: Activity, before: Lists, after: Lists, me: string, titleOf: (p: PlanEntry) => string | null, today: string): Activity {
  if (before.groceries !== after.groceries) {
    const had = new Set(before.groceries.map((g) => g.id))
    for (const g of after.groceries) if (!had.has(g.id) && g.by === me) a.items++
  }
  if (before.plan !== after.plan) {
    const had = new Set(before.plan.map((p) => p.id))
    for (const p of after.plan) {
      if (had.has(p.id) || p.by !== me || p.date < today) continue
      a.mealCount++
      const title = titleOf(p)
      if (title && a.meals.length < HOUSEHOLD.meals) a.meals.push({ title: title.slice(0, HOUSEHOLD.mealTitle), day: dayWord(p.date, today).slice(0, HOUSEHOLD.day) })
    }
  }
  return a
}

export const hasActivity = (a: Activity) => a.items > 0 || a.mealCount > 0

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/** Who becomes the owner when the owner leaves: whoever joined first after them. */
export function nextOwner(members: string[], leaving: string): string | null {
  return members.find((m) => m !== leaving) ?? null
}

/** A name for a new household: "Chris’s kitchen". */
export function suggestName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0]
  return first ? `${first}’s kitchen`.slice(0, HOUSEHOLD.name) : 'Our kitchen'
}

export function cleanName(name: string): string | null {
  const t = name.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, HOUSEHOLD.name) : null
}

/** "You", "You and Karen", "You, Karen and Ben". */
export function membersLine(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The plan and list kept as one's own on leaving. Meals of others' recipes stay: on my copy of the recipe when I saved
 * one (`copies`), else as a note with the recipe's name, since their recipe won't open once I've left.
 */
export function keepOnLeaving(lists: Lists, others: (recipeId: ID) => Recipe | undefined, copies: (recipeId: ID) => ID | null = () => null): Lists {
  const plan = lists.plan.map((p) => {
    if (!p.recipeId) return p
    const r = others(p.recipeId)
    if (!r) return p
    const mine = copies(p.recipeId)
    return mine ? { ...p, recipeId: mine } : { ...p, recipeId: null, note: (r.title || 'A meal').slice(0, HOUSEHOLD.note) }
  })
  return { plan, groceries: lists.groceries }
}

/** The order a list has on the device that built it (as lib/cloud/core sortGroceries): typed lines newest first. */
export function sortGroceries(list: GroceryItem[]): GroceryItem[] {
  return [...list].sort((a, b) =>
    a.manual !== b.manual ? (a.manual ? -1 : 1) : a.manual ? b.createdAt - a.createdAt : a.createdAt - b.createdAt,
  )
}
