// Backups: one human-readable JSON file with every recipe, cookbook, planned meal and grocery line.
// User photos ("img:<id>" refs, stored separately in IndexedDB) are inlined as data URLs when the
// caller passes them in (see collectImages), and stored again on restore (see internImages).
import type { Data } from '../store/data'
import type {
  AisleKey, Collection, Course, GroceryItem, Ingredient, MealSlot, Nutrition, NutritionCalc, NutritionFix, NutritionLine,
  NutritionPrefs, PlanEntry, Recipe, RecipeOrigin, Settings, Step,
} from '../types'
import type { EatenEntry } from './nutrition/log'
import { uid } from './id'
import { load, save, storageKind } from './persist'

export const BACKUP_VERSION = 1

export interface BackupFile {
  app: 'mise'
  version: number
  exportedAt: string
  counts: { recipes: number; cookbooks: number; plannedMeals: number; groceries: number }
  recipes: Recipe[]
  collections: Collection[]
  plan: PlanEntry[]
  groceries: GroceryItem[]
  /** Device preferences. The optional AI key is never written to a backup. */
  settings: Omit<Settings, 'aiKey'>
  /** "I ate this": the servings logged on this device for these recipes' owner (lib/nutrition/log) */
  eaten?: EatenEntry[]
}

export interface ParsedBackup {
  data: Data
  /** When the file was made (epoch ms), if it says. */
  exportedAt: number | null
  /** Recipes whose photo was left behind on the device that made the backup. */
  missingPhotos: number
  /** the eaten log in the file, if any */
  eaten: EatenEntry[]
}

const FALLBACK_SETTINGS: Settings = { theme: 'system', units: 'original', haptics: true, keepAwake: true, weekStart: 1 }

/** Only the persisted document (drops store actions and flags). */
export function dataOf(s: Data): Data {
  return {
    version: 1,
    recipes: s.recipes,
    collections: s.collections,
    plan: s.plan,
    groceries: s.groceries,
    settings: s.settings,
  }
}

export function backupFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `igloo-eats-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`
}

/**
 * Pretty JSON backup of everything. `images` maps "img:<id>" refs to data URLs (from collectImages);
 * refs without an entry are kept as-is, so a restore on the same device still finds the photo.
 */
export function exportBackup(data: Data, images: Record<string, string> = {}, extras: { eaten?: EatenEntry[] } = {}): string {
  const recipes = Object.values(data.recipes)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((r) => (r.image?.startsWith('img:') && images[r.image] ? { ...r, image: images[r.image] } : r))
  const collections = Object.values(data.collections).sort((a, b) => a.order - b.order)
  const { aiKey: _secret, ...settings } = { ...FALLBACK_SETTINGS, ...data.settings }
  const file: BackupFile = {
    app: 'mise',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    counts: {
      recipes: recipes.length,
      cookbooks: collections.length,
      plannedMeals: data.plan.length,
      groceries: data.groceries.length,
    },
    recipes,
    collections,
    plan: data.plan,
    groceries: data.groceries,
    settings,
  }
  if (extras.eaten?.length) file.eaten = extras.eaten
  return JSON.stringify(file, null, 2)
}

/** Validates and normalises a backup. Throws an Error with a message that can be shown to the user. */
export function parseBackup(text: string): Data {
  return parseBackupFile(text).data
}

