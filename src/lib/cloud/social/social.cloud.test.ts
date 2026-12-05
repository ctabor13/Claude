// @vitest-environment node
// Sharing, comments, messages and blocking end to end (./api) against the Auth + Firestore emulators and the real
// security rules: three people, each with their own Firebase client. Run with `npm run test:cloud`; skipped by the
// plain `npm test`, which has no emulator.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Recipe } from '../../../types'
import type { Fb } from '../firebase'
import type { Chat, Comment, Friend, Message, Share, Thread } from './model'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(what: string, fn: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(40)
  }
  throw new Error('timed out waiting for ' + what)
}

type Person = Fb & {
  uid: string
  handle: string
  chats: Chat[]
  shares: Share[]
  threads: Thread[]
  blocked: string[]
  friends: Friend[]
  stops: (() => void)[]
}

describe.skipIf(!RUN)('sharing, comments and messages (emulators)', () => {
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
    const { user } = await auth.createUserWithEmailAndPassword(fb.auth, `${name}${tag}@example.com`, 'correct-horse-1')
    await profiles.ensureProfile(fb.db, { uid: user.uid, displayName: name[0].toUpperCase() + name.slice(1), photoURL: null })
    const handle = await profiles.claimHandle(fb.db, user.uid, `${name}_${tag}`)
    const p: Person = { ...fb, uid: user.uid, handle, chats: [], shares: [], threads: [], blocked: [], friends: [], stops: [] }
    const fail = (e: unknown) => {
      throw e
    }
    p.stops.push(
      api.watchChats(p.db, p.uid, (c) => (p.chats = c), fail),
      api.watchShares(p.db, p.uid, (s) => (p.shares = s), fail),
      api.watchThreads(p.db, p.uid, (t) => (p.threads = t), fail),
      api.watchBlocks(p.db, p.uid, (b) => (p.blocked = b), fail),
      api.watchFriends(p.db, p.uid, (f) => (p.friends = f), fail),
    )
    return p
  }

  const chatWith = (p: Person, other: Person) => p.chats.find((c) => c.other === other.uid)
  const tart = (): Recipe => ({
    id: 'r_tart',
    title: 'Lemon tart',
    description: 'Sharp and silky.',
    servings: 6,
    ingredients: [{ id: 'i1', raw: '3 lemons', quantity: 3, unit: null, name: 'lemons' }, { id: 'i2', raw: '100 g butter', quantity: 100, unit: 'g', name: 'butter' }],
    steps: [{ id: 's1', text: 'Bake the case.' }, { id: 's2', text: 'Fill and set.' }],
    tags: ['dessert'],
    collectionIds: ['c_secret'],
    favorite: true,
    rating: 4,
    notes: 'PRIVATE: I halve the sugar',
    timesCooked: 2,
    createdAt: 1,
    updatedAt: 2,
    image: 'img:tartphoto',
    imageColor: '#f2c879',
  })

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

  let shareId: string

  it('keeps a private, one-way friends list', async () => {
    const ben_ = await profiles.findByHandle(ana.db, '@' + ben.handle)
    await api.addFriend(ana.db, ana.uid, { uid: ben_!.uid, handle: ben_!.handle, displayName: ben_!.displayName })
    await api.addFriend(ana.db, ana.uid, { uid: cat.uid, handle: cat.handle, displayName: 'Cat' })
    await until('Ana’s friends', () => ana.friends.length === 2)
    expect(ana.friends.find((f) => f.uid === ben.uid)).toMatchObject({ handle: ben.handle, displayName: 'Ben' })
    expect(typeof ana.friends[0].addedAt).toBe('number')
    // one way: Ben's list is untouched, and nobody else can see or change Ana's
    await sleep(200)
    expect(ben.friends).toHaveLength(0)
    const fs = await import('firebase/firestore')
    await expect(fs.getDocs(fs.collection(ben.db, 'users', ana.uid, 'friends'))).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.removeFriend(ben.db, ana.uid, cat.uid)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.addFriend(ana.db, ana.uid, { uid: ana.uid, handle: ana.handle, displayName: 'me' })).rejects.toMatchObject({ code: 'permission-denied' })
    await api.removeFriend(ana.db, ana.uid, cat.uid)
    await until('Cat removed', () => ana.friends.length === 1 && ana.friends[0].uid === ben.uid)
  }, T)

  it('finds a friend by @handle', async () => {
    expect(await profiles.findByHandle(ana.db, '@' + ben.handle)).toMatchObject({ uid: ben.uid, displayName: 'Ben' })
    expect(await profiles.findByHandle(ana.db, '@nobody_' + tag)).toBeNull()
  }, T)

  it('sends a recipe with its photo, without the private bits', async () => {
    const photoUrl = 'data:image/jpeg;base64,' + Buffer.from('jpeg-bytes-' + 'x'.repeat(300)).toString('base64')
    await persist.save('image:tartphoto', photoUrl)
    const { photo, thumb } = await api.photoFor('img:tartphoto')
    expect(photo?.data.length).toBeGreaterThan(100)
    const r = await api.sendRecipeTo(ana.db, ana.uid, ben.uid, { recipe: tart(), note: 'Made this, so good. Less butter is even better!', photo, thumb })
    shareId = r.shareId

    await until('Ben to get it', () => ben.shares.some((s) => s.id === shareId))
    const s = ben.shares.find((x) => x.id === shareId)!
    expect(s).toMatchObject({ from: ana.uid, to: ben.uid, recipeId: 'r_tart', threadId: `${ana.uid}_r_tart`, title: 'Lemon tart', hasPhoto: true, savedAt: null })
    expect(s.note).toContain('Less butter')
    expect(s.recipe.ingredients).toHaveLength(2)
    const raw = JSON.stringify(s)
    for (const secret of ['PRIVATE', 'c_secret', 'rating', 'favorite', 'timesCooked']) expect(raw).not.toContain(secret)

    // Ben is in the recipe's thread; the chat shows a recipe card, unread for Ben
    await until('Ben to join the thread', () => ben.threads.some((t) => t.id === s.threadId))
    expect(ben.threads.find((t) => t.id === s.threadId)?.members.sort()).toEqual([ana.uid, ben.uid].sort())
    await until('the chat to show up for Ben', () => !!chatWith(ben, ana))
    const chat = chatWith(ben, ana)!
    expect(chat).toMatchObject({ lastKind: 'recipe', lastFrom: ana.uid })
    expect(chat.lastText).toContain('Lemon tart')
    expect(model.isUnread(chat, ben.uid)).toBe(true)
    expect(model.isUnread(chatWith(ana, ben)!, ana.uid)).toBe(false)
    expect(await api.unreadCount(ben.db, chat.id, chat.lastRead[ben.uid] ?? null)).toBe(1)

    const msgs = await new Promise<Message[]>((res) => {
      const stop = api.watchMessages(ben.db, chat.id, 20, (m) => {
        if (m.length && !m.some((x) => x.pending)) {
          stop()
          res(m)
        }
      }, (e) => { throw e })
    })
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toMatchObject({ kind: 'recipe', from: ana.uid, share: { id: shareId, title: 'Lemon tart' } })
  }, T)

  it('lets the recipient save a copy, photo included, linked back to the thread', async () => {
    const s = ben.shares.find((x) => x.id === shareId)!
    const photo = await api.getSharePhoto(ben.db, s.id)
    expect(photo?.type).toBe('image/jpeg')
    const ref = await api.storePhoto(photo!)
    expect(ref).toMatch(/^img:/)
    expect(await persist.load('image:' + ref.slice(4))).toBeTruthy()
    const draft = model.draftFromShare(s, ref, { name: 'Ana', handle: ana.handle })
    expect(draft).toMatchObject({ image: ref, origin: { uid: ana.uid, recipeId: 'r_tart', shareId: s.id } })
    expect(draft.notes).toBeUndefined()
    expect(model.threadIdsOf({ id: 'r_copy', origin: draft.origin }, ben.uid)[0]).toBe(s.threadId)
    await api.markSaved(ben.db, s.id)
    const seenByAna = await api.getShare(ana.db, s.id)
    expect(typeof seenByAna?.savedAt).toBe('number')
    // nobody else can read it
    expect(await api.getShare(cat.db, s.id)).toBeNull()
    await expect(api.getSharePhoto(cat.db, s.id)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('keeps one comment thread for everyone the recipe went to', async () => {
    const threadId = `${ana.uid}_r_tart`
    const seen: Record<string, Comment[]> = {}
    const stops = [ana, ben].map((p) => api.watchComments(p.db, threadId, (c) => (seen[p.uid] = c), (e) => { throw e }))
    await api.addComment(ben.db, ben.uid, threadId, 'I made this one and it turned out really good, but with less butter it’s even better').done
    await until('Ana to see Ben’s comment', () => seen[ana.uid]?.some((c) => c.from === ben.uid && !c.pending))
    await api.addComment(ana.db, ana.uid, threadId, 'Good tip, trying that next time').done

    // Cat isn't in it yet; once Ana sends her the recipe too, she reads the whole thread
    await expect(api.addComment(cat.db, cat.uid, threadId, 'hello?').done).rejects.toMatchObject({ code: 'permission-denied' })
    await api.sendRecipeTo(ana.db, ana.uid, cat.uid, { recipe: tart(), note: null, photo: null, thumb: null })
    await until('Cat to join the thread', () => cat.threads.some((t) => t.id === threadId))
    expect(cat.threads.find((t) => t.id === threadId)?.members).toHaveLength(3)
    const catSees = await new Promise<Comment[]>((res) => {
      const stop = api.watchComments(cat.db, threadId, (c) => {
        if (c.length >= 2) {
          stop()
          res(c)
        }
      }, (e) => { throw e })
    })
    expect(catSees.map((c) => c.from)).toEqual([ben.uid, ana.uid])

    // authors delete their own comments, nobody else's
    const bens = seen[ana.uid].find((c) => c.from === ben.uid)!
    await expect(api.deleteComment(ana.db, threadId, bens.id)).rejects.toMatchObject({ code: 'permission-denied' })
    await api.deleteComment(ben.db, threadId, bens.id)
    await until('the comment to go for everyone', () => !seen[ana.uid].some((c) => c.id === bens.id))
    for (const s of stops) s()
  }, T)

  it('chats both ways with unread counts and read marks', async () => {
    const chatId = model.chatIdFor(ana.uid, ben.uid)
    // Ben opens the chat: read
    await api.markRead(ben.db, ben.uid, chatId)
    await until('Ben’s read mark', () => !model.isUnread(chatWith(ben, ana)!, ben.uid))

    await api.sendText(ben.db, ben.uid, ana.uid, 'Thanks! Making it Sunday.').done
    await api.sendText(ben.db, ben.uid, ana.uid, 'Do you blind bake the case?').done
    await until('Ana to have unread', () => !!chatWith(ana, ben) && model.isUnread(chatWith(ana, ben)!, ana.uid) && chatWith(ana, ben)!.lastText.startsWith('Do you'))
    const c = chatWith(ana, ben)!
    expect(c.lastText).toBe('Do you blind bake the case?')
    expect(await api.unreadCount(ana.db, chatId, c.lastRead[ana.uid] ?? null)).toBe(2)

    await api.markRead(ana.db, ana.uid, chatId)
    await until('Ana to have read it', () => !model.isUnread(chatWith(ana, ben)!, ana.uid))
    await api.sendText(ana.db, ana.uid, ben.uid, 'Yes, 15 minutes with beans.').done
    await until('Ben to have unread', () => model.isUnread(chatWith(ben, ana)!, ben.uid))

    const msgs = await new Promise<Message[]>((res) => {
      const stop = api.watchMessages(ana.db, chatId, 50, (m) => {
        if (m.length >= 4 && !m.some((x) => x.pending)) {
          stop()
          res(m)
        }
      }, (e) => { throw e })
    })
    expect(msgs.map((m) => m.text)).toEqual(['Made this, so good. Less butter is even better!', 'Thanks! Making it Sunday.', 'Do you blind bake the case?', 'Yes, 15 minutes with beans.'])
    expect(msgs.map((m) => m.at)).toEqual([...msgs.map((m) => m.at)].sort((a, b) => a - b))

    // Cat can't read it, or write in it
    await expect(api.unreadCount(cat.db, chatId, null)).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.markRead(cat.db, cat.uid, chatId)).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)

  it('blocks: a blocked person can’t message or send recipes; unblocking lets them again', async () => {
    await api.block(ben.db, ben.uid, ana.uid)
    await until('Ben’s block list', () => ben.blocked.includes(ana.uid))
    await expect(api.sendText(ana.db, ana.uid, ben.uid, 'hello?').done).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.sendRecipeTo(ana.db, ana.uid, ben.uid, { recipe: { ...tart(), id: 'r_other' }, note: null, photo: null, thumb: null })).rejects.toMatchObject({
      code: 'permission-denied',
    })
    // Ben's own messages still go out, and Cat is unaffected
    await api.sendText(ben.db, ben.uid, ana.uid, 'Taking a break from chats').done
    await api.sendText(cat.db, cat.uid, ben.uid, 'hi Ben').done
    // the block list is Ben's alone
    await expect(api.unblock(ana.db, ana.uid, ben.uid)).resolves.toBeUndefined() // a no-op on Ana's own (empty) list
    await api.unblock(ben.db, ben.uid, ana.uid)
    await until('the unblock', () => !ben.blocked.includes(ana.uid))
    await api.sendText(ana.db, ana.uid, ben.uid, 'welcome back').done
  }, T)

  it('lets either side remove a share', async () => {
    await api.removeShare(ben.db, { id: shareId, hasPhoto: true })
    await until('the share to leave Ben’s list', () => !ben.shares.some((s) => s.id === shareId))
    expect(await api.getShare(ana.db, shareId)).toBeNull()
  }, T)
})
