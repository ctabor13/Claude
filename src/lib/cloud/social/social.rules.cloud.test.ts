// @vitest-environment node
// Security rules for sharing, comments, messages and blocks (firestore.rules, "Shared features") against the
// Firestore emulator. Every allow, and the denies around it, including people reaching into others' data.
// Run with `npm run test:cloud`; skipped by the plain `npm test`, which has no emulator.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import type { Firestore } from 'firebase/firestore'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST

describe.skipIf(!RUN)('firestore.rules: shared features', () => {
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

  // ---- The writes the app makes (src/lib/cloud/social/api.ts), with knobs to break each part ----

  const recipe = { title: 'Lemon tart', servings: 6, ingredients: [{ id: 'i1', raw: '3 lemons', quantity: 3, unit: null, name: 'lemons' }], steps: [], tags: [] }

  const shareDoc = (from: string, to: string, recipeId = 'r1', extra: Record<string, unknown> = {}) => ({
    from, to, recipeId, threadId: `${from}_${recipeId}`, title: 'Lemon tart', recipe, image: 'cover:tart', imageColor: '#f2c879',
    thumb: null, hasPhoto: false, note: null, createdAt: now(), savedAt: null, ...extra,
  })

  const chatWrite = (from: string, to: string, kind = 'text', text = 'hi', extra: Record<string, unknown> = {}) => ({
    members: pair(from, to), lastAt: now(), lastFrom: from, lastText: text.slice(0, 140), lastKind: kind, lastRead: { [from]: now() }, ...extra,
  })

  /** Sends a recipe the way the app does: thread (+recipient), share, photo, chat, recipe card. One batch. */
  function sendRecipe(
    db: Firestore,
    from: string,
    to: string,
    o: { recipeId?: string; share?: Record<string, unknown>; photo?: Record<string, unknown> | null; thread?: Record<string, unknown>; message?: Record<string, unknown>; members?: unknown; skipThread?: boolean } = {},
  ) {
    const recipeId = o.recipeId ?? 'r1'
    const b = fs.writeBatch(db)
    if (!o.skipThread) {
      b.set(
        fs.doc(db, 'threads', `${from}_${recipeId}`),
        { owner: from, recipeId, title: 'Lemon tart', members: o.members ?? fs.arrayUnion(from, to), updatedAt: now(), ...o.thread },
        { merge: true },
      )
    }
    const share = fs.doc(fs.collection(db, 'shares'))
    b.set(share, shareDoc(from, to, recipeId, o.share))
    if (o.photo !== null) b.set(fs.doc(share, 'photo', 'main'), { data: 'AAAA', type: 'image/jpeg', w: 10, h: 10, ...o.photo })
    const chat = fs.doc(db, 'chats', chatId(from, to))
    b.set(chat, chatWrite(from, to, 'recipe', 'Shared a recipe: Lemon tart'), { merge: true })
    b.set(fs.doc(fs.collection(chat, 'messages')), {
      from, kind: 'recipe', text: '', at: now(), share: { id: share.id, title: 'Lemon tart', image: null, thumb: null }, ...o.message,
    })
    return { commit: () => b.commit(), shareId: share.id }
  }

  /** A text message: the chat's last* fields and the message, in one batch. */
  function sendText(db: Firestore, from: string, to: string, text = 'hi', o: { chat?: Record<string, unknown>; message?: Record<string, unknown>; skipChat?: boolean; id?: string } = {}) {
    const b = fs.writeBatch(db)
    const chat = fs.doc(db, 'chats', o.id ?? chatId(from, to))
    if (!o.skipChat) b.set(chat, chatWrite(from, to, 'text', text, o.chat), { merge: true })
    b.set(fs.doc(fs.collection(chat, 'messages')), { from, kind: 'text', text, at: now(), ...o.message })
    return b.commit()
  }

  const block = (owner: string, other: string) => fs.setDoc(fs.doc(as(owner), 'blocks', owner, 'users', other), { at: now() })
  const unblock = (owner: string, other: string) => fs.deleteDoc(fs.doc(as(owner), 'blocks', owner, 'users', other))
  const seed = (fn: (db: Firestore) => Promise<unknown>) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await fn(ctx.firestore() as unknown as Firestore)
    })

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
  describe('blocks', () => {
    it('are private to the person blocking', async () => {
      await ok(block('ana', 'ben'))
      await ok(fs.getDoc(fs.doc(as('ana'), 'blocks/ana/users/ben')))
      await ok(fs.getDocs(fs.collection(as('ana'), 'blocks/ana/users')))
      // the blocked person (and anyone else) can't see, add or remove them
      await no(fs.getDoc(fs.doc(as('ben'), 'blocks/ana/users/ben')))
      await no(fs.getDocs(fs.collection(as('ben'), 'blocks/ana/users')))
      await no(fs.deleteDoc(fs.doc(as('ben'), 'blocks/ana/users/ben')))
      await no(fs.setDoc(fs.doc(as('ben'), 'blocks/ana/users/cat'), { at: now() }))
      await no(fs.getDoc(fs.doc(as(null), 'blocks/ana/users/ben')))
      await ok(unblock('ana', 'ben'))
    })

    it('must be well formed, server-stamped and never edited', async () => {
      await no(fs.setDoc(fs.doc(as('ana'), 'blocks/ana/users/ana'), { at: now() }))
      await no(fs.setDoc(fs.doc(as('ana'), 'blocks/ana/users/ben'), { at: past() }))
      await no(fs.setDoc(fs.doc(as('ana'), 'blocks/ana/users/ben'), { at: now(), why: 'rude' }))
      await ok(block('ana', 'ben'))
      await no(fs.setDoc(fs.doc(as('ana'), 'blocks/ana/users/ben'), { at: now() }))
      await no(fs.setDoc(fs.doc(as('ana'), 'blocks/ana'), { all: true }))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('friends', () => {
    const friend = (extra: Record<string, unknown> = {}) => ({ handle: 'ben.bakes', displayName: 'Ben', addedAt: now(), ...extra })
    const ref = (as_: string | null, path = 'users/ana/friends/ben') => fs.doc(as(as_), path)

    it('are a private list: the owner adds, reads, lists and removes', async () => {
      await ok(fs.setDoc(ref('ana'), friend()))
      await ok(fs.getDoc(ref('ana')))
      await ok(fs.getDocs(fs.collection(as('ana'), 'users/ana/friends')))
      // re-adding (or refreshing the name) keeps or restamps the date
      await ok(fs.setDoc(ref('ana'), friend({ displayName: 'Ben B' })))
      await ok(fs.updateDoc(ref('ana'), { handle: 'ben.b' }))
      await ok(fs.deleteDoc(ref('ana')))
      // no handle (yet) is fine too
      await ok(fs.setDoc(ref('ana', 'users/ana/friends/cat'), friend({ handle: null, displayName: null })))
    })

    it('are invisible and untouchable to everyone else, the friend included', async () => {
      await ok(fs.setDoc(ref('ana'), friend()))
      await no(fs.getDoc(ref('ben')))
      await no(fs.getDocs(fs.collection(as('ben'), 'users/ana/friends')))
      await no(fs.getDocs(fs.collectionGroup(as('ben'), 'friends')))
      await no(fs.setDoc(ref('ben', 'users/ana/friends/eve'), friend()))
      await no(fs.updateDoc(ref('ben'), { displayName: 'x' }))
      await no(fs.deleteDoc(ref('ben')))
      await no(fs.getDoc(ref(null)))
      await no(fs.setDoc(ref(null, 'users/ana/friends/eve'), friend()))
    })

    it('must be well formed, server-stamped, and not yourself', async () => {
      await no(fs.setDoc(ref('ana', 'users/ana/friends/ana'), friend()))
      await no(fs.setDoc(ref('ana'), friend({ addedAt: past() })))
      await no(fs.setDoc(ref('ana'), friend({ handle: 'Not A Handle' })))
      await no(fs.setDoc(ref('ana'), friend({ displayName: 'x'.repeat(81) })))
      await no(fs.setDoc(ref('ana'), friend({ email: 'ben@example.com' })))
      await ok(fs.setDoc(ref('ana'), friend()))
      await no(fs.updateDoc(ref('ana'), { addedAt: past() }))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('profiles: the showcase', () => {
    // Ana's favourites and ratings, as her app publishes them (src/lib/cloud/social/showcase.ts).
    const entry = (extra: Record<string, unknown> = {}) => ({
      title: 'Lemon tart', image: 'cover:tart', imageColor: '#f2c879', thumb: null, favorite: true, rating: 4, updatedAt: 1700000000000, recipe, ...extra,
    })
    const ref = (as_: string | null, path = 'profiles/ana/showcase/r1') => fs.doc(as(as_), path)
    const list = (as_: string | null, owner = 'ana') =>
      fs.getDocs(fs.query(fs.collection(as(as_), 'profiles', owner, 'showcase'), fs.orderBy('updatedAt', 'desc'), fs.limit(120)))
    const addFriend = (owner: string, friendUid: string) =>
      fs.setDoc(fs.doc(as(owner), 'users', owner, 'friends', friendUid), { handle: null, displayName: null, addedAt: now() })

    beforeEach(async () => {
      await ok(fs.setDoc(ref('ana'), entry()))
    })

    it('is written, read, listed and removed by its owner', async () => {
      await ok(fs.getDoc(ref('ana')))
      await ok(list('ana'))
      await ok(fs.setDoc(ref('ana'), entry({ favorite: false, rating: 5 })))
      await ok(fs.setDoc(ref('ana', 'profiles/ana/showcase/r2'), entry({ rating: null, thumb: 'data:image/jpeg;base64,' + 'A'.repeat(59_000) })))
      await ok(fs.deleteDoc(ref('ana')))
      // a missing entry reads as missing, not as refused (the app checks the rules this way)
      await ok(fs.getDoc(ref('ana', 'profiles/ana/showcase/gone')))
    })

    it('is read by the friends the owner added, and nobody else', async () => {
      // Ben hasn't been added: refused, whether he asks for one entry or the list
      await no(fs.getDoc(ref('ben')))
      await no(list('ben'))
      // Ben adding Ana opens nothing: it's Ana's list that counts
      await ok(addFriend('ben', 'ana'))
      await no(list('ben'))
      await ok(addFriend('ana', 'ben'))
      await ok(fs.getDoc(ref('ben')))
      await ok(list('ben'))
      // still closed to everyone else, and to people signed out
      await no(list('cat'))
      await no(fs.getDoc(ref('cat')))
      await no(list(null))
      await no(fs.getDocs(fs.collectionGroup(as('cat'), 'showcase')))
      // removed from Ana's friends: closed again
      await ok(fs.deleteDoc(fs.doc(as('ana'), 'users/ana/friends/ben')))
      await no(list('ben'))
    })

    it('is closed to a friend the owner has blocked, and opens again when unblocked', async () => {
      await ok(addFriend('ana', 'ben'))
      await ok(block('ana', 'ben'))
      await no(list('ben'))
      await no(fs.getDoc(ref('ben')))
      // a block the other way (Ben blocking Ana) doesn't close Ana's profile to Ben
      await ok(block('ben', 'ana'))
      await ok(unblock('ana', 'ben'))
      await ok(list('ben'))
    })

    it('is written only by its owner, never by friends or strangers', async () => {
      await ok(addFriend('ana', 'ben'))
      await no(fs.setDoc(ref('ben', 'profiles/ana/showcase/r9'), entry()))
      await no(fs.updateDoc(ref('ben'), { rating: 1 }))
      await no(fs.deleteDoc(ref('ben')))
      await no(fs.setDoc(ref('cat', 'profiles/ana/showcase/r9'), entry()))
      await no(fs.setDoc(ref(null, 'profiles/ana/showcase/r9'), entry()))
      // nor anything outside a showcase
      await no(fs.setDoc(fs.doc(as('ana'), 'profiles/ana'), { bio: 'hi' }))
      await no(fs.setDoc(fs.doc(as('ana'), 'profiles/ana/other/x'), entry()))
    })

    it('must be well formed: a favourite or 1 to 5 stars, a snapshot, within the limits', async () => {
      await no(fs.setDoc(ref('ana'), entry({ favorite: false, rating: null })))
      await no(fs.setDoc(ref('ana'), entry({ rating: 0 })))
      await no(fs.setDoc(ref('ana'), entry({ rating: 6 })))
      await no(fs.setDoc(ref('ana'), entry({ rating: '5' })))
      await no(fs.setDoc(ref('ana'), entry({ favorite: 'yes' })))
      await no(fs.setDoc(ref('ana'), entry({ title: '' })))
      await no(fs.setDoc(ref('ana'), entry({ title: 'x'.repeat(201) })))
      await no(fs.setDoc(ref('ana'), entry({ thumb: 'x'.repeat(60_001) })))
      await no(fs.setDoc(ref('ana'), entry({ image: 'x'.repeat(2049) })))
      await no(fs.setDoc(ref('ana'), entry({ recipe: 'a string' })))
      await no(fs.setDoc(ref('ana'), entry({ updatedAt: 'today' })))
      await no(fs.setDoc(ref('ana'), entry({ notes: 'PRIVATE' })))
      await no(fs.setDoc(ref('ana'), entry({ aiKey: 'sk-ant-xyz' })))
      await no(fs.setDoc(ref('ana', 'profiles/ana/showcase/' + 'r'.repeat(129)), entry()))
      await ok(fs.setDoc(ref('ana'), entry({ rating: 4.5, favorite: false, title: 'x'.repeat(200) })))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('comment threads', () => {
    const thread = (owner: string, members: string[], extra: Record<string, unknown> = {}) => ({
      owner, recipeId: 'r1', title: 'Lemon tart', members, updatedAt: now(), ...extra,
    })

    it('are created by the recipe’s owner, alone or with one person', async () => {
      await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana'])))
      await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r2'), { ...thread('ana', ['ana', 'ben']), recipeId: 'r2' }))
    })

    it('can’t be created for someone else, malformed, or with several people at once', async () => {
      const db = as('ana')
      await no(fs.setDoc(fs.doc(db, 'threads/ben_r1'), thread('ana', ['ana'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ben', ['ana', 'ben'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r9'), thread('ana', ['ana'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ana', ['ben'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ana', ['ana', 'ben', 'cat'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ana', ['ana', 'ben', 'ben'])))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ana', ['ana'], { updatedAt: past() })))
      await no(fs.setDoc(fs.doc(db, 'threads/ana_r1'), thread('ana', ['ana'], { secret: 1 })))
      await no(fs.setDoc(fs.doc(as(null), 'threads/ana_r1'), thread('ana', ['ana'])))
    })

    it('never include someone who has blocked the owner', async () => {
      await ok(block('ben', 'ana'))
      await no(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana', 'ben'])))
      await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana'])))
      await no(fs.updateDoc(fs.doc(as('ana'), 'threads/ana_r1'), { members: fs.arrayUnion('ben'), updatedAt: now() }))
      await ok(unblock('ben', 'ana'))
      await ok(fs.updateDoc(fs.doc(as('ana'), 'threads/ana_r1'), { members: fs.arrayUnion('ben'), updatedAt: now() }))
    })

    it('are read by their members only', async () => {
      await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana', 'ben'])))
      await ok(fs.getDoc(fs.doc(as('ana'), 'threads/ana_r1')))
      await ok(fs.getDoc(fs.doc(as('ben'), 'threads/ana_r1')))
      await ok(fs.getDocs(fs.query(fs.collection(as('ben'), 'threads'), fs.where('members', 'array-contains', 'ben'))))
      await no(fs.getDoc(fs.doc(as('cat'), 'threads/ana_r1')))
      await no(fs.getDocs(fs.query(fs.collection(as('cat'), 'threads'), fs.where('members', 'array-contains', 'ben'))))
      await no(fs.getDocs(fs.collection(as('cat'), 'threads')))
      await no(fs.getDoc(fs.doc(as(null), 'threads/ana_r1')))
    })

    it('gain members only from the owner, one at a time; the owner can also remove people', async () => {
      await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana', 'ben'])))
      const up = (uid: string, patch: Record<string, unknown>) => fs.updateDoc(fs.doc(as(uid), 'threads/ana_r1'), { updatedAt: now(), ...patch })
      await ok(up('ana', { members: fs.arrayUnion('cat') }))
      await no(up('ana', { members: fs.arrayUnion('dan', 'eve') }))
      // members can't invite, rename, or take over
      await no(up('ben', { members: fs.arrayUnion('dan') }))
      await no(up('ben', { title: 'Mine' }))
      await no(up('cat', { owner: 'cat' }))
      await no(up('dan', { members: fs.arrayUnion('dan') }))
      // the owner can't change what the thread is about or give it away, or leave it
      await no(up('ana', { recipeId: 'r2' }))
      await no(up('ana', { owner: 'ben' }))
      await no(up('ana', { members: fs.arrayRemove('ana') }))
      await no(up('ana', { title: 'x', updatedAt: past() }))
      await ok(up('ana', { title: 'Lemon tart, v2' }))
      await ok(up('ana', { members: fs.arrayRemove('cat') }))
      await no(fs.getDoc(fs.doc(as('cat'), 'threads/ana_r1')))
      await no(fs.deleteDoc(fs.doc(as('ana'), 'threads/ana_r1')))
    })

    describe('comments', () => {
      const comment = (from: string, text = 'Made it: great, but use less butter', extra: Record<string, unknown> = {}) => ({ from, text, at: now(), ...extra })
      beforeEach(async () => {
        await ok(fs.setDoc(fs.doc(as('ana'), 'threads/ana_r1'), thread('ana', ['ana', 'ben'])))
      })

      it('are written and read by members', async () => {
        await ok(fs.addDoc(fs.collection(as('ben'), 'threads/ana_r1/comments'), comment('ben')))
        await ok(fs.addDoc(fs.collection(as('ana'), 'threads/ana_r1/comments'), comment('ana', 'Good tip!')))
        const list = await ok(fs.getDocs(fs.query(fs.collection(as('ana'), 'threads/ana_r1/comments'), fs.orderBy('at'))))
        if ((list as { size: number }).size !== 2) throw new Error('expected two comments')
      })

      it('are closed to everyone else', async () => {
        await ok(fs.setDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1'), comment('ben')))
        await no(fs.getDoc(fs.doc(as('cat'), 'threads/ana_r1/comments/c1')))
        await no(fs.getDocs(fs.collection(as('cat'), 'threads/ana_r1/comments')))
        await no(fs.addDoc(fs.collection(as('cat'), 'threads/ana_r1/comments'), comment('cat')))
        await no(fs.getDocs(fs.collection(as(null), 'threads/ana_r1/comments')))
        await no(fs.addDoc(fs.collection(as('cat'), 'threads/nope_r1/comments'), comment('cat')))
      })

      it('must be signed by their author, server-stamped, 1 to 1000 characters', async () => {
        const col = fs.collection(as('ben'), 'threads/ana_r1/comments')
        await no(fs.addDoc(col, comment('ana')))
        await no(fs.addDoc(col, comment('ben', '')))
        await no(fs.addDoc(col, comment('ben', 'x'.repeat(1001))))
        await ok(fs.addDoc(col, comment('ben', 'x'.repeat(1000))))
        await no(fs.addDoc(col, comment('ben', 'hi', { at: past() })))
        await no(fs.addDoc(col, comment('ben', 'hi', { likes: 3 })))
      })

      it('are deleted by their author only, and never edited', async () => {
        await ok(fs.setDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1'), comment('ben')))
        await no(fs.updateDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1'), { text: 'edited' }))
        await no(fs.deleteDoc(fs.doc(as('ana'), 'threads/ana_r1/comments/c1')))
        await no(fs.deleteDoc(fs.doc(as('cat'), 'threads/ana_r1/comments/c1')))
        await ok(fs.deleteDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1')))
      })

      it('close to someone the owner removed', async () => {
        await ok(fs.setDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1'), comment('ben')))
        await ok(fs.updateDoc(fs.doc(as('ana'), 'threads/ana_r1'), { members: fs.arrayRemove('ben'), updatedAt: now() }))
        await no(fs.getDoc(fs.doc(as('ben'), 'threads/ana_r1/comments/c1')))
        await no(fs.addDoc(fs.collection(as('ben'), 'threads/ana_r1/comments'), comment('ben')))
      })
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('sharing a recipe', () => {
    it('goes out in one write: thread, share, photo, chat and recipe card', async () => {
      const s = sendRecipe(as('ana'), 'ana', 'ben')
      await ok(s.commit())
      // a second person joins the same thread; sending again to the same person is fine
      await ok(sendRecipe(as('ana'), 'ana', 'cat').commit())
      await ok(sendRecipe(as('ana'), 'ana', 'ben', { photo: null }).commit())
      const t = await fs.getDoc(fs.doc(as('cat'), 'threads/ana_r1'))
      if (JSON.stringify(t.data()?.members) !== '["ana","ben","cat"]') throw new Error('members: ' + JSON.stringify(t.data()?.members))
    })

    it('needs the recipient in the recipe’s thread', async () => {
      await no(sendRecipe(as('ana'), 'ana', 'ben', { skipThread: true }).commit())
      await no(sendRecipe(as('ana'), 'ana', 'ben', { members: ['ana'] }).commit())
    })

    it('is refused when malformed or sent as someone else', async () => {
      const db = as('ana')
      await no(sendRecipe(db, 'ana', 'ana').commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { from: 'cat' } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { threadId: 'cat_r1' } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { createdAt: past() } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { savedAt: now() } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { note: 'x'.repeat(501) } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { thumb: 'x'.repeat(60_001) } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { title: '' } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { recipe: 'a string' } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { share: { aiKey: 'sk-ant-xyz' } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { photo: { data: 'A'.repeat(1_000_001) } }).commit())
      await no(sendRecipe(db, 'ana', 'ben', { photo: { extra: true } }).commit())
      await ok(sendRecipe(db, 'ana', 'ben', { share: { note: 'x'.repeat(500) } }).commit())
      // someone else can't put it in Ana's name, or add people to Ana's thread
      await no(sendRecipe(as('cat'), 'ana', 'ben').commit())
      await no(sendRecipe(as(null), 'ana', 'ben').commit())
    })

    it('is refused when the recipient has blocked the sender', async () => {
      await ok(block('ben', 'ana'))
      await no(sendRecipe(as('ana'), 'ana', 'ben').commit())
      await no(sendRecipe(as('ana'), 'ana', 'ben', { recipeId: 'r2', photo: null }).commit())
      // others still can; and unblocking lets Ana through
      await ok(sendRecipe(as('cat'), 'cat', 'ben').commit())
      await ok(unblock('ben', 'ana'))
      await ok(sendRecipe(as('ana'), 'ana', 'ben').commit())
    })

    describe('once sent', () => {
      let id: string
      beforeEach(async () => {
        const s = sendRecipe(as('ana'), 'ana', 'ben')
        await s.commit()
        id = s.shareId
      })

      it('is read by sender and recipient only', async () => {
        await ok(fs.getDoc(fs.doc(as('ana'), 'shares', id)))
        await ok(fs.getDoc(fs.doc(as('ben'), 'shares', id)))
        await ok(fs.getDocs(fs.query(fs.collection(as('ben'), 'shares'), fs.where('to', '==', 'ben'))))
        await ok(fs.getDocs(fs.query(fs.collection(as('ana'), 'shares'), fs.where('from', '==', 'ana'))))
        await no(fs.getDoc(fs.doc(as('cat'), 'shares', id)))
        await no(fs.getDocs(fs.query(fs.collection(as('cat'), 'shares'), fs.where('to', '==', 'ben'))))
        await no(fs.getDocs(fs.collection(as('cat'), 'shares')))
        await no(fs.getDoc(fs.doc(as(null), 'shares', id)))
      })

      it('lets the recipient mark it saved, and nothing else', async () => {
        await no(fs.updateDoc(fs.doc(as('ana'), 'shares', id), { savedAt: now() }))
        await no(fs.updateDoc(fs.doc(as('cat'), 'shares', id), { savedAt: now() }))
        await no(fs.updateDoc(fs.doc(as('ben'), 'shares', id), { savedAt: past() }))
        await no(fs.updateDoc(fs.doc(as('ben'), 'shares', id), { savedAt: now(), title: 'Ben’s now' }))
        await no(fs.updateDoc(fs.doc(as('ben'), 'shares', id), { to: 'cat' }))
        await ok(fs.updateDoc(fs.doc(as('ben'), 'shares', id), { savedAt: now() }))
      })

      it('carries its photo for sender and recipient only', async () => {
        const photo = (uid: string | null) => fs.doc(as(uid), 'shares', id, 'photo', 'main')
        await ok(fs.getDoc(photo('ana')))
        await ok(fs.getDoc(photo('ben')))
        await no(fs.getDoc(photo('cat')))
        await no(fs.getDoc(photo(null)))
        await no(fs.setDoc(photo('ana'), { data: 'BBBB', type: 'image/jpeg', w: 1, h: 1 }))
        await no(fs.setDoc(fs.doc(as('ben'), 'shares', id, 'photo', 'other'), { data: 'BBBB', type: 'image/jpeg', w: 1, h: 1 }))
        await no(fs.deleteDoc(photo('cat')))
      })

      it('can be removed by either side, photo too', async () => {
        await no(fs.deleteDoc(fs.doc(as('cat'), 'shares', id)))
        const ben = as('ben')
        const b = fs.writeBatch(ben)
        b.delete(fs.doc(ben, 'shares', id, 'photo', 'main'))
        b.delete(fs.doc(ben, 'shares', id))
        await ok(b.commit())
        const s2 = sendRecipe(as('ana'), 'ana', 'ben', { photo: null })
        await s2.commit()
        await ok(fs.deleteDoc(fs.doc(as('ana'), 'shares', s2.shareId)))
      })

      it('only the sender adds a photo, to their own share', async () => {
        const s2 = sendRecipe(as('ana'), 'ana', 'ben', { photo: null })
        await s2.commit()
        await no(fs.setDoc(fs.doc(as('ben'), 'shares', s2.shareId, 'photo', 'main'), { data: 'B', type: 'image/jpeg', w: 1, h: 1 }))
        await ok(fs.setDoc(fs.doc(as('ana'), 'shares', s2.shareId, 'photo', 'main'), { data: 'B', type: 'image/jpeg', w: 1, h: 1 }))
      })
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('chats', () => {
    it('start with a first message from one of their two members', async () => {
      await ok(sendText(as('ana'), 'ana', 'ben', 'hi Ben'))
      await ok(sendText(as('ben'), 'ben', 'ana', 'hi Ana'))
    })

    it('can’t be started malformed or for other people', async () => {
      const db = as('ana')
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { members: ['ben', 'ana'] }, id: 'ben_ana' }))
      await no(sendText(db, 'ana', 'ben', 'hi', { id: 'ana_ben_x' }))
      await no(sendText(as('cat'), 'cat', 'ben', 'hi', { chat: { members: ['ana', 'ben'], lastFrom: 'cat' }, id: 'ana_ben' }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { members: ['ana', 'ben', 'cat'] }, id: 'ana_ben' }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { lastAt: past() } }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { lastFrom: 'ben' } }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { lastRead: { ben: now() } } }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { lastText: 'x'.repeat(201) } }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { lastKind: 'video' } }))
      await no(sendText(db, 'ana', 'ben', 'hi', { chat: { pinned: true } }))
      await no(sendText(as(null), 'ana', 'ben', 'hi'))
    })

    it('are read by their two members only', async () => {
      await ok(sendText(as('ana'), 'ana', 'ben'))
      await ok(fs.getDoc(fs.doc(as('ben'), 'chats/ana_ben')))
      await ok(fs.getDocs(fs.query(fs.collection(as('ben'), 'chats'), fs.where('members', 'array-contains', 'ben'))))
      await ok(fs.getDocs(fs.collection(as('ana'), 'chats/ana_ben/messages')))
      await no(fs.getDoc(fs.doc(as('cat'), 'chats/ana_ben')))
      await no(fs.getDocs(fs.query(fs.collection(as('cat'), 'chats'), fs.where('members', 'array-contains', 'ben'))))
      await no(fs.getDocs(fs.collection(as('cat'), 'chats/ana_ben/messages')))
      await no(fs.getDocs(fs.collection(as(null), 'chats/ana_ben/messages')))
    })

    it('let each member mark only their own read time, as now', async () => {
      await ok(sendText(as('ana'), 'ana', 'ben'))
      const chat = (uid: string) => fs.doc(as(uid), 'chats/ana_ben')
      await ok(fs.updateDoc(chat('ben'), new fs.FieldPath('lastRead', 'ben'), now()))
      await no(fs.updateDoc(chat('ben'), new fs.FieldPath('lastRead', 'ana'), now()))
      await no(fs.updateDoc(chat('ben'), new fs.FieldPath('lastRead', 'ben'), past()))
      await no(fs.updateDoc(chat('cat'), new fs.FieldPath('lastRead', 'cat'), now()))
      await no(fs.updateDoc(chat('ben'), { members: ['ben', 'cat'] }))
      await no(fs.updateDoc(chat('ben'), { lastText: 'edited', lastRead: { ana: now(), ben: now() } }))
      await no(fs.deleteDoc(chat('ana')))
    })

    it('change their last message only with a message going out now, from the person writing', async () => {
      await ok(sendText(as('ana'), 'ana', 'ben'))
      const chat = fs.doc(as('ben'), 'chats/ana_ben')
      await no(fs.updateDoc(chat, { lastText: 'Ana said something else' }))
      await no(fs.updateDoc(chat, { lastText: 'x', lastAt: now(), lastFrom: 'ana' }))
      await no(fs.updateDoc(chat, { lastText: 'x', lastAt: past(), lastFrom: 'ben' }))
      await ok(fs.updateDoc(chat, { lastText: 'x', lastAt: now(), lastFrom: 'ben', lastKind: 'text' }))
    })

    describe('messages', () => {
      beforeEach(async () => {
        await ok(sendText(as('ana'), 'ana', 'ben', 'first'))
      })

      it('go out with the chat’s last message, signed and server-stamped', async () => {
        await ok(sendText(as('ben'), 'ben', 'ana', 'reply'))
        await ok(sendText(as('ana'), 'ana', 'ben', 'x'.repeat(2000)))
        await no(sendText(as('ana'), 'ana', 'ben', 'alone', { skipChat: true }))
        await no(sendText(as('ana'), 'ana', 'ben', 'x'.repeat(2001)))
        await no(sendText(as('ana'), 'ana', 'ben', ''))
        await no(sendText(as('ana'), 'ana', 'ben', 'hi', { message: { from: 'ben' } }))
        await no(sendText(as('ana'), 'ana', 'ben', 'hi', { message: { at: past() } }))
        await no(sendText(as('ana'), 'ana', 'ben', 'hi', { message: { kind: 'video' } }))
        await no(sendText(as('ana'), 'ana', 'ben', 'hi', { message: { reactions: {} } }))
        await no(sendText(as('ana'), 'ana', 'ben', 'hi', { message: { share: { id: 'x', title: 'x', image: null, thumb: null } } }))
      })

      it('can’t be posted into other people’s chats', async () => {
        await no(sendText(as('cat'), 'cat', 'ben', 'hi', { id: 'ana_ben', chat: { members: ['ana', 'ben'] } }))
        await no(sendText(as('cat'), 'cat', 'ben', 'hi', { id: 'ana_ben', skipChat: true }))
      })

      it('are never edited or deleted', async () => {
        const snap = await fs.getDocs(fs.collection(as('ana'), 'chats/ana_ben/messages'))
        const ref = fs.doc(as('ana'), 'chats/ana_ben/messages', snap.docs[0].id)
        await no(fs.updateDoc(ref, { text: 'edited' }))
        await no(fs.deleteDoc(ref))
      })

      it('carry recipe cards only for shares made for this person', async () => {
        // made for Ben: fine (that's the normal send)
        await ok(sendRecipe(as('ana'), 'ana', 'ben').commit())
        // a card pointing at Ana's share for Cat, posted into Ana and Ben's chat
        const forCat = sendRecipe(as('ana'), 'ana', 'cat', { recipeId: 'r2' })
        await forCat.commit()
        const card = (id: string) => ({ kind: 'recipe', text: '', share: { id, title: 'Lemon tart', image: null, thumb: null } })
        await no(sendText(as('ana'), 'ana', 'ben', 'look', { message: card(forCat.shareId), chat: { lastKind: 'recipe' } }))
        // Ben pointing at Ana's share for him (not his own share)
        const forBen = sendRecipe(as('ana'), 'ana', 'ben', { recipeId: 'r3' })
        await forBen.commit()
        await no(sendText(as('ben'), 'ben', 'ana', 'look', { message: card(forBen.shareId), chat: { lastKind: 'recipe' } }))
        await no(sendText(as('ana'), 'ana', 'ben', 'look', { message: card('missing'), chat: { lastKind: 'recipe' } }))
      })
    })

    describe('blocking', () => {
      beforeEach(async () => {
        await ok(sendText(as('ana'), 'ana', 'ben', 'hi'))
        await ok(block('ben', 'ana'))
      })

      it('stops the blocked person’s messages, and new chats from them', async () => {
        await no(sendText(as('ana'), 'ana', 'ben', 'are you there?'))
        await no(sendText(as('ana'), 'ana', 'ben', 'sneaky', { skipChat: true }))
        await no(fs.updateDoc(fs.doc(as('ana'), 'chats/ana_ben'), { lastText: 'x', lastAt: now(), lastFrom: 'ana', lastKind: 'text' }))
        await ok(block('cat', 'dan'))
        await no(sendText(as('dan'), 'dan', 'cat', 'hello'))
      })

      it('is one way, and undone by unblocking', async () => {
        await ok(sendText(as('ben'), 'ben', 'ana', 'I can still write'))
        await ok(fs.updateDoc(fs.doc(as('ana'), 'chats/ana_ben'), new fs.FieldPath('lastRead', 'ana'), now()))
        await ok(unblock('ben', 'ana'))
        await ok(sendText(as('ana'), 'ana', 'ben', 'thanks'))
      })
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  it('leaves nothing readable by people outside: a stranger sees none of it', async () => {
    await seed(async (db) => {
      await fs.setDoc(fs.doc(db, 'threads/ana_r1'), { owner: 'ana', recipeId: 'r1', title: 't', members: ['ana', 'ben'], updatedAt: fs.Timestamp.now() })
    })
    await ok(sendRecipe(as('ana'), 'ana', 'ben').commit())
    const db = as('eve')
    await no(fs.getDocs(fs.collection(db, 'shares')))
    await no(fs.getDocs(fs.collection(db, 'chats')))
    await no(fs.getDocs(fs.collection(db, 'threads')))
    await no(fs.getDocs(fs.collectionGroup(db, 'messages')))
    await no(fs.getDocs(fs.collectionGroup(db, 'comments')))
    await no(fs.getDocs(fs.collectionGroup(db, 'photo')))
  })
})
