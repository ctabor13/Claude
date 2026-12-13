// @vitest-environment node
// Security rules for sharing a whole cookbook (firestore.rules, "Cookbook shares", the tagged shares and the cookbook
// card) against the Firestore emulator: every allow, and the denies around it. Run with `npm run test:cloud`; skipped
// by the plain `npm test`, which has no emulator.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import type { Firestore } from 'firebase/firestore'
import { COOKBOOK_BATCH, LIMITS } from './model'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST

describe.skipIf(!RUN)('firestore.rules: cookbook shares', () => {
  let env: RulesTestEnvironment
  let rut: typeof import('@firebase/rules-unit-testing')
  let fs: typeof import('firebase/firestore')

  const as = (uid: string | null): Firestore =>
    (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore
  const ok = (p: Promise<unknown>) => rut.assertSucceeds(p)
  const no = (p: Promise<unknown>) => rut.assertFails(p)
  const now = () => fs.serverTimestamp()
  const past = () => fs.Timestamp.fromMillis(1000)
  const pair = (a: string, b: string) => (a < b ? [a, b] : [b, a])
  const chatId = (a: string, b: string) => pair(a, b).join('_')

  const recipe = { title: 'Lemon tart', servings: 6, ingredients: [], steps: [], tags: [] }

  // ---- The writes the app makes (api.ts: sendCookbookPart, finishCookbook), with knobs to break each part ----

  /** One batch of a cookbook's recipes, as the app sends them: thread, tagged share and photo for each. */
  function part(db: Firestore, from: string, to: string, cookbook: string, first: number, n: number, o: { share?: Record<string, unknown>; photo?: boolean } = {}) {
    const b = fs.writeBatch(db)
    const ids: string[] = []
    for (let pos = first; pos < first + n; pos++) {
      const recipeId = `r${pos}`
      b.set(fs.doc(db, 'threads', `${from}_${recipeId}`), { owner: from, recipeId, title: 'Lemon tart', members: fs.arrayUnion(from, to), updatedAt: now() }, { merge: true })
      const share = fs.doc(fs.collection(db, 'shares'))
      ids.push(share.id)
      b.set(share, {
        from, to, recipeId, threadId: `${from}_${recipeId}`, title: 'Lemon tart', recipe, image: 'cover:tart', imageColor: '#f2c879',
        thumb: null, hasPhoto: o.photo !== false, note: null, createdAt: now(), savedAt: null, cookbook, pos, ...o.share,
      })
      if (o.photo !== false) b.set(fs.doc(share, 'photo', 'main'), { data: 'AAAA', type: 'image/jpeg', w: 10, h: 10 })
    }
    return { commit: () => b.commit(), ids }
  }

  const cookbookDoc = (from: string, to: string, extra: Record<string, unknown> = {}) => ({
    from, to, name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: 6, note: 'The ones we always make', createdAt: now(), savedAt: null, ...extra,
  })

  /** The last batch: the cookbook document, the chat's last message and the cookbook card. */
  function finish(
    db: Firestore,
    from: string,
    to: string,
    id: string,
    o: { cookbook?: Record<string, unknown>; card?: Record<string, unknown>; message?: Record<string, unknown>; chat?: Record<string, unknown>; skipDoc?: boolean } = {},
  ) {
    const b = fs.writeBatch(db)
    if (!o.skipDoc) b.set(fs.doc(db, 'cookbookShares', id), cookbookDoc(from, to, o.cookbook))
    const chat = fs.doc(db, 'chats', chatId(from, to))
    b.set(chat, { members: pair(from, to), lastAt: now(), lastFrom: from, lastText: 'Shared a cookbook: Weeknight · 6 recipes', lastKind: 'cookbook', lastRead: { [from]: now() }, ...o.chat }, { merge: true })
    b.set(fs.doc(fs.collection(chat, 'messages')), {
      from, kind: 'cookbook', text: 'The ones we always make', at: now(),
      cookbook: { id, name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: 6, covers: ['cover:tart', 'data:image/jpeg;base64,AAAA'], ...o.card },
      ...o.message,
    })
    return b.commit()
  }

  /** A whole cookbook of six recipes, sent as the app does: two batches of recipes, then the cookbook. */
  async function sendCookbook(from: string, to: string, id = 'cb1') {
    const db = as(from)
    const a = part(db, from, to, id, 0, COOKBOOK_BATCH.recipes)
    await a.commit()
    const b = part(db, from, to, id, COOKBOOK_BATCH.recipes, 6 - COOKBOOK_BATCH.recipes)
    await b.commit()
    await finish(db, from, to, id)
    return [...a.ids, ...b.ids]
  }

  const block = (owner: string, other: string) => fs.setDoc(fs.doc(as(owner), 'blocks', owner, 'users', other), { at: now() })

  beforeAll(async () => {
    rut = await import('@firebase/rules-unit-testing')
    fs = await import('firebase/firestore')
    const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
    env = await rut.initializeTestEnvironment({
      projectId: 'demo-igloo',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
    })
  })
  beforeEach(async () => {
    await env.clearFirestore()
  })
  afterAll(async () => {
    await env?.cleanup()
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('sending', () => {
    it('goes out as batches of tagged recipes, then the cookbook, the chat and one card', async () => {
      await ok(sendCookbook('ana', 'ben'))
      // a cookbook of recipes without photos, and to someone else
      const db = as('ana')
      await ok(part(db, 'ana', 'cat', 'cb2', 0, COOKBOOK_BATCH.recipes, { photo: false }).commit())
      await ok(finish(db, 'ana', 'cat', 'cb2', { cookbook: { count: 4 }, card: { count: 4 } }))
      // smart cookbooks travel under their names, with no note and no covers
      await ok(finish(db, 'ana', 'ben', 'cb3', { cookbook: { name: 'Favourites', color: '#ff8fc8', icon: 'Heart', note: null }, card: { name: 'Favourites', covers: [] }, message: { text: '' } }))
    })

    it('tags recipes with a cookbook id and a place within the limits', async () => {
      const db = as('ana')
      await ok(part(db, 'ana', 'ben', 'x'.repeat(128), 0, 1).commit())
      await ok(part(db, 'ana', 'ben', 'cb1', LIMITS.cookbookRecipes - 1, 1).commit())
      await no(part(db, 'ana', 'ben', 'x'.repeat(129), 0, 1).commit())
      await no(part(db, 'ana', 'ben', '', 0, 1).commit())
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { cookbook: 42 } }).commit())
      await no(part(db, 'ana', 'ben', 'cb1', LIMITS.cookbookRecipes, 1).commit())
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { pos: -1 } }).commit())
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { pos: 1.5 } }).commit())
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { pos: '1' } }).commit())
      // the share rules still hold for each recipe
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { from: 'cat' } }).commit())
      await no(part(db, 'ana', 'ben', 'cb1', 0, 1, { share: { thumb: 'x'.repeat(60_001) } }).commit())
    })

    it('is a cookbook only the sender creates, to someone else, well formed', async () => {
      const db = as('ana')
      const make = (extra: Record<string, unknown>, id = 'cb1', who = db) => fs.setDoc(fs.doc(who, 'cookbookShares', id), cookbookDoc('ana', 'ben', extra))
      await no(make({ from: 'cat' }))
      await no(make({ to: 'ana' }))
      await no(make({ to: '' }))
      await no(make({ name: '' }))
      await no(make({ name: 'x'.repeat(LIMITS.cookbookName + 1) }))
      await no(make({ count: 0 }))
      await no(make({ count: LIMITS.cookbookRecipes + 1 }))
      await no(make({ count: 2.5 }))
      await no(make({ count: '6' }))
      await no(make({ note: 'x'.repeat(LIMITS.note + 1) }))
      await no(make({ color: 'x'.repeat(41) }))
      await no(make({ icon: 'x'.repeat(41) }))
      await no(make({ createdAt: past() }))
      await no(make({ savedAt: now() }))
      await no(make({ recipes: ['r1'] }))
      await no(make({}, 'x'.repeat(129)))
      await no(make({}, 'cb1', as('cat')))
      await no(make({}, 'cb1', as(null)))
      await ok(make({ name: 'x'.repeat(LIMITS.cookbookName), note: 'x'.repeat(LIMITS.note), count: LIMITS.cookbookRecipes }))
      await ok(make({ color: null, icon: null, note: null }, 'cb2'))
      // never rewritten once made
      await no(make({ name: 'Weekend' }))
    })

    it('is refused when the recipient has blocked the sender', async () => {
      await block('ben', 'ana')
      const db = as('ana')
      await no(part(db, 'ana', 'ben', 'cb1', 0, 2).commit())
      await no(fs.setDoc(fs.doc(db, 'cookbookShares', 'cb1'), cookbookDoc('ana', 'ben')))
      await no(finish(db, 'ana', 'ben', 'cb1'))
      // others still can, and Ben can still send to Ana
      await ok(sendCookbook('cat', 'ben', 'cb2'))
      await ok(sendCookbook('ben', 'ana', 'cb3'))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('the cookbook card', () => {
    it('points at a cookbook share made for this person in the same write, and says what it says', async () => {
      const db = as('ana')
      // the cookbook document has to be in the write (or there already)
      await no(finish(db, 'ana', 'ben', 'cb1', { skipDoc: true }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { id: 'cb9' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { name: 'Something else' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { count: 99 } }))
      // a cookbook made for Cat can't be carded into Ben's chat
      await ok(finish(db, 'ana', 'cat', 'cbcat'))
      await no(finish(db, 'ana', 'ben', 'cb2', { skipDoc: true, card: { id: 'cbcat' } }))
    })

    it('is well formed: at most three small pictures, nothing else', async () => {
      const db = as('ana')
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { covers: ['a', 'b', 'c', 'd'] } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { covers: ['x'.repeat(LIMITS.cover + 1)] } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { covers: [1] } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { covers: 'cover:tart' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { secret: true } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { card: { count: '6' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { message: { share: { id: 'x', title: 'x', image: null, thumb: null } } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { message: { kind: 'text' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { message: { from: 'cat' } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { message: { text: 'x'.repeat(2001) } }))
      await no(finish(db, 'ana', 'ben', 'cb1', { chat: { lastKind: 'album' } }))
      await ok(finish(db, 'ana', 'ben', 'cb1', { card: { covers: ['x'.repeat(LIMITS.cover), 'cover:a', 'https://example.com/a.jpg'] } }))
    })

    it('can’t ride on a text message or a recipe card', async () => {
      const db = as('ana')
      await ok(finish(db, 'ana', 'ben', 'cb1'))
      const b = fs.writeBatch(db)
      const chat = fs.doc(db, 'chats', chatId('ana', 'ben'))
      b.set(chat, { members: pair('ana', 'ben'), lastAt: now(), lastFrom: 'ana', lastText: 'hi', lastKind: 'text', lastRead: { ana: now() } }, { merge: true })
      b.set(fs.doc(fs.collection(chat, 'messages')), { from: 'ana', kind: 'text', text: 'hi', at: now(), cookbook: { id: 'cb1', name: 'Weeknight', color: null, icon: null, count: 6, covers: [] } })
      await no(b.commit())
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('once sent', () => {
    let shareIds: string[] = []
    beforeEach(async () => {
      shareIds = await sendCookbook('ana', 'ben')
    })

    it('is read by sender and recipient only, its recipes too', async () => {
      await ok(fs.getDoc(fs.doc(as('ana'), 'cookbookShares', 'cb1')))
      await ok(fs.getDoc(fs.doc(as('ben'), 'cookbookShares', 'cb1')))
      await no(fs.getDoc(fs.doc(as('cat'), 'cookbookShares', 'cb1')))
      await no(fs.getDoc(fs.doc(as(null), 'cookbookShares', 'cb1')))
      // the lists the app reads: cookbooks sent to me, cookbooks I sent someone, a cookbook's recipes
      const col = (who: string) => fs.collection(as(who), 'cookbookShares')
      await ok(fs.getDocs(fs.query(col('ben'), fs.where('to', '==', 'ben'))))
      await ok(fs.getDocs(fs.query(col('ana'), fs.where('from', '==', 'ana'), fs.where('to', '==', 'ben'))))
      await no(fs.getDocs(fs.query(col('cat'), fs.where('to', '==', 'ben'))))
      await no(fs.getDocs(col('cat')))
      const shares = (who: string) => fs.collection(as(who), 'shares')
      await ok(fs.getDocs(fs.query(shares('ben'), fs.where('to', '==', 'ben'), fs.where('cookbook', '==', 'cb1'))))
      await ok(fs.getDocs(fs.query(shares('ana'), fs.where('from', '==', 'ana'), fs.where('cookbook', '==', 'cb1'))))
      await no(fs.getDocs(fs.query(shares('cat'), fs.where('cookbook', '==', 'cb1'))))
      await ok(fs.getDoc(fs.doc(as('ben'), 'shares', shareIds[0], 'photo', 'main')))
      await no(fs.getDoc(fs.doc(as('cat'), 'shares', shareIds[0], 'photo', 'main')))
    })

    it('lets the recipient mark it and its recipes saved (one write), and nothing else', async () => {
      const ben = as('ben')
      const b = fs.writeBatch(ben)
      for (const id of shareIds) b.update(fs.doc(ben, 'shares', id), { savedAt: now() })
      b.update(fs.doc(ben, 'cookbookShares', 'cb1'), { savedAt: now() })
      await ok(b.commit())
      // saving again (more recipes since) stamps it again
      await ok(fs.updateDoc(fs.doc(ben, 'cookbookShares', 'cb1'), { savedAt: now() }))
      await no(fs.updateDoc(fs.doc(ben, 'cookbookShares', 'cb1'), { savedAt: past() }))
      await no(fs.updateDoc(fs.doc(ben, 'cookbookShares', 'cb1'), { name: 'Mine now' }))
      await no(fs.updateDoc(fs.doc(ben, 'cookbookShares', 'cb1'), { count: 1, savedAt: now() }))
      await no(fs.updateDoc(fs.doc(ben, 'cookbookShares', 'cb1'), { to: 'cat' }))
      // the sender and strangers can't mark it
      await no(fs.updateDoc(fs.doc(as('ana'), 'cookbookShares', 'cb1'), { savedAt: now() }))
      await no(fs.updateDoc(fs.doc(as('cat'), 'cookbookShares', 'cb1'), { savedAt: now() }))
    })

    it('is taken back by the sender only, recipes and photos in the same write', async () => {
      await no(fs.deleteDoc(fs.doc(as('ben'), 'cookbookShares', 'cb1')))
      await no(fs.deleteDoc(fs.doc(as('cat'), 'cookbookShares', 'cb1')))
      await no(fs.deleteDoc(fs.doc(as(null), 'cookbookShares', 'cb1')))
      const ana = as('ana')
      const b = fs.writeBatch(ana)
      for (const id of shareIds) {
        b.delete(fs.doc(ana, 'shares', id, 'photo', 'main'))
        b.delete(fs.doc(ana, 'shares', id))
      }
      b.delete(fs.doc(ana, 'cookbookShares', 'cb1'))
      await ok(b.commit())
    })
  })
})
