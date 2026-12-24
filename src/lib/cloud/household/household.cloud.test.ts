// @vitest-environment node
// A household's shared plan and list end to end against the Auth + Firestore emulators: Chris's and Karen's phones,
// each its own copy of the app's store, storage and sync modules and its own Firebase client, each running the
// household's sync engine (./scope) beside their own. Joining combines their lists, a tick shows on the other phone
// within a second or two, both edit at once, offline edits land by last writer wins, and leaving keeps a copy.
// Run with `npm run test:cloud`; skipped by the plain `npm test`, which has no emulator.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Data } from '../../../store/data'
import type { GroceryItem, PlanEntry, Recipe } from '../../../types'
import type { SyncEngine } from '../sync'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const PASSWORD = 'correct-horse-battery-1'
const T = 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, fn: () => boolean | Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(25)
  }
  throw new Error('timed out waiting for ' + what)
}

const tag = Date.now().toString(36).slice(-6)

const recipe = (id: string, title: string): Recipe =>
  ({ id, title, servings: 4, ingredients: [{ id: id + 'i', raw: '1 onion', quantity: 1, unit: null, name: 'onion' }], steps: [], tags: [], collectionIds: [], favorite: false, timesCooked: 0, createdAt: 1, updatedAt: 2 }) as Recipe
const meal = (id: string, recipeId: string, date: string): PlanEntry => ({ id, date, slot: 'dinner', recipeId, note: null, order: 0 })
const line = (id: string, name: string, quantity: number | null, unit: string | null = null): GroceryItem => ({
  id, name, quantity, unit, aisle: 'produce', checked: false, sources: [], manual: true, order: 0, createdAt: 1,
})

interface Phone {
  label: string
  uid: string
  store: typeof import('../../../store/data').useData
  fs: typeof import('firebase/firestore')
  db: import('firebase/firestore').Firestore
  api: typeof import('./api')
  /** the household's engine (null until joined) */
  engine: SyncEngine | null
  /** their own engine: everything but the plan and list while in the household */
  own: SyncEngine | null
  online: boolean
  join(hid: string, mode: 'merge' | 'account'): Promise<void>
  restart(): Promise<void>
  item(name: string): GroceryItem | undefined
}

const phones: Phone[] = []

async function phone(label: string, data: Data): Promise<Phone> {
  vi.resetModules()
  const dataMod = await import('../../../store/data')
  const persist = await import('../../persist')
  const sync = await import('../sync')
  const { createFirebase } = await import('../firebase')
  const { devicePhotos } = await import('../images')
  const { DEMO_CONFIG } = await import('../config')
  const { householdScope } = await import('./scope')
  const { sharedLists } = await import('./model')
  const api = await import('./api')
  const auth = await import('firebase/auth')
  const fs = await import('firebase/firestore')
  const fb = createFirebase(DEMO_CONFIG, { name: `${label}-${Math.random()}`, emulatorHost: '127.0.0.1', persistence: 'memory' })
  const cred = await auth.createUserWithEmailAndPassword(fb.auth, `${label}${tag}@example.com`, PASSWORD)
  const store = dataMod.useData
  store.setState({ ...data, ready: true })
  let hid = ''
  let mode: 'merge' | 'account' = 'account'
  const make = () =>
    new sync.SyncEngine({
      db: fb.db,
      uid: p.uid,
      local: {
        get: () => sharedLists(store.getState()),
        subscribe: (fn) => store.subscribe(fn),
        apply: (patch) => store.getState().applyRemote({ plan: patch.plan, groceries: patch.groceries }),
        replace: (d) => store.getState().replaceLists({ plan: d.plan, groceries: d.groceries }),
      },
      kv: persist,
      photos: devicePhotos,
      online: () => p.online,
      debounceMs: 30,
      scope: householdScope(p.uid, { hid, join: mode }),
    })
  const p: Phone = {
    label,
    uid: cred.user.uid,
    store,
    fs,
    db: fb.db,
    api,
    engine: null,
    own: null,
    online: true,
    async join(id, m) {
      hid = id
      mode = m
      p.engine = make()
      await p.engine.start()
    },
    async restart() {
      p.engine?.stop()
      p.engine = make()
      await p.engine.start()
    },
    item: (name) => store.getState().groceries.find((g) => g.name === name),
  }
  // Their own engine, as the session runs it in a household: recipes and cookbooks only.
  p.own = new sync.SyncEngine({
    db: fb.db,
    uid: p.uid,
    local: { get: () => store.getState(), subscribe: (fn) => store.subscribe(fn), apply: (x) => store.getState().applyRemote(x), replace: (d) => store.getState().replaceAll(d) },
    kv: persist,
    photos: devicePhotos,
    online: () => p.online,
    debounceMs: 30,
    scope: { kinds: ['recipes', 'collections'] },
  })
  // What they add says it's theirs (lib/cloud/household sets this in the app while the lists are shared).
  dataMod.setPlanAuthor(() => (hid ? p.uid : null))
  phones.push(p)
  return p
}

