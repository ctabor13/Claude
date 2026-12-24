// Earlier copies: the phone keeps a few snapshots of the recipes and cookbooks (not the photos, which stay where they
// are), taken once a day and before anything that changes data wholesale: a device joining the account, a sync that
// takes recipes out of their cookbooks, restoring a backup, going back to the samples, saving a cookbook a friend sent,
// joining or leaving a household (those copies keep the meal plan and shopping list too).
// So a mix-up can be undone: Settings > Your data > Earlier copies > "Put cookbooks back" returns recipes to the
// cookbooks they were in then (never taking any out), and "Bring back the plan and list" puts those back, with Undo.
//
// Each copy says whose recipes it holds (an account on this device, or the device's own: lib/accounts), and each person
// sees and keeps only their own. Copies from before accounts sat side by side have no owner and show for everyone.
import type { Collection, GroceryItem, ID, PlanEntry, Recipe } from '../types'
import type { Data, RemotePatch } from '../store/data'
import { load, remove, save } from './persist'
import { uid } from './id'
import { ownerTag, readRegistry } from './accounts/registry'

export type SnapReason = 'daily' | 'sync' | 'restore' | 'reset' | 'organize' | 'shared' | 'accounts' | 'household'

export interface SnapshotMeta {
  id: string
  at: number
  reason: SnapReason
  recipes: number
  cookbooks: number
  /** recipes in at least one cookbook */
  filed: number
  /** whose recipes: an account's uid, or 'device' (lib/accounts ownerTag); missing on copies from before */
  owner?: string
  /** planned meals and list lines, on copies that keep them (before joining or leaving a household) */
  meals?: number
  items?: number
}

export interface SnapshotData {
  recipes: Record<ID, Recipe>
  collections: Record<ID, Collection>
  /** the meal plan and shopping list, on copies taken before a household changed them */
  plan?: PlanEntry[]
  groceries?: GroceryItem[]
}

const INDEX = 'snap:index'
/** daily copies kept, and copies taken before big changes kept */
const KEEP_DAILY = 4
const KEEP_EVENTS = 4
const DAY = 24 * 60 * 60 * 1000

const key = (id: string) => 'snap:' + id

/** Whose recipes are showing now (copies are taken of them, and listed for them). */
export function currentOwner(): string {
  return ownerTag(readRegistry().active)
}

const mine = (m: SnapshotMeta, owner: string) => !m.owner || m.owner === owner

/** The copies of this owner's recipes (the person showing now, by default), newest first. */
export async function listSnapshots(owner = currentOwner()): Promise<SnapshotMeta[]> {
  const list = (await load<SnapshotMeta[]>(INDEX)) ?? []
  return list.filter((m) => mine(m, owner)).sort((a, b) => b.at - a.at)
}

export async function loadSnapshot(id: string): Promise<SnapshotData | undefined> {
  return load<SnapshotData>(key(id))
}

/** Counts for a copy. */
export function describe(d: SnapshotData): Pick<SnapshotMeta, 'recipes' | 'cookbooks' | 'filed' | 'meals' | 'items'> {
  const recipes = Object.values(d.recipes)
  return {
    recipes: recipes.length,
    cookbooks: Object.keys(d.collections).length,
    filed: recipes.filter((r) => r.collectionIds?.some((c) => d.collections[c])).length,
    ...(d.plan || d.groceries ? { meals: d.plan?.length ?? 0, items: d.groceries?.length ?? 0 } : {}),
  }
}

let queue: Promise<void> = Promise.resolve()

/**
 * Keeps a copy of these recipes and cookbooks (taken as they are now: pass the data before it changes). They are the
 * recipes of `owner`: the person showing now unless said otherwise.
 */
export function takeSnapshot(
  reason: SnapReason,
  data: Pick<Data, 'recipes' | 'collections'> & Partial<Pick<Data, 'plan' | 'groceries'>>,
  owner = currentOwner(),
): Promise<void> {
  const copy: SnapshotData = { recipes: data.recipes, collections: data.collections }
  // Before a household changes them, the plan and list go along.
  if (reason === 'household') {
    copy.plan = data.plan ?? []
    copy.groceries = data.groceries ?? []
  }
  if (!Object.keys(copy.recipes).length && !copy.plan?.length && !copy.groceries?.length) return queue
  queue = queue
    .then(async () => {
      const id = uid('snap')
      await save(key(id), copy)
      const list = (await load<SnapshotMeta[]>(INDEX)) ?? []
      list.push({ id, at: Date.now(), reason, owner, ...describe(copy) })
      const { keep, drop } = prune(list)
      await save(INDEX, keep)
      await Promise.all(drop.map((m) => remove(key(m.id))))
    })
    .catch(() => {})
  return queue
}

