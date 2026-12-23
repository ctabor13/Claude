// @vitest-environment node
// Accounts side by side on one shared device (a kitchen screen), end to end against the Auth + Firestore emulators:
// the real session (./session), sync engine and store. Chris signs in on a device that has its own recipes; Karen is
// added beside him; they switch back and forth. Each one's recipes stay their own, on the device and in the cloud, and
// each sync resumes from its own bookkeeping, never asking how to combine.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Firestore } from 'firebase/firestore'
import type { Recipe } from '../../types'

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

const recipe = (id: string, title: string): Recipe =>
  ({ id, title, servings: 2, ingredients: [], steps: [{ id: id + 's', text: 'Cook.' }], tags: [], collectionIds: [], favorite: false, timesCooked: 0, createdAt: 1000, updatedAt: 2000 }) as Recipe

describe.skipIf(!RUN)('accounts side by side on one device (emulators)', () => {
  const tag = Date.now().toString(36).slice(-6)
  const chrisEmail = `chris${tag}@example.com`
  const karenEmail = `karen${tag}@example.com`
  let chris = ''
  let karen = ''

  // The device under test: the app's own modules.
  let useData: typeof import('../../store/data').useData
  let useAuth: typeof import('./auth').useAuth
  let useSync: typeof import('./syncStatus').useSync
  let useLinks: typeof import('./links').useLinks
  let reg: typeof import('../accounts/registry')
  let accounts: typeof import('./accounts')
  let persist: typeof import('../persist')
  let fs: typeof import('firebase/firestore')
  /** Each person's cloud, read as them from somewhere else (their phone). */
  let chrisCloud: Firestore
  let karenCloud: Firestore
  /** every sync phase the device went through */
  const phases: string[] = []
  let stopLinks: () => void = () => {}
  let stopKeys: () => void = () => {}

  beforeAll(async () => {
    vi.stubEnv('VITE_FIREBASE_EMULATOR', '1')
    vi.resetModules()
    fs = await import('firebase/firestore')
    const auth = await import('firebase/auth')
    const { createFirebase } = await import('./firebase')
    const { DEMO_CONFIG } = await import('./config')
    const make = (n: string) => createFirebase(DEMO_CONFIG, { name: n + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    const c = make('chris-phone')
    chris = (await auth.createUserWithEmailAndPassword(c.auth, chrisEmail, PASSWORD)).user.uid
    chrisCloud = c.db
    const k = make('karen-phone')
    karen = (await auth.createUserWithEmailAndPassword(k.auth, karenEmail, PASSWORD)).user.uid
    karenCloud = k.db
    // Karen already uses Igloo Eats on her phone: two recipes in her account.
    const core = await import('./core')
    const b = fs.writeBatch(karenCloud)
    for (const r of [recipe('k1', 'Karen’s lasagne'), recipe('k2', 'Karen’s pavlova')]) {
      b.set(fs.doc(karenCloud, 'users', karen, 'recipes', r.id), { ...core.encode(r, 5000), syncedAt: fs.serverTimestamp() })
    }
    await b.commit()

    // The kitchen device: signed out, with some recipes of its own.
    ;({ useData } = await import('../../store/data'))
    ;({ useAuth } = await import('./auth'))
    ;({ useSync } = await import('./syncStatus'))
    const links = await import('./links')
    useLinks = links.useLinks
    stopLinks = links.initLinks()
    reg = await import('../accounts/registry')
    accounts = await import('./accounts')
    persist = await import('../persist')
    expect((await import('./config')).cloudEnabled).toBe(true)
    await useData.getState().hydrate()
    const st0 = useData.getState()
    st0.replaceAll({ version: 1, recipes: { c1: recipe('c1', 'Chris’s chili') }, collections: {}, plan: [], groceries: [], settings: { ...st0.settings, aiKey: 'sk-ant-kitchen' } })
    useSync.subscribe((s) => {
      if (phases.at(-1) !== s.phase) phases.push(s.phase)
    })
  }, T)

  afterAll(async () => {
    stopLinks()
    stopKeys()
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
    vi.unstubAllEnvs()
  })

  // A change is picked up after a quiet moment (the engine's debounce), then sent.
  const settled = async () => {
    await sleep(1200)
    await until('sync to settle', () => {
      const s = useSync.getState()
      return s.phase === 'running' && s.status === 'synced' && s.pending === 0
    })
  }
  const ids = () => Object.keys(useData.getState().recipes).sort()
  async function cloudIds(db: Firestore, uid: string) {
    const snap = await fs.getDocs(fs.collection(db, 'users', uid, 'recipes'))
    return snap.docs.filter((d) => d.data().deleted !== true).map((d) => d.id).sort()
  }
  async function tombstones(db: Firestore, uid: string) {
    const snap = await fs.getDocs(fs.collection(db, 'users', uid, 'recipes'))
    return snap.docs.filter((d) => d.data().deleted === true).map((d) => d.id)
  }
  const switchTo = async (uid: string) => {
    phases.length = 0
    await accounts.switchAccount(uid)
  }

  it('the first sign-in takes this device’s own recipes, and asks how they join the account', async () => {
    await useAuth.getState().signInWithEmail(chrisEmail, PASSWORD)
    expect(reg.readRegistry().active).toBe(chris)
    expect(useData.getState().slot).toBe(`data:${chris}`)
    await until('the first-sync question', () => useSync.getState().phase === 'choose')
    await useSync.getState().choose('merge')
    await settled()
    expect(ids()).toEqual(['c1'])
    expect(await cloudIds(chrisCloud, chris)).toEqual(['c1'])
    // the device's own slot went with it
    expect(await persist.load('data')).toBeUndefined()
  }, T)

  it('adds Karen beside Chris: her own recipes from the cloud, nothing merged, nothing asked', async () => {
    phases.length = 0
    await useAuth.getState().signInWithEmail(karenEmail, PASSWORD)
    expect(reg.readRegistry().accounts.map((a) => a.uid)).toEqual([chris, karen])
    expect(reg.readRegistry().active).toBe(karen)
    expect(useData.getState().slot).toBe(`data:${karen}`)
    await until('Karen’s recipes', () => ids().join() === 'k1,k2')
    await settled()
    expect(phases).not.toContain('choose')
    expect(useAuth.getState().user?.uid).toBe(karen)
    // Chris's recipes never went near Karen's account, and his slot is as he left it
    expect(await cloudIds(karenCloud, karen)).toEqual(['k1', 'k2'])
    expect(Object.keys((await persist.load<{ recipes: object }>(`data:${chris}`))!.recipes)).toEqual(['c1'])
    // two sessions side by side, in two Firebase apps; no password kept anywhere
    const apps = reg.readRegistry().accounts.map((a) => a.app)
    expect(new Set(apps).size).toBe(2)
    expect(JSON.stringify(reg.readRegistry())).not.toContain(PASSWORD)
  }, T)

  it('follows the person showing: the links queue is Karen’s, read with her session', async () => {
    await until('Karen’s links', () => useLinks.getState().me === karen && useLinks.getState().ready)
  }, T)

  it('carries the keys this device shares (the Anthropic key, the link proxy) to every account, set or cleared', async () => {
    expect(useData.getState().settings.aiKey).toBe('sk-ant-kitchen')
    useData.getState().setSettings({ aiKey: 'sk-ant-kitchen-2' })
    await switchTo(chris)
    expect(useData.getState().settings.aiKey).toBe('sk-ant-kitchen-2')
    useData.getState().setSettings({ aiKey: undefined })
    await switchTo(karen)
    expect(useData.getState().settings.aiKey).toBeUndefined()
    useData.getState().setSettings({ aiKey: 'sk-ant-kitchen' })
    await settled()
  }, T)

  it('Karen’s edits go to her account only', async () => {
    useData.getState().addRecipe({ title: 'Karen’s tacos' })
    await settled()
    const k = await cloudIds(karenCloud, karen)
    expect(k).toHaveLength(3)
    expect(await cloudIds(chrisCloud, chris)).toEqual(['c1'])
  }, T)

  it('switches to Chris in one tap: his recipes at once, his sync resumed (with what changed meanwhile), no question', async () => {
    // Meanwhile Chris renamed his chili on his phone.
    const core = await import('./core')
    await fs.setDoc(fs.doc(chrisCloud, 'users', chris, 'recipes', 'c1'), { ...core.encode(recipe('c1', 'Chris’s chili, from his phone'), Date.now()), syncedAt: fs.serverTimestamp() })
    await switchTo(chris)
    expect(reg.readRegistry().active).toBe(chris)
    expect(ids()).toEqual(['c1'])
    await until('the change from his phone', () => useData.getState().recipes.c1?.title === 'Chris’s chili, from his phone')
    await settled()
    expect(phases).not.toContain('joining')
    expect(phases).not.toContain('choose')
    expect(useAuth.getState().user?.uid).toBe(chris)
    await until('Chris’s links', () => useLinks.getState().me === chris && useLinks.getState().ready)
    // the curtain said so, and lifts
    expect(accounts.useAccountUI.getState().curtain?.to?.uid ?? chris).toBe(chris)
  }, T)

  it('Chris’s edits go to his account only', async () => {
    useData.getState().addRecipe({ title: 'Chris’s cornbread' })
    useData.getState().updateRecipe('c1', { notes: 'More cumin' })
    await settled()
    expect(await cloudIds(chrisCloud, chris)).toHaveLength(2)
    expect(await cloudIds(karenCloud, karen)).toHaveLength(3)
  }, T)

  it('switches back and forth, quickly, without a single cross-write', async () => {
    const chrisBefore = await cloudIds(chrisCloud, chris)
    const karenBefore = await cloudIds(karenCloud, karen)
    for (const uid of [karen, chris, karen, chris, karen]) {
      await switchTo(uid)
      expect(useData.getState().slot).toBe(`data:${uid}`)
      expect(ids().length).toBe(3 - (uid === chris ? 1 : 0))
    }
    await settled()
    // Karen is showing; one more edit of hers
    useData.getState().addRecipe({ title: 'Karen’s soup' })
    await settled()
    expect(await cloudIds(chrisCloud, chris)).toEqual(chrisBefore)
    expect((await cloudIds(karenCloud, karen)).length).toBe(karenBefore.length + 1)
    expect((await cloudIds(karenCloud, karen)).filter((id) => chrisBefore.includes(id))).toEqual([])
    expect(await tombstones(chrisCloud, chris)).toEqual([])
    expect(await tombstones(karenCloud, karen)).toEqual([])
  }, T)

  it('removes Karen from the device: Chris comes on screen, her recipes leave the device, her account keeps them', async () => {
    const karenCount = (await cloudIds(karenCloud, karen)).length
    await accounts.removeFromDevice(karen)
    expect(reg.readRegistry().accounts.map((a) => a.uid)).toEqual([chris])
    expect(reg.readRegistry().active).toBe(chris)
    expect(useData.getState().slot).toBe(`data:${chris}`)
    expect(await persist.load(`data:${karen}`)).toBeUndefined()
    expect(await persist.load(`cloud:sync:${karen}`)).toBeUndefined()
    await settled()
    expect((await cloudIds(karenCloud, karen)).length).toBe(karenCount)
    expect(await tombstones(karenCloud, karen)).toEqual([])
  }, T)

  it('adds Karen again later: her recipes come back from her account, still nothing asked', async () => {
    phases.length = 0
    await useAuth.getState().signInWithEmail(karenEmail, PASSWORD)
    await until('Karen’s recipes again', () => ids().length === 4)
    await settled()
    expect(phases).not.toContain('choose')
    expect(Object.values(useData.getState().recipes).map((r) => r.title)).not.toContain('Chris’s cornbread')
  }, T)

  it('signing Chris out keeps Karen on the device, and leaves his recipes as the device’s own', async () => {
    await switchTo(chris)
    await settled()
    await useAuth.getState().signOut()
    expect(useAuth.getState().status).toBe('signedOut')
    expect(reg.readRegistry().active).toBeNull()
    expect(reg.readRegistry().accounts.map((a) => a.uid)).toEqual([karen])
    expect(useData.getState().slot).toBe('data')
    expect(ids()).toHaveLength(2)
    expect(await persist.load(`data:${chris}`)).toBeUndefined()
    expect(await persist.load(`cloud:sync:${chris}`)).toBeUndefined()
    // and from signed out, one tap is still enough for Karen
    await switchTo(karen)
    await settled()
    expect(ids()).toHaveLength(4)
    expect(phases).not.toContain('choose')
  }, T)

  it('adding Chris back beside Karen: his recipes from his account; the account keys follow whoever is showing', async () => {
    const keys = await import('./keys')
    stopKeys = keys.initAccountKeys()
    await until('Karen’s account keys', () => keys.useAccountKeys.getState().uid === karen && keys.useAccountKeys.getState().ready)
    phases.length = 0
    await useAuth.getState().signInWithEmail(chrisEmail, PASSWORD)
    await until('Chris’s recipes', () => ids().includes('c1'))
    await settled()
    expect(phases).not.toContain('choose')
    expect(ids()).toHaveLength(2)
    await until('Chris’s account keys, read with his session', () => keys.useAccountKeys.getState().uid === chris && keys.useAccountKeys.getState().ready)
    await switchTo(karen)
    await until('Karen’s again', () => keys.useAccountKeys.getState().uid === karen && keys.useAccountKeys.getState().ready)
    await settled()
    expect(await cloudIds(chrisCloud, chris)).toHaveLength(2)
    expect(await cloudIds(karenCloud, karen)).toHaveLength(4)
  }, T)
})