export function parseBackupFile(text: string): ParsedBackup {
  if (!text || !text.trim()) throw new Error('That file is empty.')
  let root: unknown
  try {
    root = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new Error('That file isn’t an Igloo Eats backup: it isn’t valid JSON.')
  }
  if (!isObj(root)) throw new Error('That file isn’t an Igloo Eats backup.')
  // Backups still say "mise" (the app's name before Igloo Eats) so older builds can restore them.
  if (typeof root.app === 'string' && !['mise', 'igloo-eats'].includes(root.app.toLowerCase())) {
    throw new Error(`That backup was made by another app (${root.app.slice(0, 40)}), not Igloo Eats.`)
  }
  const version = num(root.version)
  if (version != null && version > BACKUP_VERSION) {
    throw new Error('That backup was made by a newer version of Igloo Eats. Update the app, then try again.')
  }
  const src = isObj(root.data) ? root.data : root
  if (!('recipes' in src) || !(Array.isArray(src.recipes) || isObj(src.recipes))) {
    throw new Error('That file doesn’t look like an Igloo Eats backup. Pick a .json file made with “Back up recipes”.')
  }

  const now = Date.now()
  const collections: Record<string, Collection> = {}
  list(src.collections).forEach((v, i) => {
    const c = normCollection(v, i, now)
    if (c && !collections[c.id]) collections[c.id] = c
  })

  const recipes: Record<string, Recipe> = {}
  let missingPhotos = 0
  for (const v of list(src.recipes)) {
    const r = normRecipe(v, now)
    if (!r) continue
    r.collectionIds = r.collectionIds.filter((id, i, a) => collections[id] && a.indexOf(id) === i)
    const prev = recipes[r.id]
    if (!prev || r.updatedAt > prev.updatedAt) recipes[r.id] = r
  }
  for (const r of Object.values(recipes)) if (r.image?.startsWith('img:')) missingPhotos++

  const plan: PlanEntry[] = []
  const planIds = new Set<string>()
  list(src.plan).forEach((v, i) => {
    const p = normPlan(v, i)
    if (!p || planIds.has(p.id) || (p.recipeId && !recipes[p.recipeId])) return
    planIds.add(p.id)
    plan.push(p)
  })

  const groceries: GroceryItem[] = []
  const groceryIds = new Set<string>()
  list(src.groceries).forEach((v, i) => {
    const g = normGrocery(v, i, now)
    if (!g || groceryIds.has(g.id)) return
    groceryIds.add(g.id)
    groceries.push(g)
  })

  const fromMise = root.app === 'mise' || root.app === 'igloo-eats' || src.version === 1
  if (!fromMise && !Object.keys(recipes).length && !Object.keys(collections).length) {
    throw new Error('There are no recipes in that file.')
  }

  const exported = typeof root.exportedAt === 'string' ? Date.parse(root.exportedAt) : num(root.exportedAt)
  return {
    data: { version: 1, recipes, collections, plan, groceries, settings: normSettings(src.settings) },
    exportedAt: exported != null && Number.isFinite(exported) ? exported : null,
    missingPhotos,
    eaten: list(root.eaten).map(normEaten).filter((e): e is EatenEntry => !!e),
  }
}

/**
 * Union of two data sets, matched by id. A recipe in both keeps whichever copy was edited last
 * (ties keep the current one). A cookbook with the same name as an existing one is folded into it.
 * The device's own settings are kept.
 */
