// @vitest-environment node
// Notification devices (./api) against the Auth + Firestore emulators, with the real security rules.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Fb } from '../firebase'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000

describe.skipIf(!RUN)('notification devices (emulators)', () => {
  let api: typeof import('./api')
  let ana: Fb & { uid: string }
  let ben: Fb & { uid: string }
  const tag = Date.now().toString(36).slice(-6)

  beforeAll(async () => {
    api = await import('./api')
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const auth = await import('firebase/auth')
    const person = async (name: string) => {
      const fb = createFirebase(DEMO_CONFIG, { name: name + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
      const { user } = await auth.createUserWithEmailAndPassword(fb.auth, `${name}${tag}@example.com`, 'correct-horse-1')
      return { ...fb, uid: user.uid }
    }
    ana = await person('pushana')
    ben = await person('pushben')
  }, T)

  afterAll(async () => {
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  it('lets a phone register itself, update its prefs and remove itself', async () => {
    await api.saveDevice(ana.db, ana.uid, 'phone1', 'tok-1', { messages: true, recipes: true, comments: true, household: true })
    await api.saveDevice(ana.db, ana.uid, 'phone1', 'tok-2', { messages: true, recipes: false, comments: true, household: false })
    // a phone on a build from before households writes its three kinds only
    await api.saveDevice(ana.db, ana.uid, 'phone1', 'tok-2', { messages: true, recipes: false, comments: true } as never)
    await api.removeDevice(ana.db, ana.uid, 'phone1')
  }, T)

  it('keeps other people out of your devices', async () => {
    await expect(api.saveDevice(ben.db, ana.uid, 'evil', 'tok-x', { messages: true, recipes: true, comments: true, household: true })).rejects.toMatchObject({ code: 'permission-denied' })
    const { doc, getDoc } = await import('firebase/firestore')
    await api.saveDevice(ana.db, ana.uid, 'phone2', 'tok-3', { messages: true, recipes: true, comments: true, household: true })
    await expect(getDoc(doc(ben.db, 'users', ana.uid, 'devices', 'phone2'))).rejects.toMatchObject({ code: 'permission-denied' })
  }, T)
})
