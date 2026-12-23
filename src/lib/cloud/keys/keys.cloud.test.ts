// @vitest-environment node
// The account's keys (./api) against the Auth + Firestore emulators, with the real security rules.
// Run with `npm run test:cloud`; skipped by the plain `npm test`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Fb } from '../firebase'
import type { KeysDoc } from './model'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST
const T = 30_000
const AI = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'

describe.skipIf(!RUN)('account keys (emulators)', () => {
  let api: typeof import('./api')
  let phone: Fb & { uid: string }
  let echo: Fb
  let other: Fb & { uid: string }
  const tag = Date.now().toString(36).slice(-6)

  beforeAll(async () => {
    api = await import('./api')
    const { createFirebase } = await import('../firebase')
    const { DEMO_CONFIG } = await import('../config')
    const auth = await import('firebase/auth')
    const make = () => createFirebase(DEMO_CONFIG, { name: 'keys' + Math.random(), emulatorHost: '127.0.0.1', persistence: 'memory' })
    phone = { ...make(), uid: '' }
    phone.uid = (await auth.createUserWithEmailAndPassword(phone.auth, `keys${tag}@example.com`, 'correct-horse-1')).user.uid
    echo = make()
    await auth.signInWithEmailAndPassword(echo.auth, `keys${tag}@example.com`, 'correct-horse-1')
    other = { ...make(), uid: '' }
    other.uid = (await auth.createUserWithEmailAndPassword(other.auth, `keysother${tag}@example.com`, 'correct-horse-1')).user.uid
  }, T)

  afterAll(async () => {
    const { deleteApp, getApps } = await import('firebase/app')
    await Promise.all(getApps().map((a) => deleteApp(a).catch(() => {})))
  })

  it('a key saved on the phone reaches the Echo, and turning it off reaches it too', async () => {
    const seen: (KeysDoc | null)[] = []
    const stop = api.watchKeys(echo.db, phone.uid, (k) => seen.push(k), () => {})
    await api.saveKeys(phone.db, phone.uid, { ai: AI }, 100)
    await new Promise((r) => setTimeout(r, 500))
    expect(seen.at(-1)).toEqual({ keys: { ai: AI }, updatedAt: 100, deleted: false })
    await api.forgetKeys(phone.db, phone.uid, 200)
    await new Promise((r) => setTimeout(r, 500))
    stop()
    expect(seen.at(-1)).toEqual({ keys: {}, updatedAt: 200, deleted: true })
  }, T)

  it('keeps them private to the account', async () => {
    await api.saveKeys(phone.db, phone.uid, { ai: AI }, 300)
    const { doc, getDoc } = await import('firebase/firestore')
    await expect(getDoc(doc(other.db, 'users', phone.uid, 'meta', 'keys'))).rejects.toThrow()
    await expect(api.saveKeys(other.db, phone.uid, { ai: AI }, 400)).rejects.toThrow()
  }, T)
})