export function mergeData(current: Data, incoming: Data): Data {
  const collections: Record<string, Collection> = { ...current.collections }
  const byName = new Map(Object.values(collections).map((c) => [nameKey(c.name), c.id]))
  const remap = new Map<string, string>()
  let order = Math.max(-1, ...Object.values(collections).map((c) => c.order)) + 1
  for (const c of Object.values(incoming.collections).sort((a, b) => a.order - b.order)) {
    if (collections[c.id]) {
      remap.set(c.id, c.id)
      continue
    }
    const same = byName.get(nameKey(c.name))
    if (same) {
      remap.set(c.id, same)
      continue
    }
    collections[c.id] = { ...c, order: order++ }
    byName.set(nameKey(c.name), c.id)
    remap.set(c.id, c.id)
  }

  const recipes: Record<string, Recipe> = { ...current.recipes }
  for (const r of Object.values(incoming.recipes)) {
    const mine = recipes[r.id]
    if (mine && (mine.updatedAt ?? 0) >= (r.updatedAt ?? 0)) continue
    const ids = r.collectionIds.map((id) => remap.get(id) ?? id).filter((id, i, a) => collections[id] && a.indexOf(id) === i)
    recipes[r.id] = { ...r, collectionIds: ids }
  }

  const planSig = (p: PlanEntry) => `${p.date}|${p.slot}|${p.recipeId ?? ''}|${p.note ?? ''}`
  const plan = [...current.plan]
  const planIds = new Set(plan.map((p) => p.id))
  const planSigs = new Set(plan.map(planSig))
  for (const p of incoming.plan) {
    if (planIds.has(p.id) || planSigs.has(planSig(p))) continue
    if (p.recipeId && !recipes[p.recipeId]) continue
    plan.push(p)
    planIds.add(p.id)
    planSigs.add(planSig(p))
  }

  const grocerySig = (g: GroceryItem) => `${nameKey(g.name)}|${g.unit ?? ''}|${g.checked ? 1 : 0}`
  const groceries = [...current.groceries]
  const groceryIds = new Set(groceries.map((g) => g.id))
  const grocerySigs = new Set(groceries.map(grocerySig))
  for (const g of incoming.groceries) {
    if (groceryIds.has(g.id) || grocerySigs.has(grocerySig(g))) continue
    groceries.push({ ...g, order: groceries.length })
    groceryIds.add(g.id)
    grocerySigs.add(grocerySig(g))
  }

  // The device's settings stay; the cook's own prices and ingredient matches from the backup join theirs.
  const mine = current.settings.nutrition
  const theirs = incoming.settings.nutrition
  const settings = theirs && (theirs.prices || theirs.foods)
    ? { ...current.settings, nutrition: { ...mine, prices: union(theirs.prices, mine?.prices), foods: union(theirs.foods, mine?.foods) } }
    : current.settings
  return { version: 1, recipes, collections, plan, groceries, settings }
}

function union<T>(a: Record<string, T> | undefined, b: Record<string, T> | undefined): Record<string, T> | undefined {
  const out = { ...(a ?? {}), ...(b ?? {}) }
  return Object.keys(out).length ? out : undefined
}

/** Every stored-photo ref ("img:<id>") used by recipes. */
export function imageRefs(data: Pick<Data, 'recipes'>): Set<string> {
  const out = new Set<string>()
  for (const r of Object.values(data.recipes)) if (r.image?.startsWith('img:')) out.add(r.image)
  return out
}

/** Loads stored photos as data URLs, for inlining into a backup. Photos that can't be read are skipped. */
export async function collectImages(data: Pick<Data, 'recipes'>): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const ref of imageRefs(data)) {
    try {
      const v = await load<Blob | string>('image:' + ref.slice(4))
      if (typeof v === 'string' && v.startsWith('data:')) out[ref] = v
      else if (v && typeof v === 'object' && 'size' in v) out[ref] = await blobToDataUrl(v)
    } catch {
      /* leave the ref as it is */
    }
  }
  return out
}

/** Moves inlined photos (data URLs) out of the recipe document into image storage. */
export async function internImages(data: Data): Promise<Data> {
  const big = Object.values(data.recipes).filter((r) => r.image?.startsWith('data:') && r.image.length > 2048)
  if (!big.length) return data
  const asBlob = (await storageKind()) === 'idb'
  const recipes = { ...data.recipes }
  for (const r of big) {
    try {
      const id = uid()
      const value = asBlob ? dataUrlToBlob(r.image!) : r.image!
      await save('image:' + id, value)
      recipes[r.id] = { ...r, image: 'img:' + id }
    } catch {
      /* keep it inline; it still displays */
    }
  }
  return { ...data, recipes }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result))
    fr.onerror = () => reject(fr.error ?? new Error('read failed'))
    fr.readAsDataURL(blob)
  })
}

export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/s.exec(url)
  if (!m) throw new Error('not a data URL')
  const type = m[1] || 'application/octet-stream'
  if (!m[3]) return new Blob([decodeURIComponent(m[4])], { type })
  const bin = atob(m[4])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type })
}

// ---------------------------------------------------------------------------
// Normalisers: tolerate missing optional fields, drop records that can't be used.
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>

