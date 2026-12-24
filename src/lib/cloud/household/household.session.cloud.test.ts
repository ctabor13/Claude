// @vitest-environment node
// A household on the shared kitchen device, end to end against the Auth + Firestore emulators: the real session
// (../session), household module (./index), sync engines and store. Chris starts a household there; Karen, invited,
// joins from her phone; once she's added beside him on the device, switching between them shows the very same plan
// and list. When Karen leaves on her phone (keeping a copy), the device takes her account's copy; when Chris is taken
// out with no copy kept anywhere, the device keeps one for him.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Firestore } from 'firebase/firestore'
import type { GroceryItem, PlanEntry } from '../../../types'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const PASSWORD = 'correct-horse-battery-1'
const T = 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, fn: () => boolean | Promise<boolean>, ms = 25_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(40)
  }
  throw new Error('timed out waiting for ' + what)
}

const line = (id: string, name: string, by?: string): GroceryItem => ({
  id, name, quantity: null, unit: null, aisle: 'produce', checked: false, sources: [], manual: true, order: 0, createdAt: 1, ...(by ? { by } : {}),
})
const meal = (id: string, note: string): PlanEntry => ({ id, date: '2026-12-30', slot: 'dinner', recipeId: null, note, order: 0 })

describe.skipIf(!RUN)('a household on a shared kitchen device (emulators)', () => {
  const tag = Date.now().toString(36).slice(-6)
  const chrisEmail = `hchris${tag}@example.com`
  const karenEmail = `hkaren${tag}@example.com`
  let chris = ''
  let karen = ''
  let hid = ''

  let useData: typeof import('../../../store/data').useData
  let useAuth: typeof import('../auth').useAuth
  let useSync: typeof import('../syncStatus').useSync
  let hh: typeof import('./index')
  let accounts: typeof import('../accounts')
  let persist: typeof import('../../persist')
  let api: typeof import('./api')
  let core: typeof import('../core')
  let fs: typeof import('firebase/firestore')
  /** each person's phone, as a plain Firestore client */
  let chrisPhone: Firestore
  let karenPhone: Firestore
  let stopHousehold: () => void = () => {}

  beforeAll(async () => {
    vi.stubEnv('VITE_FIREBASE_EMULATOR', '1')
    vi.resetModules()
    fs = await import('firebase/firestore')
    const auth = await import('firebase/auth')
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const make = (n: string) => createFirebase(DEMO_CONFIG, { name: n + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    const c = make('chris-phone')
    chris = (await auth.createUserWithEmailAndPassword(c.auth, chrisEmail, PASSWORD)).user.uid
    chrisPhone = c.db
    const k = make('karen-phone')
    karen = (await auth.createUserWithEmailAndPassword(k.auth, karenEmail, PASSWORD)).user.uid
    karenPhone = k.db
    core = await import('../core')
    api = await import('./api')
    // Karen already has a plan and list of her own in her account.
    const b = fs.writeBatch(karenPhone)
    b.set(fs.doc(karenPhone, 'users', karen, 'groceries', 'g_k1'), { ...core.encode(line('g_k1', 'eggs'), 5000), syncedAt: fs.serverTimestamp() })
    b.set(fs.doc(karenPhone, 'users', karen, 'plan', 'p_k1'), { ...core.encode(meal('p_k1', 'Karen’s pizza night'), 5000), syncedAt: fs.serverTimestamp() })
    await b.commit()

    // The kitchen device, signed out, with a plan and list of its own.
    ;({ useData } = await import('../../../store/data'))
    ;({ useAuth } = await import('../auth'))
    ;({ useSync } = await import('../syncStatus'))
    hh = await import('./index')
    accounts = await import('../accounts')
    persist = await import('../../persist')
    stopHousehold = hh.initHousehold()
    await useData.getState().hydrate()
    const st0 = useData.getState()
    st0.replaceAll({ version: 1, recipes: {}, collections: {}, plan: [meal('p_c1', 'Chris’s chili')], groceries: [line('g_c1', 'onions')], settings: st0.settings })
  }, T)

  afterAll(async () => {
    stopHousehold()
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
    vi.unstubAllEnvs()
  })

  const settled = async () => {
    await sleep(1200)
    await until('sync to settle', () => {
      const s = useSync.getState()
      const h = hh.useHousehold.getState().sync
      return s.phase === 'running' && s.status === 'synced' && s.pending === 0 && (!h || (h.phase === 'running' && h.status === 'synced' && h.pending === 0))
    })
  }
  const names = () => useData.getState().groceries.map((g) => g.name).sort()
  async function cloudNames(db: Firestore, ...path: string[]) {
    const snap = await fs.getDocs(fs.collection(db, path[0], ...path.slice(1)))
    return snap.docs.filter((d) => d.data().deleted !== true).map((d) => (d.data().data as GroceryItem).name).sort()
  }

  it('Chris signs in and starts a household: his plan and list become its; his own copy stays in his account', async () => {
    await useAuth.getState().signInWithEmail(chrisEmail, PASSWORD)
    await until('the first-sync question', () => useSync.getState().phase === 'choose')
    await useSync.getState().choose('merge')
    await settled()
    expect(await cloudNames(chrisPhone, 'users', chris, 'groceries')).toEqual(['onions'])
    hid = await hh.household.create('The Tabors')
    expect(useData.getState().shared).toBe(`hh:${hid}`)
    await settled()
    expect(await cloudNames(chrisPhone, 'households', hid, 'groceries')).toEqual(['onions'])
    // what he adds now goes to the household, marked as his, and never to his own account
    useData.getState().addGroceryText('limes')
    await settled()
    expect(await cloudNames(chrisPhone, 'households', hid, 'groceries')).toEqual(['limes', 'onions'])
    expect(await cloudNames(chrisPhone, 'users', chris, 'groceries')).toEqual(['onions'])
    expect(useData.getState().groceries.find((g) => g.name === 'limes')?.by).toBe(chris)
    // an earlier copy of the plan and list was kept first
    const safety = await import('../../safety')
    const copies = await safety.listSnapshots(chris)
    expect(copies.some((m) => m.reason === 'household' && m.items === 1)).toBe(true)
  }, T)

  it('Karen is invited and joins from her phone; her line arrives on the device live', async () => {
    await hh.household.invite([karen])
    await api.acceptInvite(karenPhone, { id: `${hid}_${karen}`, hid }, karen)
    await fs.setDoc(fs.doc(karenPhone, 'households', hid, 'groceries', 'g_k9'), { ...core.encode(line('g_k9', 'bread', karen), Date.now()), syncedAt: fs.serverTimestamp() })
    await until('Karen’s bread on the device', () => names().includes('bread'))
    await until('Karen in the household', () => hh.useHousehold.getState().household?.members.length === 2)
  }, T)

  it('adds Karen beside Chris: the same plan and list, nothing asked', async () => {
    await useAuth.getState().signInWithEmail(karenEmail, PASSWORD)
    await until('Karen in the household on the device', () => useData.getState().shared === `hh:${hid}` && useAuth.getState().user?.uid === karen)
    await settled()
    expect(names()).toEqual(['bread', 'limes', 'onions'])
    // her own plan and list wait in her account, untouched
    expect(await cloudNames(karenPhone, 'users', karen, 'groceries')).toEqual(['eggs'])
  }, T)

  it('switching between them shows the very same plan and list, at once', async () => {
    const before = useData.getState()
    await accounts.switchAccount(chris)
    expect(useAuth.getState().user?.uid).toBe(chris)
    expect(useData.getState().groceries).toBe(before.groceries)
    expect(useData.getState().plan).toBe(before.plan)
    await settled()
    // a tick made as Chris, then switching to Karen: still there, and in the household
    const bread = useData.getState().groceries.find((g) => g.name === 'bread')!
    useData.getState().toggleGrocery(bread.id)
    await accounts.switchAccount(karen)
    expect(useData.getState().groceries.find((g) => g.name === 'bread')?.checked).toBe(true)
    await settled()
    const doc = await fs.getDoc(fs.doc(karenPhone, 'households', hid, 'groceries', bread.id))
    expect(doc.data()?.data?.checked).toBe(true)
  }, T)

  it('Karen leaves on her phone (keeping a copy there): the device takes her account’s copy', async () => {
    await accounts.switchAccount(chris)
    await settled()
    // her phone: out of the household, the copy noted, the copy in her account
    await api.leaveHousehold(karenPhone, hid, karen)
    await api.markCopied(karenPhone, karen, hid)
    const b = fs.writeBatch(karenPhone)
    for (const g of [line('g_x1', 'bread'), line('g_x2', 'limes'), line('g_x3', 'onions')]) {
      b.set(fs.doc(karenPhone, 'users', karen, 'groceries', g.id), { ...core.encode(g, Date.now()), syncedAt: fs.serverTimestamp() })
    }
    b.set(fs.doc(karenPhone, 'users', karen, 'groceries', 'g_k1'), { ...core.encode(null, Date.now()), syncedAt: fs.serverTimestamp() })
    await b.commit()
    await until('Chris to see her gone', () => hh.useHousehold.getState().household?.members.length === 1)
    await accounts.switchAccount(karen)
    await until('the device to take her account’s copy', () => useData.getState().shared === null && names().join() === 'bread,limes,onions', 30_000)
    await settled()
    expect(hh.readHousehold(karen)).toBeNull()
    // nothing was pushed over her account's copy
    expect(await cloudNames(karenPhone, 'users', karen, 'groceries')).toEqual(['bread', 'limes', 'onions'])
  }, T)

  it('Chris leaves on his phone without a copy kept: the device keeps one for him, in his account', async () => {
    await accounts.switchAccount(chris)
    await settled()
    useData.getState().addGroceryText('cumin')
    await settled()
    await api.leaveHousehold(chrisPhone, hid, chris)
    await until('the device to see Chris out', () => useData.getState().shared === null, 30_000)
    await settled()
    expect(names()).toEqual(['bread', 'cumin', 'limes', 'onions'])
    expect(await cloudNames(chrisPhone, 'users', chris, 'groceries')).toEqual(['bread', 'cumin', 'limes', 'onions'])
    expect(await api.copiedFrom(chrisPhone, chris)).toBe(hid)
    // and the household is gone (he was the last one)
    expect(['refused', null]).toContain(await api.getHousehold(chrisPhone, hid).catch(() => 'refused'))
    expect(await persist.load(`hh:${hid}`)).toBeTruthy()
  }, T)
})