const dataOf = (recipes: Recipe[], plan: PlanEntry[], groceries: GroceryItem[]): Data => ({
  version: 1,
  recipes: Object.fromEntries(recipes.map((r) => [r.id, r])),
  collections: {},
  plan,
  groceries,
  settings: { theme: 'dark', units: 'original', haptics: true, keepAwake: true, weekStart: 1 },
})

async function goOffline(p: Phone) {
  p.online = false
  await p.fs.disableNetwork(p.db)
}
async function goOnline(p: Phone) {
  p.online = true
  await p.fs.enableNetwork(p.db)
}

describe.skipIf(!RUN)('a household’s shared plan and list (emulators)', () => {
  let C: Phone
  let K: Phone
  let hid = ''

  beforeAll(async () => {
    C = await phone('chris', dataOf([recipe('r_c1', 'Chris’s tacos')], [meal('p_c1', 'r_c1', '2026-12-29')], [line('g_c1', 'yellow onions', 2), line('g_c2', 'milk', 1, 'cup')]))
    K = await phone('karen', dataOf([recipe('r_k1', 'Karen’s chili')], [meal('p_k1', 'r_k1', '2026-12-30')], [line('g_k1', 'yellow onion', 1), line('g_k2', 'eggs', 6)]))
  }, T)

  afterAll(async () => {
    for (const p of phones) {
      p.engine?.stop()
      p.own?.stop()
    }
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  const household = async (db = C.db) => {
    const { fs } = C
    const [plan, groceries] = await Promise.all([fs.getDocs(fs.collection(db, 'households', hid, 'plan')), fs.getDocs(fs.collection(db, 'households', hid, 'groceries'))])
    const live = (s: typeof plan) => s.docs.filter((d) => d.data().deleted !== true)
    return { plan: live(plan).map((d) => d.id).sort(), groceries: live(groceries).map((d) => d.data().data as GroceryItem) }
  }

  it('starts with Chris’s plan and list; his own sync leaves them alone', async () => {
    hid = await C.api.createHousehold(C.db, C.uid, 'Our kitchen')
    await C.own!.start()
    if (C.own!.snapshot.phase === 'choose') await C.own!.choose('merge')
    await C.join(hid, 'merge')
    expect(await C.engine!.settled()).toBe(true)
    expect(await C.own!.settled()).toBe(true)
    const h = await household()
    expect(h.plan).toEqual(['p_c1'])
    expect(h.groceries.map((g) => g.name).sort()).toEqual(['milk', 'yellow onions'])
    // his recipes went to his account, and his plan and list did not
    const { fs } = C
    expect((await fs.getDocs(fs.collection(C.db, 'users', C.uid, 'recipes'))).size).toBe(1)
    expect((await fs.getDocs(fs.collection(C.db, 'users', C.uid, 'plan'))).size).toBe(0)
    expect((await fs.getDocs(fs.collection(C.db, 'users', C.uid, 'groceries'))).size).toBe(0)
  }, T)

  it('Karen joins by invitation and combines: both plans, one onion line', async () => {
    await C.api.invite(C.db, { id: hid, name: 'Our kitchen' }, C.uid, K.uid)
    // before joining she can see the household (to decide), not its plan or list
    expect((await K.api.getHousehold(K.db, hid))?.members).toEqual([C.uid])
    await expect(K.fs.getDocs(K.fs.collection(K.db, 'households', hid, 'plan'))).rejects.toMatchObject({ code: 'permission-denied' })
    await K.api.acceptInvite(K.db, { id: `${hid}_${K.uid}`, hid }, K.uid)
    await K.join(hid, 'merge')
    expect(await K.engine!.settled()).toBe(true)
    const names = (p: Phone) => p.store.getState().groceries.map((g) => [g.quantity, g.unit, g.name].filter((x) => x != null).join(' ')).sort()
    expect(names(K)).toEqual(['1 cup milk', '3 yellow onions', '6 eggs'])
    expect(K.store.getState().plan.map((p) => p.id).sort()).toEqual(['p_c1', 'p_k1'])
    // Karen's own lines say they're hers
    expect(K.item('eggs')?.by).toBe(K.uid)
    await until('Chris to have the combined list', () => names(C).join() === '1 cup milk,3 yellow onions,6 eggs')
    expect(C.store.getState().plan.map((p) => p.id).sort()).toEqual(['p_c1', 'p_k1'])
  }, T)

  it('shows a tick on the other phone within a second or two', async () => {
    const eggs = K.item('eggs')!
    const t0 = Date.now()
    K.store.getState().toggleGrocery(eggs.id)
    await until('Chris to see the tick', () => C.item('eggs')?.checked === true, 5000)
    const took = Date.now() - t0
    expect(took).toBeLessThan(2500)
  }, T)

  it('takes edits from both at once', async () => {
    C.store.getState().addGroceryText('bread')
    K.store.getState().addGroceryText('jam')
    C.store.getState().addPlanEntry('2026-12-31', 'dinner', null, 'Pizza night out')
    await until('both to see both', () => !!C.item('jam') && !!K.item('bread') && K.store.getState().plan.some((p) => p.note === 'Pizza night out'))
    expect(K.item('bread')?.by).toBe(C.uid)
    expect(C.item('jam')?.by).toBe(K.uid)
  }, T)

  it('applies offline edits when back online, by last writer wins with tombstones', async () => {
    // Chris changes the milk first, online
    const milk = C.item('milk')!
    C.store.getState().updateGrocery(milk.id, { quantity: 2 })
    await until('Karen to see 2 cups', () => K.item('milk')?.quantity === 2)
    await goOffline(K)
    // offline, later: Karen removes the milk, ticks the onions and adds butter; Chris ticks the bread meanwhile
    K.store.getState().removeGrocery(milk.id)
    K.store.getState().toggleGrocery(K.item('yellow onions')!.id)
    K.store.getState().addGroceryText('butter')
    await sleep(200)
    expect(K.engine!.snapshot.status).toBe('offline')
    C.store.getState().toggleGrocery(C.item('bread')!.id)
    await sleep(300)
    expect(C.item('butter')).toBeUndefined()
    await goOnline(K)
    await until('the lists to agree', () => {
      const a = C.store.getState().groceries
      const b = K.store.getState().groceries
      return !C.item('milk') && !!C.item('butter') && C.item('yellow onions')?.checked === true && K.item('bread')?.checked === true && a.length === b.length
    })
    // the milk is a tombstone in the household, not a hole
    const { fs } = C
    const doc = await fs.getDoc(fs.doc(C.db, 'households', hid, 'groceries', milk.id))
    expect(doc.data()).toMatchObject({ deleted: true })
  }, T)

  it('keeps an offline change across a restart and sends it later', async () => {
    await goOffline(K)
    K.store.getState().addGroceryText('3 lemons')
    await sleep(200)
    await K.restart()
    await goOnline(K)
    await until('Chris to get the lemons', () => C.item('lemons')?.quantity === 3)
  }, T)

  it('lets Karen leave: she keeps her copy, it becomes her own, and the household carries on without her', async () => {
    expect(await K.engine!.settled()).toBe(true)
    const kept = K.store.getState().groceries.map((g) => g.name).sort()
    await K.api.leaveHousehold(K.db, hid, K.uid)
    K.engine!.stop()
    expect((await C.api.getHousehold(C.db, hid))?.members).toEqual([C.uid])
    // she can't read or write it any more
    await expect(K.fs.getDocs(K.fs.collection(K.db, 'households', hid, 'groceries'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(K.api.writeActivity(K.db, hid, K.uid, { items: 1, meals: [], mealCount: 0 })).rejects.toMatchObject({ code: 'permission-denied' })
    // her copy is still on her phone, and her own sync takes it to her account (lib/cloud/session does this on leaving)
    expect(K.store.getState().groceries.map((g) => g.name).sort()).toEqual(kept)
    K.own?.stop()
    const sync = await import('../sync')
    const persist = await import('../../persist')
    const { devicePhotos } = await import('../images')
    K.own = new sync.SyncEngine({
      db: K.db,
      uid: K.uid,
      local: { get: () => K.store.getState(), subscribe: (fn) => K.store.subscribe(fn), apply: (x) => K.store.getState().applyRemote(x), replace: (d) => K.store.getState().replaceAll(d) },
      kv: persist,
      photos: devicePhotos,
      debounceMs: 30,
    })
    await K.own.start()
    if (K.own.snapshot.phase === 'choose') await K.own.choose('merge')
    expect(await K.own.settled()).toBe(true)
    const own = await K.fs.getDocs(K.fs.collection(K.db, 'users', K.uid, 'groceries'))
    expect(own.docs.filter((d) => !d.data().deleted).map((d) => (d.data().data as GroceryItem).name).sort()).toEqual(kept)
    // Chris's list is untouched
    expect(C.item('lemons')).toBeTruthy()
    expect(C.store.getState().plan.some((p) => p.id === 'p_k1')).toBe(true)
  }, T)

  it('is gone once the last one leaves', async () => {
    await C.api.leaveHousehold(C.db, hid, C.uid)
    C.engine!.stop()
    expect(['refused', null]).toContain(await C.api.getHousehold(C.db, hid).catch(() => 'refused'))
  }, T)
})