/** Which copies stay: for each owner, the newest few daily ones and the newest few taken before big changes. */
export function prune(list: SnapshotMeta[]): { keep: SnapshotMeta[]; drop: SnapshotMeta[] } {
  const sorted = [...list].sort((a, b) => b.at - a.at)
  const keepIds = new Set<string>()
  for (const owner of new Set(sorted.map((m) => m.owner ?? ''))) {
    const theirs = sorted.filter((m) => (m.owner ?? '') === owner)
    for (const m of theirs.filter((x) => x.reason === 'daily').slice(0, KEEP_DAILY)) keepIds.add(m.id)
    for (const m of theirs.filter((x) => x.reason !== 'daily').slice(0, KEEP_EVENTS)) keepIds.add(m.id)
  }
  return { keep: sorted.filter((m) => keepIds.has(m.id)), drop: sorted.filter((m) => !keepIds.has(m.id)) }
}

/** An account removed from this device takes its copies with it (copies from before, with no owner, stay). */
export function dropSnapshots(owner: string): Promise<void> {
  queue = queue
    .then(async () => {
      const list = (await load<SnapshotMeta[]>(INDEX)) ?? []
      const gone = list.filter((m) => m.owner === owner)
      if (!gone.length) return
      await save(INDEX, list.filter((m) => m.owner !== owner))
      await Promise.all(gone.map((m) => remove(key(m.id))))
    })
    .catch(() => {})
  return queue
}

const dailyChecked = new Set<string>()

/** Once a day, at start-up (and when someone else's recipes come on screen), for whoever's recipes are showing. */
export async function dailySnapshot(data: Pick<Data, 'recipes' | 'collections'>, now = Date.now(), owner = currentOwner()): Promise<void> {
  if (dailyChecked.has(owner)) return
  dailyChecked.add(owner)
  const list = await listSnapshots(owner)
  const last = list.find((m) => m.reason === 'daily')
  if (last && now - last.at < DAY - 60 * 60 * 1000) return
  await takeSnapshot('daily', data, owner)
}

/**
 * Does a sync change take several recipes out of their cookbooks? Then a copy is kept first. (Someone tidying on
 * another device does that too; a copy costs little.)
 */
export function emptiesCookbooks(current: Pick<Data, 'recipes'>, patch: RemotePatch, threshold = 5): boolean {
  let n = 0
  for (const r of patch.recipes?.put ?? []) {
    const mine = current.recipes[r.id]
    if (!mine?.collectionIds?.length) continue
    const kept = mine.collectionIds.filter((c) => r.collectionIds?.includes(c))
    if (kept.length < mine.collectionIds.length && ++n >= threshold) return true
  }
  return false
}

export interface CookbookRestore {
  /** recipe id -> its cookbooks after the restore */
  recipes: Record<ID, ID[]>
  /** cookbooks the copy had that are gone now (re-created) */
  collections: Collection[]
}

/**
 * Putting cookbooks back from a copy: every recipe that still exists goes back into the cookbooks it was in then, as
 * well as the ones it is in now (nothing is taken out). Cookbooks deleted since come back. Pure.
 */
export function planCookbookRestore(current: Pick<Data, 'recipes' | 'collections'>, snap: SnapshotData): CookbookRestore {
  const collections: Collection[] = []
  let order = Math.max(-1, ...Object.values(current.collections).map((c) => c.order)) + 1
  const byName = new Map(Object.values(current.collections).map((c) => [c.name.trim().toLowerCase(), c.id]))
  const remap = new Map<ID, ID>()
  for (const c of Object.values(snap.collections).sort((a, b) => a.order - b.order)) {
    if (current.collections[c.id]) remap.set(c.id, c.id)
    else if (byName.has(c.name.trim().toLowerCase())) remap.set(c.id, byName.get(c.name.trim().toLowerCase())!)
    else {
      collections.push({ ...c, order: order++ })
      remap.set(c.id, c.id)
    }
  }
  const recipes: Record<ID, ID[]> = {}
  for (const was of Object.values(snap.recipes)) {
    const now = current.recipes[was.id]
    if (!now) continue
    const back = (was.collectionIds ?? []).map((c) => remap.get(c)).filter((c): c is ID => !!c)
    const next = [...now.collectionIds]
    for (const c of back) if (!next.includes(c)) next.push(c)
    if (next.length !== now.collectionIds.length) recipes[now.id] = next
  }
  return { recipes, collections }
}
