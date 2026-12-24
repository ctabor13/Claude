// The pure half of cloud sync: how local data maps onto per-entity documents, how changes are detected,
// how a remote version is judged against the local one, and what happens the first time a device joins an
// account. No Firebase here, so all of it is unit-tested without emulators (core.test.ts).
//
// Model. Every synced entity is one Firestore document holding an envelope:
//   { data: <the entity>, updatedAt: <ms, client clock>, deleted: boolean, syncedAt: <server timestamp> }
// Deletions are tombstones (deleted: true, no data), so other devices learn about them. `updatedAt` decides
// conflicts (last writer wins); `syncedAt` is the server's commit time and drives incremental pulls.
//
// The device keeps a SyncState: for each entity, the hash + updatedAt of the version it last agreed on with
// the server (an "entry"), with p=1 while a local change is still waiting for the server to confirm it.
import type { Data } from '../../store/data'
import { mergeData } from '../backup'
import { seedCollections, seedRecipes } from '../../data/seed'
import type { Collection, GroceryItem, PlanEntry, Recipe, Settings } from '../../types'

export const KINDS = ['recipes', 'collections', 'plan', 'groceries'] as const
export type Kind = (typeof KINDS)[number]
/** Entity kinds plus the one settings document. */
export type SyncKind = Kind | 'settings'
export const SYNC_KINDS: readonly SyncKind[] = [...KINDS, 'settings']

/** The settings that travel between devices. The Anthropic key never leaves the device. */
export type SyncedSettings = Omit<Settings, 'aiKey'>

export interface Entry {
  /** hash of the entity (null for a deletion) */
  h: string | null
  /** updatedAt of this version (ms) */
  t: number
  /** deleted */
  d?: 1
  /** pending: a local change the server hasn't confirmed yet */
  p?: 1
  /** bad: the server refused this version (too big); not retried until it changes again */
  b?: 1
}

export interface SyncState {
  /**
   * 2: kept beside the account's own recipes on this device ('data:<uid>', lib/accounts). Version 1 went with the single
   * 'data' of builds from before; it is only ever read when those recipes move (lib/accounts/slots migrateLegacy), so a
   * state is never resumed against recipes it wasn't kept for.
   */
  v: 2
  uid: string
  /** per kind: the newest server commit time (ms) seen, where the next pull resumes */
  cursors: Record<Kind, number>
  entries: Record<SyncKind, Record<string, Entry>>
  /** photo ids ("img:<id>" without the prefix) known to be in users/{uid}/images */
  images: Record<string, 1>
}

export function emptyState(uid: string): SyncState {
  return {
    v: 2,
    uid,
    cursors: { recipes: 0, collections: 0, plan: 0, groceries: 0 },
    entries: { recipes: {}, collections: {}, plan: {}, groceries: {}, settings: {} },
    images: {},
  }
}

export function isSyncState(v: unknown, uid: string): v is SyncState {
  const s = v as SyncState | null
  return !!s && s.v === 2 && s.uid === uid && !!s.entries && !!s.cursors && !!s.images
}

// ---------------------------------------------------------------------------
// Hashing: canonical JSON (sorted keys, undefined dropped) + a 53-bit string hash
// ---------------------------------------------------------------------------

function canon(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null'
  if (typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  const o = v as Record<string, unknown>
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}'
}

function cyrb53(str: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const hashCache = new WeakMap<object, string>()

/** Content hash of an entity. Store objects are immutable, so it is cached by identity. */
export function entityHash(obj: object): string {
  let h = hashCache.get(obj)
  if (h === undefined) {
    const s = canon(obj)
    h = cyrb53(s) + '.' + s.length.toString(36)
    hashCache.set(obj, h)
  }
  return h
}

/** A JSON-safe deep copy for Firestore: undefined properties dropped, non-finite numbers as null. */
export function clean<T>(v: T): T {
  if (v === null || v === undefined) return null as T
  if (typeof v === 'number') return (Number.isFinite(v) ? v : null) as T
  if (typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => clean(x)) as T
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x !== undefined) out[k] = clean(x)
  return out as T
}

// ---------------------------------------------------------------------------
// Local data <-> entities
// ---------------------------------------------------------------------------

