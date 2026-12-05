// @vitest-environment node
// Profiles end to end (./profileApi) against the Auth + Firestore emulators and the real security rules: Ana
// publishes her favourites and ratings; Ben sees them only once Ana has added him, saves one, and loses sight of
// them when she blocks him. Run with `npm run test:cloud`; skipped by the plain `npm test`, which has no emulator.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Recipe } from '../../../types'
import type { Fb } from '../firebase'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000

type Person = Fb & { uid: string; handle: string }

describe.skipIf(!RUN)('profiles: the showcase and what you sent someone (emulators)', () => {
  let api: typeof import('./api')
  let pro: typeof import('./profileApi')
  let model: typeof import('./model')
  let profiles: typeof import('../profiles')
  let ana: Person
  let ben: Person
  let cat: Person
  const tag = Date.now().toString(36).slice(-5)

  const person = async (name: string): Promise<Person> => {
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const auth = await import('firebase/auth')
    const fb = createFirebase(DEMO_CONFIG, { name: name + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    const { user } = await auth.createUserWithEmailAndPassword(fb.auth, `${name}${tag}@example.com`, 'correct-horse-1')
    await profiles.ensureProfile(fb.db, { uid: user.uid, displayName: name[0].toUpperCase() + name.slice(1), photoURL: null })
    const handle = await profiles.claimHandle(fb.db, user.uid, `${name}_${tag}`)
    return { ...fb, uid: user.uid, handle }
  }

  const recipe = (id: string, extra: Partial<Recipe> = {}): Recipe => ({
    id,
    title: 'Recipe ' + id,
    servings: 4,
    ingredients: [{ id: 'i1', raw: '2 eggs', quantity: 2, unit: null, name: 'eggs' }],
    steps: [{ id: 's1', text: 'Cook.' }],
    tags: [],
    collectionIds: ['c_secret'],
    favorite: false,
    rating: null,
    notes: 'PRIVATE note',
    timesCooked: 0,
    createdAt: 1,
    updatedAt: 100,
    image: 'cover:soup',
    ...extra,
  })

  /** Publishes Ana's box the way the app's publisher does: pick, plan against what's there, write. */
  const publish = async (p: Person, box: Recipe[], prefs = { favorites: true, ratings: true }) => {
    const picks = model.pickShowcase(box, prefs)
    const before = await pro.publishedKeys(p.db, p.uid)
    const plan = model.planShowcase(picks, before)
    await pro.writeShowcase(
      p.db,
      p.uid,
      plan.put.map((id) => ({ id, data: model.showcaseDoc(picks.get(id)!, null) })),
      plan.remove,
    )
    return plan
  }

  beforeAll(async () => {
    api = await import('./api')
    pro = await import('./profileApi')
    model = await import('./model')
    profiles = await import('../profiles')
    ana = await person('ana')
    ben = await person('ben')
    cat = await person('cat')
  }, T)

  afterAll(async () => {
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  const anaBox = () => [
    recipe('soup', { favorite: true, updatedAt: 300 }),
    recipe('tart', { favorite: true, rating: 5, updatedAt: 200 }),
    recipe('stew', { rating: 3, updatedAt: 400 }),
    recipe('plain', { updatedAt: 500 }),
  ]

  it('publishes the owner’s favourites and ratings, writing only what changed', async () => {
    expect(await pro.showcaseRulesLive(ana.db, ana.uid)).toBe(true)
    const first = await publish(ana, anaBox())
    expect(first.put.sort()).toEqual(['soup', 'stew', 'tart'])
    // nothing changed: nothing to write
    expect(await publish(ana, anaBox())).toEqual({ put: [], remove: [] })
    const keys = await pro.publishedKeys(ana.db, ana.uid)
    expect(Object.keys(keys).sort()).toEqual(['soup', 'stew', 'tart'])
  }, T)

  it('is closed to someone the owner hasn’t added, but they can tell the rules are live', async () => {
    await expect(pro.getShowcase(ben.db, ana.uid)).rejects.toMatchObject({ code: 'permission-denied' })
    expect(await pro.showcaseRulesLive(ben.db, ben.uid)).toBe(true)
    // Ben adding Ana opens nothing
    await api.addFriend(ben.db, ben.uid, { uid: ana.uid, handle: ana.handle, displayName: 'Ana' })
    await expect(pro.getShowcase(ben.db, ana.uid)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('shows a friend the owner added the cards, newest first, with stars and hearts, and nothing private', async () => {
    await api.addFriend(ana.db, ana.uid, { uid: ben.uid, handle: ben.handle, displayName: 'Ben' })
    const list = await pro.getShowcase(ben.db, ana.uid)
    expect(list.map((e) => e.id)).toEqual(['stew', 'soup', 'tart'])
    expect(list.find((e) => e.id === 'tart')).toMatchObject({ favorite: true, rating: 5, image: 'cover:soup', title: 'Recipe tart' })
    expect(list.find((e) => e.id === 'stew')).toMatchObject({ favorite: false, rating: 3 })
    const raw = JSON.stringify(list)
    for (const secret of ['PRIVATE', 'c_secret', 'timesCooked']) expect(raw).not.toContain(secret)
    expect(await pro.getShowcaseEntry(ben.db, ana.uid, 'tart')).toMatchObject({ id: 'tart', rating: 5 })
    expect(await pro.getShowcaseEntry(ben.db, ana.uid, 'plain')).toBeNull()
    // Cat still sees nothing
    await expect(pro.getShowcase(cat.db, ana.uid)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('follows the owner: an unfavourited recipe leaves, hidden ratings go', async () => {
    const box = anaBox().map((r) => (r.id === 'soup' ? { ...r, favorite: false, updatedAt: 600 } : r))
    expect(await publish(ana, box)).toEqual({ put: [], remove: ['soup'] })
    expect((await pro.getShowcase(ben.db, ana.uid)).map((e) => e.id)).toEqual(['stew', 'tart'])
    // ratings off: the rated-only recipe goes, the favourite stays without its stars
    const plan = await publish(ana, box, { favorites: true, ratings: false })
    expect(plan.remove).toEqual(['stew'])
    const list = await pro.getShowcase(ben.db, ana.uid)
    expect(list.map((e) => [e.id, e.rating])).toEqual([['tart', null]])
  }, T)

  it('closes to a friend the owner blocks', async () => {
    await api.block(ana.db, ana.uid, ben.uid)
    await expect(pro.getShowcase(ben.db, ana.uid)).rejects.toMatchObject({ code: 'permission-denied' })
    await api.unblock(ana.db, ana.uid, ben.uid)
    expect((await pro.getShowcase(ben.db, ana.uid)).length).toBe(1)
  }, T)

  it('lists the recipes I sent someone, and only those', async () => {
    await api.sendRecipeTo(ben.db, ben.uid, ana.uid, { recipe: recipe('ben1'), note: 'Try it', photo: null, thumb: null })
    await api.sendRecipeTo(ben.db, ben.uid, ana.uid, { recipe: recipe('ben2'), note: null, photo: null, thumb: null })
    await api.sendRecipeTo(ben.db, ben.uid, cat.uid, { recipe: recipe('ben3'), note: null, photo: null, thumb: null })
    const toAna = await pro.sharesSentTo(ben.db, ben.uid, ana.uid)
    expect(toAna.map((s) => s.recipeId).sort()).toEqual(['ben1', 'ben2'])
    expect(toAna.every((s) => s.from === ben.uid && s.to === ana.uid)).toBe(true)
    expect(await pro.sharesSentTo(ana.db, ana.uid, ben.uid)).toEqual([])
    // nobody lists someone else's sent recipes
    await expect(pro.sharesSentTo(cat.db, ben.uid, ana.uid)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('removes everything when the owner clears it', async () => {
    await pro.clearShowcase(ana.db, ana.uid)
    expect(await pro.publishedKeys(ana.db, ana.uid)).toEqual({})
    expect(await pro.getShowcase(ben.db, ana.uid)).toEqual([])
  }, T)
})
