// What this device remembers about households: main bundle, tiny and synchronous where it has to be (a launch must
// know at once whether the plan and list showing are a household's), no Firebase.
//
//   mise:household:<uid>   localStorage  the household that account is in, as last seen (its id, name, members), and,
//                                         right after joining here, how the first sync goes ('merge' or 'account')
//   hh:<hid>               persist       the household's plan and list on this device, shared by every member's slot
//   cloud:hh:<hid>         persist       the household engine's sync bookkeeping (lib/cloud/sync, scope 'households')
//   hh:recipes:<hid>       persist       the recipes other members planned, as they shared them (for offline)
import type { Data, Lists } from '../../../store/data'
import { load, remove } from '../../persist'

export interface Member {
  uid: string
  name: string | null
  handle: string | null
  photo: string | null
}

export interface CachedHousehold {
  hid: string
  name: string
  owner: string
  /** in the order they joined */
  members: Member[]
  /** the first sync with the household on this device: combine this account's plan and list with it, or take its */
  join?: 'merge' | 'account'
}

const KEY = 'mise:household:'

export const listsKey = (hid: string): string => `hh:${hid}`
export const householdStateKey = (hid: string): string => `cloud:hh:${hid}`
export const recipesKey = (hid: string): string => `hh:recipes:${hid}`
export const publishedKey = (hid: string, uid: string): string => `hh:pub:${hid}:${uid}`

const memory = new Map<string, CachedHousehold | null>()

function valid(v: unknown): v is CachedHousehold {
  const h = v as CachedHousehold | null
  return !!h && typeof h.hid === 'string' && !!h.hid && typeof h.name === 'string' && Array.isArray(h.members)
}

/** The household this account is in, as this device last saw it (null: none). */
export function readHousehold(uid: string | null | undefined): CachedHousehold | null {
  if (!uid) return null
  if (memory.has(uid)) return memory.get(uid) ?? null
  let h: CachedHousehold | null = null
  try {
    const raw = localStorage.getItem(KEY + uid)
    const v = raw ? (JSON.parse(raw) as unknown) : null
    h = valid(v) ? v : null
  } catch {
    h = null
  }
  memory.set(uid, h)
  return h
}

export function writeHousehold(uid: string, h: CachedHousehold | null): void {
  memory.set(uid, h)
  try {
    if (h) localStorage.setItem(KEY + uid, JSON.stringify(h))
    else localStorage.removeItem(KEY + uid)
  } catch {
    /* kept in memory for this session */
  }
}

/** Tests: forget what was read. */
export function resetHouseholdCache(): void {
  memory.clear()
}

const isLists = (v: unknown): v is Lists => {
  const l = v as Lists | null
  return !!l && Array.isArray(l.plan) && Array.isArray(l.groceries)
}

/** The household's plan and list as saved on this device, or undefined. */
export async function loadLists(hid: string): Promise<Lists | undefined> {
  const v = await load<Lists>(listsKey(hid)).catch(() => undefined)
  return isLists(v) ? v : undefined
}

/**
 * An account's data as it opens, with its household's plan and list in place of its own copy of them. When the
 * household's lists aren't on this device (storage cleared), its bookkeeping goes too, so the household engine reads
 * the household afresh rather than taking everything it remembers for deleted here.
 */
export async function withHouseholdLists(owner: string | null, data: Data | undefined): Promise<{ data: Data | undefined; shared: string | null }> {
  const hh = readHousehold(owner)
  if (!hh) return { data, shared: null }
  const lists = await loadLists(hh.hid)
  if (!lists) {
    await remove(householdStateKey(hh.hid))
    return { data, shared: listsKey(hh.hid) }
  }
  return { data: data ? { ...data, plan: lists.plan, groceries: lists.groceries } : data, shared: listsKey(hh.hid) }
}
