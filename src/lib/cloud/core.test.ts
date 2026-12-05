import { describe, expect, it, vi } from 'vitest'

vi.mock('../images', () => ({ deleteImage: vi.fn(async () => {}) }))

import { applyRemotePatch, defaultSettings, type Data } from '../../store/data'
import { buildSeed } from '../../data/load'
import type { GroceryItem, Recipe } from '../../types'
import * as core from './core'
import { configFromGoogleServices } from './config'
import { friendlyMessage, toCloudError } from './errors'
import { handleProblem, isValidHandle, normalizeHandle, suggestHandle } from './handles'

const recipe = (id: string, extra: Partial<Recipe> = {}): Recipe => ({
  id,
  title: 'Recipe ' + id,
  servings: 2,
  ingredients: [],
  steps: [],
  tags: [],
  collectionIds: [],
  favorite: false,
  timesCooked: 0,
  createdAt: 1000,
  updatedAt: 2000,
  ...extra,
})

const grocery = (id: string, extra: Partial<GroceryItem> = {}): GroceryItem => ({
  id,
  name: 'item ' + id,
  quantity: null,
  unit: null,
  aisle: 'other',
  checked: false,
  sources: [],
  manual: true,
  order: 0,
  createdAt: 1,
  ...extra,
})

const data = (over: Partial<Data> = {}): Data => ({
  version: 1,
  recipes: {},
  collections: {},
  plan: [],
  groceries: [],
  settings: { ...defaultSettings },
  ...over,
})

describe('hashing', () => {
  it('ignores key order and undefined fields', () => {
    const a = { x: 1, y: 'two', z: undefined, n: { b: 2, a: 1 } }
    const b = { n: { a: 1, b: 2 }, y: 'two', x: 1 }
    expect(core.entityHash(a)).toBe(core.entityHash(b))
  })

  it('changes when content changes', () => {
    expect(core.entityHash(recipe('a'))).not.toBe(core.entityHash(recipe('a', { title: 'Other' })))
    expect(core.entityHash({ list: [1, 2] })).not.toBe(core.entityHash({ list: [2, 1] }))
  })

  it('clean() drops undefined and non-finite numbers like Firestore would see them', () => {
    expect(core.clean({ a: undefined, b: NaN, c: [1, { d: undefined }], e: null })).toEqual({ b: null, c: [1, {}], e: null })
  })
})

describe('settings', () => {
  it('never carries the AI key', () => {
    const s = core.syncedSettings({ ...defaultSettings, aiKey: 'sk-ant-secret', corsProxy: 'https://p/?url=' })
    expect(s).not.toHaveProperty('aiKey')
    expect(s.corsProxy).toBe('https://p/?url=')
  })

  it('keeps the device key when remote settings are applied', () => {
    const d = data({ settings: { ...defaultSettings, aiKey: 'sk-ant-mine', corsProxy: 'x' } })
    const next = applyRemotePatch(d, { settings: { ...defaultSettings, units: 'metric' } })
    expect(next.settings).toEqual({ ...defaultSettings, units: 'metric', aiKey: 'sk-ant-mine' })
  })
})

describe('detectLocal', () => {
  it('marks new, changed and deleted entities pending, and nothing else', () => {
    const st = core.emptyState('u')
    const d1 = data({ recipes: { a: recipe('a'), b: recipe('b') }, groceries: [grocery('g')] })
    expect(core.detectLocal(st, d1, 100)).toBe(true)
    expect(st.entries.recipes.a).toMatchObject({ t: 100, p: 1 })
    expect(st.entries.groceries.g).toMatchObject({ t: 100, p: 1 })
    expect(st.entries.settings.settings).toMatchObject({ t: 100, p: 1 })
    // as if the server confirmed everything
    for (const k of core.SYNC_KINDS) for (const e of Object.values(st.entries[k])) delete e.p
    expect(core.detectLocal(st, d1, 200)).toBe(false)

    const d2 = data({ recipes: { a: { ...recipe('a'), title: 'New' } }, groceries: [grocery('g')] })
    expect(core.detectLocal(st, d2, 300)).toBe(true)
    expect(st.entries.recipes.a).toMatchObject({ t: 300, p: 1 })
    expect(st.entries.recipes.b).toMatchObject({ t: 300, d: 1, p: 1, h: null })
    expect(st.entries.groceries.g.p).toBeUndefined()
  })

  it('dates a change after the version it replaces, even when the clock is behind', () => {
    const st = core.emptyState('u')
    st.entries.recipes.a = { h: 'old', t: 5000 }
    core.detectLocal(st, data({ recipes: { a: recipe('a') } }), 100)
    expect(st.entries.recipes.a.t).toBe(5001)
  })
})