const COURSES: Course[] = ['breakfast', 'lunch', 'dinner', 'dessert', 'snack', 'side', 'drink']
const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']
const AISLES: AisleKey[] = [
  'produce', 'meat', 'seafood', 'dairy', 'bakery', 'pantry', 'spices', 'canned', 'condiments', 'frozen', 'beverages', 'household', 'other',
]

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : isObj(v) ? Object.values(v) : []
}
function oneOf<T extends string>(v: unknown, options: readonly T[]): T | null {
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : null
}
/** Drops keys whose value is undefined, so optional fields stay absent rather than present-but-empty. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]
  return o
}
function nameKey(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, ' ')
}

function normIngredient(v: unknown): Ingredient | null {
  if (typeof v === 'string') {
    const raw = v.trim()
    return raw ? { id: uid('i'), raw, quantity: null, unit: null, name: raw } : null
  }
  if (!isObj(v)) return null
  const raw = str(v.raw) ?? str(v.name)
  if (!raw) return null
  return compact({
    id: str(v.id) ?? uid('i'),
    raw,
    quantity: num(v.quantity),
    quantityMax: num(v.quantityMax) ?? undefined,
    unit: str(v.unit),
    name: str(v.name) ?? raw,
    note: str(v.note) ?? undefined,
    group: str(v.group) ?? undefined,
    optional: v.optional === true || undefined,
  })
}

function normStep(v: unknown): Step | null {
  const text = typeof v === 'string' ? str(v) : isObj(v) ? str(v.text) : null
  if (!text) return null
  return compact({ id: (isObj(v) && str(v.id)) || uid('s'), text, group: (isObj(v) && str(v.group)) || undefined })
}

function normNutrition(v: unknown): Nutrition | null {
  if (!isObj(v)) return null
  const out: Nutrition = {}
  for (const k of ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const) {
    const n = num(v[k])
    if (n != null && n >= 0) out[k] = n
  }
  return Object.keys(out).length ? out : null
}

const N7 = (v: unknown): [number, number, number, number, number, number, number] | null => {
  if (!Array.isArray(v) || v.length !== 7) return null
  const out = v.map((x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0))
  return out as [number, number, number, number, number, number, number]
}
const LINE_STATES: NutritionLine['s'][] = ['ok', 'guess', 'est', 'own', 'none', 'skip', 'miss', 'size']

function normFix(v: unknown): NutritionFix | null {
  if (!isObj(v)) return null
  if (v.k === 'skip') return { k: 'skip' }
  if (v.k === 'food') return str(v.food) ? { k: 'food', food: str(v.food)! } : null
  if (v.k === 'own' || v.k === 'ai') {
    const n = N7(v.n)
    if (!n) return null
    return compact({ k: v.k === 'ai' ? ('ai' as const) : ('own' as const), n, q: num(v.q), u: str(v.u), g: num(v.g), usd: num(v.usd) })
  }
  return null
}

/** Worked-out nutrition and the cook's fixes (lib/nutrition). A cache but for the fixes: anything odd is dropped. */
function normNutritionCalc(v: unknown): NutritionCalc | undefined {
  if (!isObj(v)) return undefined
  const fixes: Record<string, NutritionFix> = {}
  if (isObj(v.fixes)) for (const [k, f] of Object.entries(v.fixes)) {
    const fix = normFix(f)
    if (fix) fixes[k] = fix
  }
  const lines: NutritionLine[] = []
  for (const l of list(v.lines)) {
    if (!isObj(l) || !str(l.id) || !oneOf(l.s, LINE_STATES)) continue
    lines.push(compact({
      id: str(l.id)!, s: l.s as NutritionLine['s'], f: str(l.f) ?? undefined, g: num(l.g) ?? undefined, n: N7(l.n) ?? undefined,
      c: num(l.c) ?? undefined, why: str(l.why) ?? undefined,
    }))
  }
  const calc: NutritionCalc = {
    v: num(v.v) ?? 0,
    hash: str(v.hash) ?? '',
    per: normNutrition(v.per) ?? {},
    cost: num(v.cost),
    lines,
    at: num(v.at) ?? 0,
  }
  if (Object.keys(fixes).length) calc.fixes = fixes
  return calc
}

