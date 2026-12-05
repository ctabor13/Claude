// @vitest-environment node
// The sync engine end to end against the Auth + Firestore emulators: several "devices" (each its own copy of the
// app's store, storage and sync modules, and its own Firebase client) signed in to one account.
// Run with `npm run test:cloud`; skipped by the plain `npm test`, which has no emulator.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Data } from '../../store/data'
import type { Recipe } from '../../types'
import type { SyncEngine } from './sync'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const PASSWORD = 'correct-horse-battery-1'
const T = 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, fn: () => boolean | Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(40)
  }
  throw new Error('timed out waiting for ' + what)
}

let seq = 0
const newEmail = () => `cook${Date.now().toString(36)}${seq++}@example.com`

const recipe = (id: string, extra: Partial<Recipe> = {}): Recipe => ({
  id,
  title: 'Recipe ' + id,
  servings: 2,
  ingredients: [{ id: id + 'i', raw: '2 eggs', quantity: 2, unit: null, name: 'eggs' }],
  steps: [{ id: id + 's', text: 'Cook.' }],
  tags: ['test'],
  collectionIds: [],
  favorite: false,
  timesCooked: 0,
  createdAt: 1000,
  updatedAt: 2000,
  ...extra,
})

interface Device {
  label: string
  uid: string
  store: typeof import('../../store/data').useData
  persist: typeof import('../persist')
  fs: typeof import('firebase/firestore')
  db: import('firebase/firestore').Firestore
  engine: SyncEngine
  online: boolean
  restart(): Promise<void>
  /** a recipe's title on this device */
  title(id: string): string | undefined
}

const devices: Device[] = []

/** A fresh device: its own module graph (store, persist, engine) and Firebase client, signed in to `email`. */
async function device(label: string, email: string, data: Data | 'samples', create = false): Promise<Device> {
  vi.resetModules()
  const dataMod = await import('../../store/data')
  const persist = await import('../persist')
  const sync = await import('./sync')
  const { createFirebase } = await import('./firebase')
  const { devicePhotos } = await import('./images')
  const { DEMO_CONFIG } = await import('./config')
  const { buildSeed } = await import('../../data/load')
  const auth = await import('firebase/auth')
  const fs = await import('firebase/firestore')
  const fb = createFirebase(DEMO_CONFIG, { name: `${label}-${Math.random()}`, emulatorHost: '127.0.0.1', persistence: 'memory' })
  const cred = create
    ? await auth.createUserWithEmailAndPassword(fb.auth, email, PASSWORD)
    : await auth.signInWithEmailAndPassword(fb.auth, email, PASSWORD)
  const store = dataMod.useData
  store.setState({ ...(data === 'samples' ? buildSeed(dataMod.defaultSettings) : data), ready: true })
  const dev: Device = {
    label,
    uid: cred.user.uid,
    store,
    persist,
    fs,
    db: fb.db,
    online: true,
    engine: null as unknown as SyncEngine,
    async restart() {
      dev.engine.stop()
      dev.engine = make()
      await dev.engine.start()
    },
    title: (id) => store.getState().recipes[id]?.title,
  }
  const make = () =>
    new sync.SyncEngine({
      db: fb.db,
      uid: dev.uid,
      local: {
        get: () => store.getState(),
        subscribe: (fn) => store.subscribe(fn),
        apply: (p) => store.getState().applyRemote(p),
        replace: (d) => store.getState().replaceAll(d),
      },
      kv: persist,
      photos: devicePhotos,
      online: () => dev.online,
      debounceMs: 30,
      photoWaitMs: 5000,
      photoGcMs: 300,
    })
  dev.engine = make()
  devices.push(dev)
  return dev
}

const userData = (): Data => ({
  version: 1,
  recipes: { r_a1: recipe('r_a1', { title: 'Soup', collectionIds: ['c_a'] }), r_a2: recipe('r_a2', { title: 'Stew' }) },
  collections: { c_a: { id: 'c_a', name: 'Winter', color: '#9d7fff', order: 0, createdAt: 1 } },
  plan: [{ id: 'p_a', date: '2026-12-07', slot: 'dinner', recipeId: 'r_a1', note: null, order: 0 }],
  groceries: [
    { id: 'g_a', name: 'leeks', quantity: 2, unit: null, aisle: 'produce', checked: false, sources: [], manual: true, order: 0, createdAt: 1 },
  ],
  settings: { theme: 'dark', units: 'us', haptics: true, keepAwake: true, weekStart: 1, aiKey: 'sk-ant-device-a' },
})

async function goOffline(d: Device) {
  d.online = false
  await d.fs.disableNetwork(d.db)
}
async function goOnline(d: Device) {
  d.online = true
  await d.fs.enableNetwork(d.db)
}