export type Entity = Recipe | Collection | PlanEntry | GroceryItem | SyncedSettings

export function syncedSettings(s: Settings): SyncedSettings {
  const { aiKey: _secret, ...rest } = s
  return clean(rest)
}

const listCache = new WeakMap<object, Map<string, Entity>>()

/** id -> entity for one kind. Cached by the identity of the store's list/record (unchanged kinds are free). */
export function entitiesOf(d: Data, kind: SyncKind): Map<string, Entity> {
  const src: object = kind === 'settings' ? d.settings : d[kind]
  let m = listCache.get(src)
  if (m) return m
  if (kind === 'settings') m = new Map([['settings', syncedSettings(d.settings)]])
  else if (kind === 'recipes' || kind === 'collections') m = new Map(Object.entries(d[kind]))
  else m = new Map((d[kind] as (PlanEntry | GroceryItem)[]).map((x) => [x.id, x]))
  listCache.set(src, m)
  return m
}

/**
 * Records local changes since the last sync as pending entries. Returns true if anything changed. Only `kinds` are
 * looked at: an account in a household leaves its plan and list to the household's engine (lib/cloud/household).
 */
export function detectLocal(st: SyncState, d: Data, now: number, kinds: readonly SyncKind[] = SYNC_KINDS): boolean {
  let changed = false
  for (const kind of kinds) {
    const local = entitiesOf(d, kind)
    const entries = st.entries[kind]
    for (const [id, obj] of local) {
      const h = entityHash(obj)
      const e = entries[id]
      if (e && !e.d && e.h === h) continue
      // Never older than the version it replaces, even with a clock that runs behind.
      entries[id] = { h, t: Math.max(now, (e?.t ?? 0) + 1), p: 1 }
      changed = true
    }
    for (const id of Object.keys(entries)) {
      const e = entries[id]
      if (e.d || local.has(id)) continue
      entries[id] = { h: null, t: Math.max(now, e.t + 1), d: 1, p: 1 }
      changed = true
    }
  }
  return changed
}

/** A remote document, decoded. */
export interface Remote {
  id: string
  t: number
  del: boolean
  /** the entity as it would sit in the local store (null for a tombstone) */
  obj: Entity | null
  h: string | null
}

/**
 * Last writer wins. 'apply': the remote version is newer (or ties with different content: the server wins ties);
 * 'ack': it is the version we already have (our own write coming back); 'ignore': ours is newer.
 */
export function decide(e: Entry | undefined, r: Pick<Remote, 't' | 'del' | 'h'>): 'apply' | 'ack' | 'ignore' {
  if (!e) return 'apply'
  if (e.t > r.t) return 'ignore'
  if (e.t === r.t && !!e.d === r.del && (r.del || e.h === r.h)) return 'ack'
  return 'apply'
}

export interface Envelope {
  data?: unknown
  deleted?: unknown
  updatedAt?: unknown
  syncedAt?: unknown
}

/** Reads a document into a Remote. Malformed documents are skipped (null). */
export function decode(kind: SyncKind, id: string, raw: Envelope | undefined): Remote | null {
  if (!raw || typeof raw.updatedAt !== 'number') return null
  const t = raw.updatedAt
  if (raw.deleted === true) return { id, t, del: true, obj: null, h: null }
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) return null
  const obj = (kind === 'settings' ? clean(raw.data) : { ...(raw.data as object), id }) as Entity
  return { id, t, del: false, obj, h: entityHash(obj) }
}

/** The document body for an entity version (without syncedAt, which the server stamps). */
export function encode(obj: Entity | null, t: number): { data?: unknown; deleted: boolean; updatedAt: number } {
  return obj ? { data: clean(obj), deleted: false, updatedAt: t } : { deleted: true, updatedAt: t }
}

/** Stored photo ids used by recipes. */
export function imageIdsOf(recipes: Record<string, Recipe>): Set<string> {
  const out = new Set<string>()
  for (const r of Object.values(recipes)) if (r.image?.startsWith('img:')) out.add(r.image.slice(4))
  return out
}

// ---------------------------------------------------------------------------
// Joining an account (first sign-in on a device)
// ---------------------------------------------------------------------------

