// @vitest-environment node
// Send to phone (./api) against the Auth + Firestore emulators, with the real security rules.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Fb } from '../firebase'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000

describe.skipIf(!RUN)('send to phone (emulators)', () => {
  let api: typeof import('./api')
  let web: Fb & { uid: string }
  let phone: Fb
  let phone2: Fb
  let other: Fb & { uid: string }
  const tag = Date.now().toString(36).slice(-6)

  beforeAll(async () => {
    api = await import('./api')
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const auth = await import('firebase/auth')
    const make = () => createFirebase(DEMO_CONFIG, { name: 'links' + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    web = { ...make(), uid: '' }
    const { user } = await auth.createUserWithEmailAndPassword(web.auth, `links${tag}@example.com`, 'correct-horse-1')
    web.uid = user.uid
    // The same person on two phones.
    phone = make()
    await auth.signInWithEmailAndPassword(phone.auth, `links${tag}@example.com`, 'correct-horse-1')
    phone2 = make()
    await auth.signInWithEmailAndPassword(phone2.auth, `links${tag}@example.com`, 'correct-horse-1')
    other = { ...make(), uid: '' }
    other.uid = (await auth.createUserWithEmailAndPassword(other.auth, `other${tag}@example.com`, 'correct-horse-1')).user.uid
  }, T)

  afterAll(async () => {
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  it('queues a link on the web, one phone claims it, and the web sees it finish', async () => {
    const seen: string[] = []
    const stop = api.watchLinks(web.db, web.uid, (links) => {
      const l = links.find((x) => x.id === 'link_one')
      if (l && seen.at(-1) !== l.status) seen.push(l.status)
    }, () => {})
    await api.queueLink(web.db, web.uid, 'link_one', 'https://airfried.com/homemade-crunchwrap/')
    const [a, b] = await Promise.all([
      api.claimLink(phone.db, web.uid, 'link_one', 'phone-a'),
      api.claimLink(phone2.db, web.uid, 'link_one', 'phone-b'),
    ])
    expect([a, b].filter(Boolean)).toHaveLength(1)
    await api.patchLink(phone.db, web.uid, 'link_one', { status: 'done', recipeId: 'r1', title: 'Crunchwrap' })
    await new Promise((r) => setTimeout(r, 400))
    stop()
    expect(seen[0]).toBe('waiting')
    expect(seen.at(-1)).toBe('done')
  }, T)

  it('keeps links private, and tombstones them instead of deleting', async () => {
    await api.queueLink(web.db, web.uid, 'link_two', 'https://example.com/pie')
    await expect(api.queueLink(other.db, web.uid, 'link_x', 'https://example.com/')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(api.patchLink(other.db, web.uid, 'link_two', { status: 'failed' })).rejects.toMatchObject({ code: 'permission-denied' })
    await api.forgetLink(web.db, web.uid, 'link_two')
    const links = await new Promise<import('./model').QueuedLink[]>((resolve) => {
      const stop = api.watchLinks(web.db, web.uid, (l) => {
        stop()
        resolve(l)
      }, () => {})
    })
    expect(links.find((l) => l.id === 'link_two')?.deleted).toBe(true)
    // Settings live in the same collection and are not links.
    expect(links.every((l) => l.id.startsWith('link_'))).toBe(true)
  }, T)
})