describe.skipIf(!RUN)('cloud sync (emulators)', () => {
  afterAll(async () => {
    for (const d of devices) d.engine.stop()
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  describe('two devices on one account', () => {
    let A: Device
    let B: Device
    let email: string

    beforeAll(async () => {
      email = newEmail()
      A = await device('A', email, userData(), true)
      await A.engine.start()
      B = await device('B', email, 'samples')
    }, T)

    it('asks the first device before filling an empty account, then pushes everything but the AI key', async () => {
      expect(A.engine.snapshot.phase).toBe('choose')
      expect(A.engine.snapshot.join).toMatchObject({ ask: true, accountEmpty: true, samplesOnly: false })
      await A.engine.choose('merge')
      expect(await A.engine.settled()).toBe(true)
      expect(A.engine.snapshot.status).toBe('synced')

      const { fs, db, uid } = A
      const recipes = await fs.getDocs(fs.collection(db, 'users', uid, 'recipes'))
      expect(recipes.docs.map((d) => d.id).sort()).toEqual(['r_a1', 'r_a2'])
      const r1 = recipes.docs.find((d) => d.id === 'r_a1')!.data()
      expect(r1).toMatchObject({ deleted: false, data: { title: 'Soup' } })
      expect(typeof r1.updatedAt).toBe('number')
      expect(r1.syncedAt).toBeInstanceOf(fs.Timestamp)
      const settings = (await fs.getDoc(fs.doc(db, 'users', uid, 'meta', 'settings'))).data()!
      expect(settings.data).toMatchObject({ units: 'us' })
      expect(JSON.stringify(settings)).not.toContain('sk-ant')
      expect(A.store.getState().settings.aiKey).toBe('sk-ant-device-a')
    }, T)

    it('lets a device with only the sample recipes take the account without asking', async () => {
      await B.engine.start()
      expect(B.engine.snapshot.phase).toBe('running')
      await until('B to settle', () => B.engine.settled(500))
      const s = B.store.getState()
      expect(Object.keys(s.recipes).sort()).toEqual(['r_a1', 'r_a2'])
      expect(Object.keys(s.collections)).toEqual(['c_a'])
      expect(s.plan.map((p) => p.id)).toEqual(['p_a'])
      expect(s.groceries.map((g) => g.name)).toEqual(['leeks'])
      expect(s.settings.units).toBe('us')
      expect(s.settings.aiKey).toBeUndefined()
      // and the samples never reached the account
      const docs = await A.fs.getDocs(A.fs.collection(A.db, 'users', A.uid, 'recipes'))
      expect(docs.size).toBe(2)
    }, T)

    it('converges edits both ways, without echoing them back', async () => {
      const bWrites = B.engine.stats.docsWritten
      A.store.getState().updateRecipe('r_a1', { title: 'Soup, edited on A' })
      await until('B to see the edit', () => B.title('r_a1') === 'Soup, edited on A')
      await B.engine.settled()
      expect(B.engine.stats.docsWritten).toBe(bWrites)

      const aWrites = A.engine.stats.docsWritten
      B.store.getState().addGroceryText('3 lemons')
      B.store.getState().setSettings({ units: 'metric' })
      B.store.getState().addCollection('Quick', '#7fd6ff', 'Zap')
      await until('A to see B’s changes', () => {
        const s = A.store.getState()
        return s.groceries.some((g) => g.name === 'lemons') && s.settings.units === 'metric' && Object.values(s.collections).some((c) => c.name === 'Quick')
      })
      expect(A.store.getState().settings.aiKey).toBe('sk-ant-device-a')
      await A.engine.settled()
      expect(A.engine.stats.docsWritten).toBe(aWrites)
      // the typed line went to the top of A's list, as it did on B
      expect(A.store.getState().groceries.map((g) => g.name)).toEqual(B.store.getState().groceries.map((g) => g.name))
    }, T)

    it('converges deletions as tombstones', async () => {
      A.store.getState().deleteRecipe('r_a2')
      const planId = B.store.getState().plan[0].id
      B.store.getState().removePlanEntry(planId)
      await until('deletions to reach both devices', () => !B.store.getState().recipes.r_a2 && A.store.getState().plan.length === 0)
      const doc = (await A.fs.getDoc(A.fs.doc(A.db, 'users', A.uid, 'recipes', 'r_a2'))).data()!
      expect(doc.deleted).toBe(true)
      expect(doc.data).toBeUndefined()
    }, T)

    it('carries photos with their recipes, and removes them from the account once unused', async () => {
      const photo = 'data:image/jpeg;base64,' + Buffer.from('not-really-a-jpeg-' + 'x'.repeat(500)).toString('base64')
      await A.persist.save('image:ph1', photo)
      const id = A.store.getState().addRecipe({ title: 'Pie with a photo', image: 'img:ph1' })
      await until('B to get the recipe', () => B.title(id) === 'Pie with a photo')
      // the recipe only appears once its photo is on the device
      expect(await B.persist.load('image:ph1')).toBe(photo)
      const ref = A.fs.doc(A.db, 'users', A.uid, 'images', 'ph1')
      expect((await A.fs.getDoc(ref)).data()).toMatchObject({ type: 'image/jpeg' })

      A.store.getState().deleteRecipe(id)
      await until('the unused photo to leave the account', async () => !(await A.fs.getDoc(ref)).exists())
      await until('B to drop the recipe', () => !B.store.getState().recipes[id])
    }, T)

    it('settles offline edits by last writer wins, whichever side wrote last', async () => {
      await A.engine.settled()
      await B.engine.settled()

      // B edits offline first, A edits later online: A's edit wins on both.
      await goOffline(B)
      B.store.getState().updateRecipe('r_a1', { title: 'B, offline, earlier' })
      await sleep(120)
      expect(B.engine.snapshot.status).toBe('offline')
      A.store.getState().updateRecipe('r_a1', { title: 'A, later' })
      await A.engine.settled()
      await goOnline(B)
      await until('A’s later edit to win', () => B.title('r_a1') === 'A, later' && A.title('r_a1') === 'A, later')

      // A edits first, B edits offline afterwards: B's edit wins on both once it is back.
      await B.engine.settled()
      await goOffline(B)
      A.store.getState().updateRecipe('r_a1', { title: 'A, earlier' })
      await A.engine.settled()
      await sleep(30)
      B.store.getState().updateRecipe('r_a1', { title: 'B, offline, later' })
      await sleep(120)
      await goOnline(B)
      await until('B’s later edit to win', () => B.title('r_a1') === 'B, offline, later' && A.title('r_a1') === 'B, offline, later')
      expect(await A.engine.settled()).toBe(true)
      expect(await B.engine.settled()).toBe(true)
    }, T)

    it('keeps an offline change across a restart and sends it later', async () => {
      await goOffline(B)
      B.store.getState().updateRecipe('r_a1', { notes: 'made offline, then the app closed' })
      await sleep(150)
      B.engine.stop()
      await sleep(900) // the bookkeeping save
      await goOnline(B)
      await B.restart()
      await until('A to get the change', () => A.store.getState().recipes.r_a1?.notes === 'made offline, then the app closed')
    }, T)

    it('resumes after a restart reading only what changed', async () => {
      await A.engine.settled()
      await B.engine.settled()
      B.engine.stop()
      await sleep(100)
      A.store.getState().updateRecipe('r_a1', { title: 'Changed while B was closed' })
      await A.engine.settled()
      await B.restart()
      await until('B to catch up', () => B.title('r_a1') === 'Changed while B was closed')
      await B.engine.settled()
      expect(B.engine.stats.docsApplied).toBe(1)
      expect(B.engine.stats.docsWritten).toBe(0)
    }, T)

    it('ends with both devices holding the same data', async () => {
      await A.engine.settled()
      await B.engine.settled()
      const pick = (d: Device) => {
        const s = d.store.getState()
        return { recipes: s.recipes, collections: s.collections, plan: s.plan, groceries: s.groceries, units: s.settings.units }
      }
      expect(JSON.parse(JSON.stringify(pick(A)))).toEqual(JSON.parse(JSON.stringify(pick(B))))
    }, T)
  })

  describe('joining an account that already has data', () => {
    let A: Device
    let email: string

    beforeAll(async () => {
      email = newEmail()
      A = await device('A2', email, userData(), true)
      await A.engine.start()
      await A.engine.choose('merge')
      await A.engine.settled()
    }, T)

    it('merges a phone’s own recipes into the account when asked to', async () => {
      const C = await device('C', email, { ...userData(), recipes: { r_c: recipe('r_c', { title: 'From C' }) }, collections: {}, plan: [], groceries: [] })
      await C.engine.start()
      expect(C.engine.snapshot.phase).toBe('choose')
      expect(C.engine.snapshot.join?.fresh.recipes).toBe(1)
      await C.engine.choose('merge')
      await until('both to hold all three recipes', () =>
        ['r_a1', 'r_a2', 'r_c'].every((id) => A.store.getState().recipes[id] && C.store.getState().recipes[id]),
      )
      expect(C.store.getState().settings.aiKey).toBe('sk-ant-device-a') // C's own key (same fixture), never synced
    }, T)

    it('takes the account’s data instead when asked to, pushing nothing', async () => {
      const D = await device('D', email, { ...userData(), recipes: { r_d: recipe('r_d', { title: 'Only on D' }) }, collections: {}, plan: [], groceries: [] })
      await D.engine.start()
      expect(D.engine.snapshot.phase).toBe('choose')
      await D.engine.choose('account')
      await D.engine.settled()
      expect(D.store.getState().recipes.r_d).toBeUndefined()
      expect(Object.keys(D.store.getState().recipes).sort()).toEqual(['r_a1', 'r_a2', 'r_c'])
      expect(D.engine.stats.docsWritten).toBe(0)
      await sleep(300)
      expect(A.store.getState().recipes.r_d).toBeUndefined()
    }, T)
  })
})