const SEED_RECIPES = new Set(seedRecipes.map((s) => 'r_' + s.key))
const SEED_COLLECTIONS = new Set(seedCollections.map((c) => 'c_' + c.key))

/** True when the data is nothing but the bundled sample recipes, untouched. */
export function isSampleOnly(d: Data): boolean {
  return (
    Object.values(d.recipes).every((r) => SEED_RECIPES.has(r.id) && r.updatedAt === r.createdAt) &&
    Object.keys(d.collections).every((id) => SEED_COLLECTIONS.has(id)) &&
    d.plan.every((p) => p.id.startsWith('p_seed')) &&
    d.groceries.length === 0
  )
}

export interface Counts {
  recipes: number
  cookbooks: number
  plan: number
  groceries: number
}

const countsOf = (d: Data): Counts => ({
  recipes: Object.keys(d.recipes).length,
  cookbooks: Object.keys(d.collections).length,
  plan: d.plan.length,
  groceries: d.groceries.length,
})
const total = (c: Counts) => c.recipes + c.cookbooks + c.plan + c.groceries

export interface JoinPlan {
  /** Ask the person; otherwise `auto` is applied silently. */
  ask: boolean
  auto: 'merge' | 'account'
  samplesOnly: boolean
  accountEmpty: boolean
  account: Counts
  phone: Counts
  /** What merging this phone in would add to (or update in) the account. */
  fresh: Counts
}

/** The order a grocery list has on the device that built it: typed lines newest first, then recipe lines. */
export function sortGroceries(list: GroceryItem[]): GroceryItem[] {
  return [...list].sort((a, b) =>
    a.manual !== b.manual ? (a.manual ? -1 : 1) : a.manual ? b.createdAt - a.createdAt : a.createdAt - b.createdAt,
  )
}

function freshCounts(account: Data, merged: Data): Counts {
  const fresh = (kind: Kind) => {
    const before = entitiesOf(account, kind)
    let n = 0
    for (const [id, obj] of entitiesOf(merged, kind)) {
      const was = before.get(id)
      if (!was || entityHash(was) !== entityHash(obj)) n++
    }
    return n
  }
  return { recipes: fresh('recipes'), cookbooks: fresh('collections'), plan: fresh('plan'), groceries: fresh('groceries') }
}

/**
 * What to do when this device first syncs with an account. Asks only when it matters: the phone has its own data
 * that the account lacks. A phone with nothing, nothing new, or only the untouched sample recipes (when the account
 * already has recipes) just takes the account's data. Sample recipes are never pushed into an account without asking.
 */
export function planJoin(local: Data, account: Data): JoinPlan {
  const samplesOnly = isSampleOnly(local)
  const accountEmpty = total(countsOf(account)) === 0
  const merged = mergeData(account, local)
  const fresh = freshCounts(account, merged)
  const nothingNew = total(fresh) === 0
  const localEmpty = total(countsOf(local)) === 0
  const silentAccount = localEmpty || nothingNew || (samplesOnly && !accountEmpty)
  return {
    ask: !silentAccount,
    auto: samplesOnly && !accountEmpty ? 'account' : 'merge',
    samplesOnly,
    accountEmpty,
    account: countsOf(account),
    phone: countsOf(local),
    fresh,
  }
}

/**
 * The data a device continues with after joining. 'merge' adds the phone's data to the account's (mergeData:
 * union by id, the newer copy of a recipe wins, same-named cookbooks fold together). 'account' takes the
 * account's data as it is. Settings come from the account when it has them. The phone's AI key always stays.
 */
export function resolveJoin(local: Data, account: Data, accountSettings: SyncedSettings | null, mode: 'merge' | 'account'): Data {
  const { aiKey, corsProxy: _proxy, ...required } = local.settings
  const settings: Settings = accountSettings ? { ...required, ...accountSettings } : { ...local.settings }
  if (aiKey) settings.aiKey = aiKey
  const base: Data = { ...account, groceries: sortGroceries(account.groceries), settings }
  if (mode === 'account') return base
  const merged = mergeData(base, local)
  return { ...merged, settings }
}