/** Settings > Nutrition: switches, the goal, the cook's prices and matches. */
function normNutritionPrefs(v: unknown): NutritionPrefs | undefined {
  if (!isObj(v)) return undefined
  const out: NutritionPrefs = {}
  if (v.calories === false) out.calories = false
  if (v.cost === false) out.cost = false
  if (v.cardKcal === true) out.cardKcal = true
  const goal = num(v.goal)
  if (goal && goal >= 500 && goal <= 10000) out.goal = Math.round(goal)
  if (isObj(v.prices)) {
    const prices: Record<string, [number, string]> = {}
    for (const [k, p] of Object.entries(v.prices)) {
      if (Array.isArray(p) && num(p[0]) != null && p[0] >= 0 && str(p[1])) prices[k] = [p[0], p[1]]
    }
    if (Object.keys(prices).length) out.prices = prices
  }
  if (isObj(v.foods)) {
    const foods: Record<string, string> = {}
    for (const [k, f] of Object.entries(v.foods)) if (str(f)) foods[k] = f as string
    if (Object.keys(foods).length) out.foods = foods
  }
  return Object.keys(out).length ? out : undefined
}

function normEaten(v: unknown): EatenEntry | null {
  if (!isObj(v)) return null
  const id = str(v.id)
  const at = num(v.at)
  const servings = num(v.servings)
  const per = normNutrition(v.per)
  if (!id || at == null || !servings || servings <= 0 || !per) return null
  const day = str(v.day)
  return {
    id,
    at,
    day: day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : new Date(at).toISOString().slice(0, 10),
    meal: oneOf(v.meal, SLOTS),
    recipeId: str(v.recipeId),
    title: str(v.title) ?? 'A meal',
    servings,
    per,
    from: oneOf(v.from, ['ingredients', 'recipe', 'manual'] as const) ?? 'manual',
  }
}

/** A shared recipe's link back to the original (and its comment thread). */
function normOrigin(v: unknown): RecipeOrigin | undefined {
  if (!isObj(v)) return undefined
  const owner = str(v.uid)
  const recipeId = str(v.recipeId)
  if (!owner || !recipeId) return undefined
  return compact({
    uid: owner,
    recipeId,
    shareId: str(v.shareId) ?? undefined,
    name: str(v.name) ?? undefined,
    handle: str(v.handle) ?? undefined,
    savedAt: num(v.savedAt) ?? undefined,
  })
}

function normRecipe(v: unknown, now: number): Recipe | null {
  if (!isObj(v)) return null
  const title = str(v.title)?.trim()
  if (!title) return null
  const createdAt = num(v.createdAt) ?? now
  const rating = num(v.rating)
  const servings = num(v.servings)
  const minutes = (x: unknown) => {
    const n = num(x)
    return n != null && n > 0 ? n : undefined
  }
  return compact({
    id: str(v.id) ?? uid('r'),
    title,
    description: str(v.description) ?? undefined,
    image: str(v.image) ?? undefined,
    imageColor: str(v.imageColor) ?? undefined,
    sourceUrl: str(v.sourceUrl) ?? undefined,
    originalUrl: str(v.originalUrl) ?? undefined,
    sourceName: str(v.sourceName) ?? undefined,
    author: str(v.author) ?? undefined,
    servings: servings != null && servings > 0 ? servings : 4,
    servingsLabel: str(v.servingsLabel) ?? undefined,
    ...(typeof v.servingsGuessed === 'boolean' ? { servingsGuessed: v.servingsGuessed } : {}),
    ...(typeof v.madeYield === 'number' && v.madeYield > 0 && v.madeYield < 10000 ? { madeYield: v.madeYield } : {}),
    prepMinutes: minutes(v.prepMinutes),
    cookMinutes: minutes(v.cookMinutes),
    totalMinutes: minutes(v.totalMinutes),
    ingredients: list(v.ingredients).map(normIngredient).filter((x): x is Ingredient => !!x),
    steps: list(v.steps).map(normStep).filter((x): x is Step => !!x),
    tags: list(v.tags).filter((t): t is string => typeof t === 'string' && !!t.trim()).map((t) => t.trim().toLowerCase()),
    cuisine: str(v.cuisine) ?? undefined,
    course: oneOf(v.course, COURSES) ?? undefined,
    collectionIds: list(v.collectionIds).filter((c): c is string => typeof c === 'string'),
    favorite: v.favorite === true,
    rating: rating != null && rating >= 0 && rating <= 5 ? rating : undefined,
    notes: typeof v.notes === 'string' ? v.notes : undefined,
    nutrition: normNutrition(v.nutrition) ?? undefined,
    nutritionCalc: normNutritionCalc(v.nutritionCalc),
    origin: normOrigin(v.origin),
    timesCooked: Math.max(0, Math.round(num(v.timesCooked) ?? 0)),
    lastCookedAt: num(v.lastCookedAt) ?? undefined,
    createdAt,
    updatedAt: num(v.updatedAt) ?? createdAt,
  })
}