describe('decide (last writer wins)', () => {
  const r = (t: number, h: string | null = 'h', del = false) => ({ t, h, del })
  it('applies newer remote versions and ignores older ones', () => {
    expect(core.decide(undefined, r(1))).toBe('apply')
    expect(core.decide({ h: 'h', t: 1 }, r(2))).toBe('apply')
    expect(core.decide({ h: 'x', t: 3, p: 1 }, r(2))).toBe('ignore')
  })
  it('recognises our own write coming back', () => {
    expect(core.decide({ h: 'h', t: 2, p: 1 }, r(2))).toBe('ack')
    expect(core.decide({ h: null, t: 2, d: 1 }, r(2, null, true))).toBe('ack')
  })
  it('lets the server win an exact tie with different content', () => {
    expect(core.decide({ h: 'mine', t: 2, p: 1 }, r(2, 'theirs'))).toBe('apply')
  })
  it('applies a newer tombstone', () => {
    expect(core.decide({ h: 'h', t: 1 }, r(2, null, true))).toBe('apply')
  })
})

describe('envelopes', () => {
  it('round-trips an entity', () => {
    const rec = recipe('a', { notes: undefined, rating: null })
    const env = core.encode(rec, 42)
    expect(env).toMatchObject({ deleted: false, updatedAt: 42 })
    expect(env.data).not.toHaveProperty('notes')
    const back = core.decode('recipes', 'a', env)!
    expect(back).toMatchObject({ id: 'a', t: 42, del: false })
    expect(back.h).toBe(core.entityHash(rec))
  })

  it('encodes deletions as tombstones without data', () => {
    expect(core.encode(null, 7)).toEqual({ deleted: true, updatedAt: 7 })
    expect(core.decode('plan', 'p', { deleted: true, updatedAt: 7 })).toMatchObject({ del: true, obj: null, h: null })
  })

  it('skips malformed documents', () => {
    expect(core.decode('recipes', 'a', { data: { title: 'x' } })).toBeNull()
    expect(core.decode('recipes', 'a', { updatedAt: 1, deleted: false })).toBeNull()
  })
})

describe('applyRemotePatch', () => {
  it('puts and deletes by id, keeping list order', () => {
    const d = data({
      recipes: { a: recipe('a'), b: recipe('b') },
      groceries: [grocery('m1'), grocery('r1', { manual: false })],
    })
    const next = applyRemotePatch(d, {
      recipes: { put: [recipe('c')], del: ['a'] },
      groceries: { put: [grocery('m2'), grocery('r2', { manual: false }), { ...grocery('m1'), checked: true }] },
    })
    expect(Object.keys(next.recipes).sort()).toEqual(['b', 'c'])
    expect(next.groceries.map((g) => g.id)).toEqual(['m2', 'm1', 'r1', 'r2'])
    expect(next.groceries[1].checked).toBe(true)
    expect(next.collections).toBe(d.collections)
  })
})

describe('joining an account', () => {
  const seed = () => buildSeed(defaultSettings)

  it('recognises untouched sample recipes', () => {
    expect(core.isSampleOnly(seed())).toBe(true)
    const touched = seed()
    const id = Object.keys(touched.recipes)[0]
    touched.recipes[id] = { ...touched.recipes[id], favorite: true, updatedAt: touched.recipes[id].updatedAt + 1 }
    expect(core.isSampleOnly(touched)).toBe(false)
    expect(core.isSampleOnly({ ...seed(), recipes: { ...seed().recipes, x: recipe('x') } })).toBe(false)
  })

  it('takes the account silently when the phone only has samples', () => {
    const plan = core.planJoin(seed(), data({ recipes: { a: recipe('a') } }))
    expect(plan).toMatchObject({ ask: false, auto: 'account', samplesOnly: true })
  })

  it('asks before putting samples into an empty account', () => {
    const plan = core.planJoin(seed(), data())
    expect(plan).toMatchObject({ ask: true, samplesOnly: true, accountEmpty: true })
  })

  it('asks when the phone has its own recipes', () => {
    const plan = core.planJoin(data({ recipes: { mine: recipe('mine') } }), data({ recipes: { a: recipe('a') } }))
    expect(plan.ask).toBe(true)
    expect(plan.fresh.recipes).toBe(1)
    expect(plan.account.recipes).toBe(1)
  })

  it('does not ask when the phone has nothing new (signing back in)', () => {
    const acct = data({ recipes: { a: recipe('a') } })
    expect(core.planJoin(data({ recipes: { a: recipe('a') } }), acct).ask).toBe(false)
    expect(core.planJoin(data(), acct).ask).toBe(false)
  })

  it('merges with mergeData semantics, or takes the account; the AI key always stays', () => {
    const local = data({
      recipes: { mine: recipe('mine'), both: recipe('both', { title: 'newer', updatedAt: 9000 }) },
      settings: { ...defaultSettings, aiKey: 'sk-ant-k', units: 'us' },
    })
    const account = data({ recipes: { both: recipe('both', { title: 'older', updatedAt: 1 }), theirs: recipe('theirs') } })
    const remoteSettings = { ...defaultSettings, units: 'metric' as const }
    const merged = core.resolveJoin(local, account, remoteSettings, 'merge')
    expect(Object.keys(merged.recipes).sort()).toEqual(['both', 'mine', 'theirs'])
    expect(merged.recipes.both.title).toBe('newer')
    expect(merged.settings).toMatchObject({ units: 'metric', aiKey: 'sk-ant-k' })
    const taken = core.resolveJoin(local, account, null, 'account')
    expect(Object.keys(taken.recipes).sort()).toEqual(['both', 'theirs'])
    expect(taken.settings).toMatchObject({ units: 'us', aiKey: 'sk-ant-k' })
  })

  it('orders an account grocery list the way the phone builds it', () => {
    const list = core.sortGroceries([
      grocery('r2', { manual: false, createdAt: 2 }),
      grocery('m1', { createdAt: 1 }),
      grocery('r1', { manual: false, createdAt: 1 }),
      grocery('m2', { createdAt: 2 }),
    ])
    expect(list.map((g) => g.id)).toEqual(['m2', 'm1', 'r1', 'r2'])
  })
})

