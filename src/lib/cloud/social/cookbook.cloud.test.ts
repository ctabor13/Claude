// @vitest-environment node
// Sharing a whole cookbook end to end (./api) against the Auth + Firestore emulators and the real security rules: a
// cookbook of nine recipes (with photos) goes out in batches, arrives as one cookbook with one chat card, is read and
// saved by its recipient, and is taken back by its sender. Run with `npm run test:cloud`; skipped by `npm test`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Recipe } from '../../../types'
import type { Fb } from '../firebase'
import type { Chat, CookbookShare, Message, Share } from './model'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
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

type Person = Fb & { uid: string; handle: string; chats: Chat[]; shares: Share[]; cookbooks: CookbookShare[]; stops: (() => void)[] }

describe.skipIf(!RUN)('sharing a cookbook (emulators)', () => {
  let api: typeof import('./api')
  let model: typeof import('./model')
  let profiles: typeof import('../profiles')
  let persist: typeof import('../../persist')
  let ana: Person
  let ben: Person
  let cat: Person
  const tag = Date.now().toString(36).slice(-5)

  const person = async (name: string): Promise<Person> => {
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const auth = await import('firebase/auth')
    const fb = createFirebase(DEMO_CONFIG, { name: name + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    const { user } = await auth.createUserWithEmailAndPassword(fb.auth, `cb_${name}${tag}@example.com`, 'correct-horse-1')
    await profiles.ensureProfile(fb.db, { uid: user.uid, displayName: name[0].toUpperCase() + name.slice(1), photoURL: null })
    const handle = await profiles.claimHandle(fb.db, user.uid, `cb_${name}_${tag}`)
    const p: Person = { ...fb, uid: user.uid, handle, chats: [], shares: [], cookbooks: [], stops: [] }
    const fail = (e: unknown) => {
      throw e
    }
    p.stops.push(
      api.watchChats(p.db, p.uid, (c) => (p.chats = c), fail),
      api.watchShares(p.db, p.uid, (s) => (p.shares = s), fail),
      api.watchCookbookShares(p.db, p.uid, (c) => (p.cookbooks = c), fail),
    )
    return p
  }

  const recipe = (n: number): Recipe => ({
    id: `r_${n}`,
    title: `Weeknight dish ${n}`,
    servings: 2,
    ingredients: [{ id: 'i1', raw: '1 onion', quantity: 1, unit: null, name: 'onion' }],
    steps: [{ id: 's1', text: 'Cook it.' }],
    tags: [],
    collectionIds: ['c_week'],
    favorite: true,
    rating: 5,
    notes: 'PRIVATE note ' + n,
    timesCooked: 1,
    createdAt: 1,
    updatedAt: 2,
    image: n % 3 === 0 ? 'cover:soup' : 'img:photo' + n,
  })
  const N = 9
  let cookbookId = ''

  beforeAll(async () => {
    api = await import('./api')
    model = await import('./model')
    profiles = await import('../profiles')
    persist = await import('../../persist')
    ana = await person('ana')
    ben = await person('ben')
    cat = await person('cat')
  }, T)

  afterAll(async () => {
    for (const p of [ana, ben, cat]) for (const s of p?.stops ?? []) s()
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  it('goes out in batches and arrives whole: one cookbook, its recipes, one chat card', async () => {
    for (let n = 0; n < N; n++) {
      await persist.save('image:photo' + n, 'data:image/jpeg;base64,' + Buffer.from(`photo-${n}-` + 'x'.repeat(400)).toString('base64'))
    }
    cookbookId = api.newCookbookShareId(ana.db)
    const recipes = Array.from({ length: N }, (_, n) => recipe(n))
    const items = await Promise.all(recipes.map(async (r, pos) => ({ recipe: r, pos, ...(await api.photoFor(r.image)) })))
    const batches = model.planBatches(items.map((it) => (it.photo?.data.length ?? 0) + 2000))
    expect(batches.length).toBe(Math.ceil(N / model.COOKBOOK_BATCH.recipes))
    for (const idx of batches) await api.sendCookbookPart(ana.db, ana.uid, ben.uid, cookbookId, idx.map((k) => items[k])).done

    // Until the cookbook itself is written, Ben has its recipes but no cookbook (and nothing in the chat).
    await until('the recipes to reach Ben', () => ben.shares.filter((s) => s.cookbook === cookbookId).length === N)
    expect(ben.cookbooks).toHaveLength(0)
    expect(ben.shares.filter(model.isLoose)).toHaveLength(0)
    expect(ben.chats).toHaveLength(0)

    await api.finishCookbook(ana.db, ana.uid, ben.uid, cookbookId, {
      name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: N, note: 'Our usuals', covers: ['cover:soup'],
    })
    await until('the cookbook to reach Ben', () => ben.cookbooks.some((c) => c.id === cookbookId))
    const cb = ben.cookbooks.find((c) => c.id === cookbookId)!
    expect(cb).toMatchObject({ from: ana.uid, to: ben.uid, name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: N, note: 'Our usuals', savedAt: null })

    const inIt = model.sharesIn(cb, ben.shares)
    expect(inIt.map((s) => s.pos)).toEqual(Array.from({ length: N }, (_, n) => n))
    expect(inIt.map((s) => s.title)).toEqual(Array.from({ length: N }, (_, n) => `Weeknight dish ${n}`))
    expect(inIt.filter((s) => s.hasPhoto)).toHaveLength(N - Math.ceil(N / 3))
    expect(JSON.stringify(inIt)).not.toContain('PRIVATE')

    // One chat card, one line in the inbox
    await until('the chat', () => !!ben.chats.find((c) => c.other === ana.uid))
    const chat = ben.chats.find((c) => c.other === ana.uid)!
    expect(chat).toMatchObject({ lastKind: 'cookbook', lastFrom: ana.uid, lastText: 'Shared a cookbook: Weeknight · 9 recipes · Our usuals' })
    expect(model.isUnread(chat, ben.uid)).toBe(true)
    const msgs = await new Promise<Message[]>((res) => {
      const stop = api.watchMessages(ben.db, chat.id, 20, (m) => {
        if (m.length && !m.some((x) => x.pending)) {
          stop()
          res(m)
        }
      }, (e) => { throw e })
    })
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({ kind: 'cookbook', text: 'Our usuals', share: null, cookbook: { id: cookbookId, name: 'Weeknight', count: N, covers: ['cover:soup'] } })

    // Both sides read its recipes with one query; nobody else can
    expect((await api.cookbookShareRecipes(ben.db, ben.uid, cb)).length).toBe(N)
    expect((await api.cookbookShareRecipes(ana.db, ana.uid, cb)).length).toBe(N)
    expect(await api.getCookbookShare(cat.db, cookbookId)).toBeNull()
    // (asked as herself, Cat finds none of them; asked as anyone else, she is refused)
    expect(await api.cookbookShareRecipes(cat.db, cat.uid, cb)).toEqual([])
    const fs = await import('firebase/firestore')
    await expect(fs.getDocs(fs.query(fs.collection(cat.db, 'shares'), fs.where('cookbook', '==', cookbookId)))).rejects.toMatchObject({ code: 'permission-denied' })
    expect((await api.cookbooksSentTo(ana.db, ana.uid, ben.uid)).map((c) => c.id)).toEqual([cookbookId])
    // and the photos travel as they do for one recipe
    const withPhoto = inIt.find((s) => s.hasPhoto)!
    expect((await api.getSharePhoto(ben.db, withPhoto.id))?.data.length).toBeGreaterThan(100)
  }, T)

  it('is saved by its recipient: the sender sees it saved', async () => {
    const cb = ben.cookbooks.find((c) => c.id === cookbookId)!
    const ids = model.sharesIn(cb, ben.shares).map((s) => s.id)
    await api.markCookbookSaved(ben.db, cookbookId, ids)
    const seen = await api.getCookbookShare(ana.db, cookbookId)
    expect(typeof seen?.savedAt).toBe('number')
    expect((await api.cookbookShareRecipes(ana.db, ana.uid, cb)).every((s) => typeof s.savedAt === 'number')).toBe(true)
    // the sender can't mark it, the recipient can't take it back
    await expect(api.markCookbookSaved(ana.db, cookbookId, [])).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.removeShares(ben.db, [], cookbookId)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('can’t go to someone who blocked the sender, and leaves nothing behind when refused', async () => {
    const fs = await import('firebase/firestore')
    await fs.setDoc(fs.doc(cat.db, 'blocks', cat.uid, 'users', ana.uid), { at: fs.serverTimestamp() })
    const id = api.newCookbookShareId(ana.db)
    await expect(api.sendCookbookPart(ana.db, ana.uid, cat.uid, id, [{ recipe: recipe(0), pos: 0, photo: null, thumb: null }]).done).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.finishCookbook(ana.db, ana.uid, cat.uid, id, { name: 'Weeknight', color: null, icon: null, count: 1, note: null, covers: [] })).rejects.toMatchObject({
      code: 'permission-denied',
    })
    await sleep(300)
    expect(cat.cookbooks).toHaveLength(0)
    expect(cat.shares).toHaveLength(0)
  }, T)

  it('is taken back by its sender: recipes, photos, the cookbook', async () => {
    const cb = (await api.getCookbookShare(ana.db, cookbookId))!
    const shares = await api.cookbookShareRecipes(ana.db, ana.uid, cb)
    await api.removeShares(ana.db, shares, cookbookId)
    await until('the cookbook to leave Ben’s inbox', () => !ben.cookbooks.some((c) => c.id === cookbookId) && !ben.shares.some((s) => s.cookbook === cookbookId))
    expect(await api.getCookbookShare(ana.db, cookbookId)).toBeNull()
  }, T)
})
