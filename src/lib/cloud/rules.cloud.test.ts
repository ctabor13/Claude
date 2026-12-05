// @vitest-environment node
// Security rules (firestore.rules) against the Firestore emulator. Run with `npm run test:cloud`;
// skipped by the plain `npm test`, which has no emulator.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import type { Firestore } from 'firebase/firestore'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST

describe.skipIf(!RUN)('firestore.rules', () => {
  let env: RulesTestEnvironment
  let rut: typeof import('@firebase/rules-unit-testing')
  let fs: typeof import('firebase/firestore')

  const as = (uid: string | null): Firestore =>
    (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore
  const ok = (p: Promise<unknown>) => rut.assertSucceeds(p)
  const no = (p: Promise<unknown>) => rut.assertFails(p)
  const envelope = (data: object | null, t = 1) =>
    data ? { data, deleted: false, updatedAt: t, syncedAt: fs.serverTimestamp() } : { deleted: true, updatedAt: t, syncedAt: fs.serverTimestamp() }
  const profile = (handle: string | null = null) => ({ displayName: 'Ana', handle, photoURL: null, createdAt: fs.serverTimestamp() })

  /** Claims a handle the way the app does (profiles.ts): handle doc + profile in one transaction. */
  const claim = (db: Firestore, uid: string, handle: string, old: string | null = null) =>
    fs.runTransaction(db, async (tx) => {
      const me = await tx.get(fs.doc(db, 'users', uid))
      tx.set(fs.doc(db, 'handles', handle), { uid })
      if (me.exists()) tx.update(fs.doc(db, 'users', uid), { handle })
      else tx.set(fs.doc(db, 'users', uid), profile(handle))
      if (old) tx.delete(fs.doc(db, 'handles', old))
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

  describe('private synced data', () => {
    it('lets owners read and write their own data', async () => {
      const db = as('alice')
      await ok(fs.setDoc(fs.doc(db, 'users/alice/recipes/r1'), envelope({ title: 'Soup' })))
      await ok(fs.setDoc(fs.doc(db, 'users/alice/collections/c1'), envelope({ name: 'Soups' })))
      await ok(fs.setDoc(fs.doc(db, 'users/alice/plan/p1'), envelope(null)))
      await ok(fs.setDoc(fs.doc(db, 'users/alice/groceries/g1'), envelope({ name: 'milk' })))
      await ok(fs.setDoc(fs.doc(db, 'users/alice/meta/settings'), envelope({ units: 'metric' })))
      await ok(fs.getDoc(fs.doc(db, 'users/alice/recipes/r1')))
      await ok(fs.getDocs(fs.collection(db, 'users/alice/recipes')))
    })

    it('keeps everyone else out', async () => {
      await ok(fs.setDoc(fs.doc(as('alice'), 'users/alice/recipes/r1'), envelope({ title: 'Soup' })))
      await no(fs.getDoc(fs.doc(as('bob'), 'users/alice/recipes/r1')))
      await no(fs.getDocs(fs.collection(as('bob'), 'users/alice/recipes')))
      await no(fs.setDoc(fs.doc(as('bob'), 'users/alice/recipes/r2'), envelope({ title: 'Mine now' })))
      await no(fs.getDoc(fs.doc(as(null), 'users/alice/recipes/r1')))
      await no(fs.setDoc(fs.doc(as(null), 'users/alice/recipes/r2'), envelope({ title: 'x' })))
    })

    it('requires a well-formed envelope stamped with the server time', async () => {
      const db = as('alice')
      const ref = fs.doc(db, 'users/alice/recipes/r1')
      await no(fs.setDoc(ref, { data: { title: 'x' }, deleted: false, updatedAt: 1, syncedAt: fs.Timestamp.fromMillis(5) }))
      await no(fs.setDoc(ref, { data: { title: 'x' }, deleted: false, syncedAt: fs.serverTimestamp() }))
      await no(fs.setDoc(ref, { ...envelope({ title: 'x' }), extra: true }))
      await no(fs.setDoc(ref, { deleted: false, updatedAt: 1, syncedAt: fs.serverTimestamp() }))
    })

    it('turns deletions into tombstones: entity documents cannot be deleted', async () => {
      const db = as('alice')
      await ok(fs.setDoc(fs.doc(db, 'users/alice/recipes/r1'), envelope({ title: 'Soup' })))
      await no(fs.deleteDoc(fs.doc(db, 'users/alice/recipes/r1')))
      await ok(fs.setDoc(fs.doc(db, 'users/alice/recipes/r1'), envelope(null, 2)))
    })

    it('stores photos as size-capped documents the owner can delete', async () => {
      const db = as('alice')
      const ref = fs.doc(db, 'users/alice/images/p1')
      const photo = { data: 'AAAA', type: 'image/jpeg', w: 10, h: 10, updatedAt: 1, syncedAt: fs.serverTimestamp() }
      await ok(fs.setDoc(ref, photo))
      await no(fs.getDoc(fs.doc(as('bob'), 'users/alice/images/p1')))
      await no(fs.setDoc(fs.doc(db, 'users/alice/images/p2'), { ...photo, data: 'A'.repeat(1_000_001) }))
      await ok(fs.deleteDoc(ref))
    })

    it('denies unknown subcollections and top-level collections', async () => {
      const db = as('alice')
      await no(fs.setDoc(fs.doc(db, 'users/alice/secrets/x'), envelope({ a: 1 })))
      await no(fs.setDoc(fs.doc(db, 'anything/x'), { a: 1 }))
      await no(fs.getDoc(fs.doc(db, 'anything/x')))
    })
  })

  describe('profiles', () => {
    it('are readable by signed-in people only', async () => {
      await ok(fs.setDoc(fs.doc(as('alice'), 'users/alice'), profile()))
      await ok(fs.getDoc(fs.doc(as('bob'), 'users/alice')))
      await no(fs.getDoc(fs.doc(as(null), 'users/alice')))
    })

    it('are written only by their owner, with a server-stamped createdAt that never changes', async () => {
      await no(fs.setDoc(fs.doc(as('bob'), 'users/alice'), profile()))
      await no(fs.setDoc(fs.doc(as('alice'), 'users/alice'), { ...profile(), createdAt: fs.Timestamp.fromMillis(1) }))
      await ok(fs.setDoc(fs.doc(as('alice'), 'users/alice'), profile()))
      await ok(fs.updateDoc(fs.doc(as('alice'), 'users/alice'), { displayName: 'Ana B' }))
      await no(fs.updateDoc(fs.doc(as('alice'), 'users/alice'), { createdAt: fs.Timestamp.fromMillis(1) }))
      await no(fs.updateDoc(fs.doc(as('alice'), 'users/alice'), { email: 'a@b.c' }))
      await no(fs.updateDoc(fs.doc(as('bob'), 'users/alice'), { displayName: 'hacked' }))
      await no(fs.deleteDoc(fs.doc(as('alice'), 'users/alice')))
    })

    it('cannot point at a handle their owner does not hold', async () => {
      await ok(fs.setDoc(fs.doc(as('alice'), 'users/alice'), profile()))
      await no(fs.updateDoc(fs.doc(as('alice'), 'users/alice'), { handle: 'ana' }))
      await ok(claim(as('bob'), 'bob', 'bobby'))
      await no(fs.updateDoc(fs.doc(as('alice'), 'users/alice'), { handle: 'bobby' }))
    })
  })

  describe('handles', () => {
    it('are claimed together with the profile', async () => {
      await ok(claim(as('alice'), 'alice', 'ana.cooks'))
      const h = await fs.getDoc(fs.doc(as('bob'), 'handles/ana.cooks'))
      if (h.data()?.uid !== 'alice') throw new Error('handle not claimed')
    })

    it('cannot be claimed alone, for someone else, or in a bad format', async () => {
      await ok(fs.setDoc(fs.doc(as('alice'), 'users/alice'), profile()))
      await no(fs.setDoc(fs.doc(as('alice'), 'handles/ana'), { uid: 'alice' }))
      await no(claim(as('alice'), 'alice', 'Ana'))
      await no(claim(as('alice'), 'alice', 'ab'))
      await no(claim(as('alice'), 'alice', 'a'.repeat(21)))
      await no(claim(as('alice'), 'alice', 'ana-cooks'))
      await no(fs.setDoc(fs.doc(as('bob'), 'handles/ana'), { uid: 'alice' }))
      await no(fs.setDoc(fs.doc(as(null), 'handles/ana'), { uid: 'alice' }))
    })

    it('are unique: a taken handle cannot be taken over', async () => {
      await ok(claim(as('alice'), 'alice', 'ana'))
      await no(claim(as('bob'), 'bob', 'ana'))
      await no(fs.setDoc(fs.doc(as('bob'), 'handles/ana'), { uid: 'bob' }))
      await no(fs.updateDoc(fs.doc(as('alice'), 'handles/ana'), { uid: 'alice' }))
    })

    it('are released only by their owner, once the profile moved on', async () => {
      await ok(claim(as('alice'), 'alice', 'ana'))
      await no(fs.deleteDoc(fs.doc(as('bob'), 'handles/ana')))
      await no(fs.deleteDoc(fs.doc(as('alice'), 'handles/ana')))
      await ok(claim(as('alice'), 'alice', 'ana.b', 'ana'))
      const old = await fs.getDoc(fs.doc(as('alice'), 'handles/ana'))
      if (old.exists()) throw new Error('old handle still claimed')
      await ok(claim(as('bob'), 'bob', 'ana'))
    })

    it('are readable by signed-in people (to find someone)', async () => {
      await ok(claim(as('alice'), 'alice', 'ana'))
      await ok(fs.getDoc(fs.doc(as('bob'), 'handles/ana')))
      await no(fs.getDoc(fs.doc(as(null), 'handles/ana')))
    })
  })
})