describe('handles', () => {
  it('validates and normalises', () => {
    expect(normalizeHandle('  @Ana.Cooks ')).toBe('ana.cooks')
    expect(isValidHandle('ana_cooks.1')).toBe(true)
    expect(isValidHandle('ab')).toBe(false)
    expect(isValidHandle('a'.repeat(21))).toBe(false)
    expect(isValidHandle('ana-cooks')).toBe(false)
    expect(handleProblem('ab')).toMatch(/at least 3/i)
    expect(handleProblem('a-b')).toMatch(/only/i)
  })
  it('suggests something valid from a name or email', () => {
    expect(suggestHandle('Ana María López', null)).toBe('ana.maria.lopez')
    expect(suggestHandle(null, 'chef+x@example.com')).toBe('chefx')
    expect(isValidHandle(suggestHandle('李', null))).toBe(true)
  })
})

describe('config from google-services.json', () => {
  it('maps the Android client to JS SDK options', () => {
    const cfg = configFromGoogleServices({
      project_info: { project_id: 'igloo-123', project_number: '42', storage_bucket: 'igloo-123.firebasestorage.app' },
      client: [
        { client_info: { mobilesdk_app_id: '1:42:android:other', android_client_info: { package_name: 'other.app' } }, api_key: [{ current_key: 'K0' }] },
        { client_info: { mobilesdk_app_id: '1:42:android:abc', android_client_info: { package_name: 'app.mise.recipes' } }, api_key: [{ current_key: 'K1' }] },
      ],
    })
    expect(cfg).toEqual({
      apiKey: 'K1',
      authDomain: 'igloo-123.firebaseapp.com',
      projectId: 'igloo-123',
      messagingSenderId: '42',
      storageBucket: 'igloo-123.firebasestorage.app',
      appId: '1:42:android:abc',
    })
    expect(configFromGoogleServices({})).toBeNull()
    expect(configFromGoogleServices(null)).toBeNull()
  })
})

describe('errors', () => {
  it('never shows raw codes', () => {
    expect(friendlyMessage({ code: 'auth/wrong-password', message: 'Firebase: Error (auth/wrong-password).' })).toMatch(/don’t match/)
    expect(friendlyMessage({ code: 'auth/email-already-in-use' })).toMatch(/already an account/)
    expect(friendlyMessage({ code: 'auth/something-new' })).not.toMatch(/auth\//)
    expect(friendlyMessage({ code: 'permission-denied' })).not.toMatch(/permission-denied/)
  })
  it('stays quiet when someone cancels', () => {
    expect(friendlyMessage({ code: 'auth/popup-closed-by-user' })).toBeNull()
    expect(friendlyMessage(new Error('The user canceled the sign-in flow.'))).toBeNull()
  })
  it('explains a build without the native plugin', () => {
    expect(toCloudError({ code: 'UNIMPLEMENTED', message: '"FirebaseAuthentication" plugin is not implemented on android' }).code).toBe(
      'cloud/google-unavailable',
    )
  })
})
