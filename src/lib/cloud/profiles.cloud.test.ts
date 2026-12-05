// @vitest-environment node
// Profiles and @handles (profiles.ts) against the Auth + Firestore emulators, with the real security rules.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Fb } from './firebase'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000

describe.skipIf(!RUN)('profiles and handles (emulators)', () => {
  let p: typeof import('./profiles')
  let ana: Fb & { uid: string }
  let ben: Fb & { uid: string }
  const tag = Date.now().toString(36).slice(-6)

  const person = async (name: string): Promise<Fb & { uid: string }> => {
    const { createFirebase } = await import('./firebase')
    const { DEMO_CONFIG } = await import('./config')
    const auth = await import('firebase/auth')
    const fb = createFirebase(DEMO_CONFIG, { name: name + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    const { user } = await auth.createUserWithEmailAndPassword(fb.auth, `${name}${tag}@example.com`, 'correct-horse-1')
    return { ...fb, uid: user.uid }
  }

  beforeAll(async () => {
    p = await import('./profiles')
    ana = await person('ana')
    ben = await person('ben')
  }, T)

  afterAll(async () => {
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  it('creates a profile on first sign-in and fills in missing details later', async () => {
    const first = await p.ensureProfile(ana.db, { uid: ana.uid, displayName: null, photoURL: null })
    expect(first).toMatchObject({ uid: ana.uid, displayName: null, handle: null })
    const again = await p.ensureProfile(ana.db, { uid: ana.uid, displayName: 'Ana', photoURL: 'https://example.com/a.png' })
    expect(again).toMatchObject({ displayName: 'Ana', photoURL: 'https://example.com/a.png' })
    const seenByBen = await p.getProfile(ben.db, ana.uid)
    expect(seenByBen).toMatchObject({ displayName: 'Ana', handle: null })
    expect(typeof seenByBen?.createdAt).toBe('number')
  }, T)

  it('claims a unique handle, and finds people by it', async () => {
    await p.ensureProfile(ben.db, { uid: ben.uid, displayName: 'Ben', photoURL: null })
    const h = `ana_${tag}`
    expect(await p.handleStatus(ana.db, ana.uid, h)).toBe('free')
    expect(await p.claimHandle(ana.db, ana.uid, '@' + h.toUpperCase())).toBe(h)
    expect(await p.handleStatus(ana.db, ana.uid, h)).toBe('mine')
    expect(await p.handleStatus(ben.db, ben.uid, h)).toBe('taken')
    await expect(p.claimHandle(ben.db, ben.uid, h)).rejects.toMatchObject({ code: 'cloud/handle-taken' })
    await expect(p.claimHandle(ben.db, ben.uid, 'no')).rejects.toMatchObject({ code: 'cloud/handle-invalid' })
    expect(await p.findByHandle(ben.db, '@' + h)).toMatchObject({ uid: ana.uid, displayName: 'Ana' })
    const both = await p.getProfiles(ana.db, [ana.uid, ben.uid, 'nobody'])
    expect([...both.keys()].sort()).toEqual([ana.uid, ben.uid].sort())
  }, T)

  it('releases the old handle when it changes', async () => {
    const old = `ana_${tag}`
    const next = `ana.cooks.${tag}`
    await p.claimHandle(ana.db, ana.uid, next)
    expect((await p.getProfile(ana.db, ana.uid))?.handle).toBe(next)
    expect(await p.handleStatus(ben.db, ben.uid, old)).toBe('free')
    expect(await p.claimHandle(ben.db, ben.uid, old)).toBe(old)
    expect(await p.findByHandle(ana.db, old)).toMatchObject({ uid: ben.uid })
  }, T)
})
