// Earlier copies: the phone keeps a few snapshots of the recipes and cookbooks (not the photos, which stay where they
// are), taken once a day and before anything that changes data wholesale: a device joining the account, a sync that
// takes recipes out of their cookbooks, restoring a backup, going back to the samples, saving a cookbook a friend sent.
// So a mix-up can be undone: Settings > Your data > Earlier copies > "Put cookbooks back" returns recipes to the
// cookbooks they were in then (never taking any out), with Undo.
import type { Collection, ID, Recipe } from '../types'
import type { Data, RemotePatch } from '../store/data'
import { load, remove, save } from './persist'
import { uid } from './id'

export type SnapReason = 'daily' | 'sync' | 'restore' | 'reset' | 'organize' | 'shared'

export interface SnapshotMeta {
  id: string
  at: number
  reason: SnapReason
  recipes: number
  cookbooks: number
  /** recipes in at least one cookbook */
  filed: number
}

export interface SnapshotData {
  recipes: Record<ID, Recipe>
  collections: Record<ID, Collection>
}

const INDEX = 'snap:index'
/** daily copies kept, and copies taken before big changes kept */
const KEEP_DAILY = 4
const KEEP_EVENTS = 4
const DAY = 24 * 60 * 60 * 1000

const key = (id: string) => 'snap:' + id

export async function listSnapshots(): Promise<SnapshotMeta[]> {
  const list = (await load<SnapshotMeta[]>(INDEX)) ?? []
  return [...list].sort((a, b) => b.at - a.at)
}

export async function loadSnapshot(id: string): Promise<SnapshotData | undefined> {
  return load<SnapshotData>(key(id))
}

/** Counts for a copy. */
export function describe(d: SnapshotData): Pick<SnapshotMeta, 'recipes' | 'cookbooks' | 'filed'> {
  const recipes = Object.values(d.recipes)
  return {
    recipes: recipes.length,
    cookbooks: Object.keys(d.collections).length,
    filed: recipes.filter((r) => r.collectionIds?.some((c) => d.collections[c])).length,
  }
}

let queue: Promise<void> = Promise.resolve()

/** Keeps a copy of these recipes and cookbooks (taken as they are now: pass the data before it changes). */
export function takeSnapshot(reason: SnapReason, data: Pick<Data, 'recipes' | 'collections'>): Promise<void> {
  const copy: SnapshotData = { recipes: data.recipes, collections: data.collections }
  if (!Object.keys(copy.recipes).length) return queue
  queue = queue
    .then(async () => {
      const id = uid('snap')
      await save(key(id), copy)
      const list = (await load<SnapshotMeta[]>(INDEX)) ?? []
      list.push({ id, at: Date.now(), reason, ...describe(copy) })
      const { keep, drop } = prune(list)
      await save(INDEX, keep)
      await Promise.all(drop.map((m) => remove(key(m.id))))
    })
    .catch(() => {})
  return queue
}

/** Which copies stay: the newest few daily ones and the newest few taken before big changes. */
export function prune(list: SnapshotMeta[]): { keep: SnapshotMeta[]; drop: SnapshotMeta[] } {
  const sorted = [...list].sort((a, b) => b.at - a.at)
  const daily = sorted.filter((m) => m.reason === 'daily').slice(0, KEEP_DAILY)
  const events = sorted.filter((m) => m.reason !== 'daily').slice(0, KEEP_EVENTS)
  const keepIds = new Set([...daily, ...events].map((m) => m.id))
  return { keep: sorted.filter((m) => keepIds.has(m.id)), drop: sorted.filter((m) => !keepIds.has(m.id)) }
}

let dailyChecked = false

/** Once a day, at start-up. */
export async function dailySnapshot(data: Pick<Data, 'recipes' | 'collections'>, now = Date.now()): Promise<void> {
  if (dailyChecked) return
  dailyChecked = true
  const list = await listSnapshots()
  const last = list.find((m) => m.reason === 'daily')
  if (last && now - last.at < DAY - 60 * 60 * 1000) return
  await takeSnapshot('daily', data)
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
