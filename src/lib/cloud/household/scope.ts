// What a household's sync engine keeps in step (lib/cloud/sync SyncScope): its plan and list under households/{hid},
// in small batches (the rules look the household up for every write), and how its first sync on a device goes:
// asked already when the person joined (combine, or take the household's), so never asked again. Lazy (with sync).
import type { SyncScope } from '../sync'
import { combineLists, sortGroceries } from './model'
import { householdStateKey, type CachedHousehold } from './local'

export function householdScope(uid: string, hh: Pick<CachedHousehold, 'hid' | 'join'>): Partial<SyncScope> {
  const counts = { recipes: 0, cookbooks: 0, plan: 0, groceries: 0 }
  return {
    id: hh.hid,
    root: ['households', hh.hid],
    kinds: ['plan', 'groceries'],
    settings: false,
    photos: false,
    stateKey: householdStateKey(hh.hid),
    batchDocs: 10,
    planJoin: () => ({ ask: false, auto: hh.join === 'merge' ? 'merge' : 'account', samplesOnly: false, accountEmpty: false, account: counts, phone: counts, fresh: counts }),
    resolveJoin: (local, remote, _settings, mode) =>
      mode === 'merge' ? { ...local, ...combineLists(remote, local, uid) } : { ...local, plan: remote.plan, groceries: sortGroceries(remote.groceries) },
  }
}