function normCollection(v: unknown, i: number, now: number): Collection | null {
  if (!isObj(v)) return null
  const name = str(v.name)?.trim()
  if (!name) return null
  return compact({
    id: str(v.id) ?? uid('c'),
    name,
    color: str(v.color) ?? '#9d7fff',
    icon: str(v.icon) ?? undefined,
    order: num(v.order) ?? i,
    createdAt: num(v.createdAt) ?? now,
  })
}

function normPlan(v: unknown, i: number): PlanEntry | null {
  if (!isObj(v)) return null
  const date = str(v.date)
  const slot = oneOf(v.slot, SLOTS)
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !slot) return null
  const recipeId = str(v.recipeId)
  const note = str(v.note)
  if (!recipeId && !note) return null
  const servings = num(v.servings)
  return compact({
    id: str(v.id) ?? uid('p'),
    date,
    slot,
    recipeId,
    note: note ?? undefined,
    servings: servings != null && servings > 0 ? servings : undefined,
    order: num(v.order) ?? i,
  })
}

function normGrocery(v: unknown, i: number, now: number): GroceryItem | null {
  if (!isObj(v)) return null
  const name = str(v.name)?.trim()
  if (!name) return null
  const sources = list(v.sources)
    .filter(isObj)
    .map((s) => ({ recipeId: str(s.recipeId) ?? '', title: str(s.title) ?? '' }))
    .filter((s) => s.recipeId)
  return {
    id: str(v.id) ?? uid('g'),
    name,
    quantity: num(v.quantity),
    unit: str(v.unit),
    aisle: oneOf(v.aisle, AISLES) ?? 'other',
    checked: v.checked === true,
    sources,
    manual: typeof v.manual === 'boolean' ? v.manual : sources.length === 0,
    order: num(v.order) ?? i,
    createdAt: num(v.createdAt) ?? now,
  }
}

function normSettings(v: unknown): Settings {
  const s = isObj(v) ? v : {}
  const out: Settings = {
    theme: oneOf(s.theme, ['system', 'light', 'dark'] as const) ?? FALLBACK_SETTINGS.theme,
    units: oneOf(s.units, ['original', 'us', 'metric'] as const) ?? FALLBACK_SETTINGS.units,
    haptics: typeof s.haptics === 'boolean' ? s.haptics : FALLBACK_SETTINGS.haptics,
    keepAwake: typeof s.keepAwake === 'boolean' ? s.keepAwake : FALLBACK_SETTINGS.keepAwake,
    weekStart: s.weekStart === 0 || s.weekStart === 1 ? s.weekStart : FALLBACK_SETTINGS.weekStart,
  }
  const proxy = str(s.corsProxy)
  if (proxy) out.corsProxy = proxy.trim()
  const motion = oneOf(s.motion, ['system', 'full'] as const)
  if (motion === 'full') out.motion = motion
  // the moving archive, and what friends see on your profile: only "off" is worth keeping (missing means on)
  if (s.movingArchive === false) out.movingArchive = false
  if (s.showFavorites === false) out.showFavorites = false
  if (s.showRatings === false) out.showRatings = false
  const nutrition = normNutritionPrefs(s.nutrition)
  if (nutrition) out.nutrition = nutrition
  return out
}
