// Each person's recipes on this device, kept apart (see ./registry). Main bundle, no Firebase.
//
//   openActiveSlot()   at launch: whose recipes to open, and their data. A device signed in before accounts sat side
//                      by side has that account's recipes under the old single 'data' key; they move under the
//                      account's own key first (migrateLegacy).
//   loadPins()         the photos the recipes not showing use (other accounts', the device's own), so nothing deletes them
import type { Data } from '../../store/data'
import { load, remove, save } from '../persist'
import { pinSlot, setPinsLoading } from '../photoPins'
import { takeSnapshot } from '../safety'
import { changeRegistry, readRegistry, slotKey, syncStateKey, type Registry } from './registry'
import { withHouseholdLists } from '../cloud/household/local'

export interface OpenedSlot {
  key: string
  /** the account whose recipes these are, or null for this device's own */
  owner: string | null
  /** undefined: nothing saved under the key yet */
  data: Data | undefined
  /** where the plan and list are also kept when they are a household's (lib/cloud/household), else null */
  shared: string | null
}

const hasData = (d: Data | undefined | null): d is Data => !!d && typeof d.recipes === 'object' && d.recipes !== null

/** Whose recipes show at launch, and their data. */
export async function openActiveSlot(): Promise<OpenedSlot> {
  const reg = readRegistry()
  const owner = reg.active
  const key = slotKey(owner)
  let data = await load<Data>(key).catch(() => undefined)
  if (!hasData(data) && owner && reg.legacy === owner) data = await migrateLegacy(owner)
  if (!hasData(data) && owner) {
    // An account's recipes aren't here (storage was cleared): it starts again from its cloud copy. Its bookkeeping
    // goes too, or the sync engine would take every recipe it remembers for one deleted on this device.
    await remove(syncStateKey(owner))
    data = undefined
  }
  // In a household, the plan and list are the household's, as this device last had them.
  const opened = await withHouseholdLists(owner, hasData(data) ? data : undefined)
  return { key, owner, data: opened.data, shared: opened.shared }
}

/**
 * A device signed in before accounts sat side by side kept that account's recipes under 'data'. They move under the
 * account's own key: an earlier copy first, then the copy, read back to be sure it landed. The sync bookkeeping is
 * marked as belonging to the new key (version 2), so a build from before never resumes it against other recipes (it
 * joins the account afresh instead, which never deletes anything). 'data' then goes: it is this device's own
 * signed-out slot from now on, and it held nobody's recipes but that account's.
 */
export async function migrateLegacy(uid: string): Promise<Data | undefined> {
  const key = slotKey(uid)
  const old = await load<Data>('data').catch(() => undefined)
  const done = () =>
    changeRegistry((r) => {
      const next = { ...r }
      delete next.legacy
      return next
    })
  if (!hasData(old)) {
    // Nothing to move: the account starts from its cloud copy (never against bookkeeping for recipes that aren't here).
    await remove(syncStateKey(uid))
    done()
    return undefined
  }
  await takeSnapshot('accounts', old, uid)
  await save(key, old)
  const back = await load<Data>(key).catch(() => undefined)
  // Storage refused the copy: 'data' stays as it is, and the move is tried again at the next launch.
  if (!hasData(back)) return old
  const st = await load<{ v?: number; uid?: string }>(syncStateKey(uid)).catch(() => undefined)
  if (st && st.v === 1 && st.uid === uid) await save(syncStateKey(uid), { ...st, v: 2 })
  await remove('data')
  done()
  return old
}

/** The photos a slot's recipes use ("img:<id>" refs). */
export function photoRefsOf(d: Pick<Data, 'recipes'>): Set<string> {
  const out = new Set<string>()
  for (const r of Object.values(d.recipes)) if (r.image?.startsWith('img:')) out.add(r.image)
  return out
}

/** Pins the photos every slot but the one showing uses (lib/photoPins). Deletions wait until this has read them. */
export function loadPins(reg: Registry, showing: string): Promise<void> {
  const keys = [...new Set([...reg.accounts.map((a) => slotKey(a.uid)), slotKey(null)])].filter((k) => k !== showing)
  const p = (async () => {
    for (const k of keys) {
      const d = await load<Data>(k).catch(() => undefined)
      if (hasData(d)) pinSlot(k, photoRefsOf(d))
    }
  })()
  setPinsLoading(p)
  return p
}
