// @vitest-environment node
// Security rules for households (firestore.rules, "Households" and "Household invitations") against the Firestore
// emulator: who reads and writes a household, its shared plan and list, its recipes and activity; that membership only
// changes through invitations; and the limits. The writes are the app's own (./api), with knobs to break each part.
// Run with `npm run test:cloud`; skipped by the plain `npm test`, which has no emulator.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import type { Firestore } from 'firebase/firestore'
import { HOUSEHOLD, inviteIdFor } from './model'

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST

describe.skipIf(!RUN)('firestore.rules: households', () => {
  let env: RulesTestEnvironment
  let rut: typeof import('@firebase/rules-unit-testing')
  let fs: typeof import('firebase/firestore')
  let api: typeof import('./api')

  const as = (uid: string | null): Firestore =>
    (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore
  const ok = (p: Promise<unknown>) => rut.assertSucceeds(p)
  const no = (p: Promise<unknown>) => rut.assertFails(p)
  const now = () => fs.serverTimestamp()

  /** Chris's household, as the app makes it, with these people in it (written around the rules). */
  async function seed(members: string[], extra: Record<string, unknown> = {}) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore() as unknown as Firestore
      await fs.setDoc(fs.doc(db, 'households', 'h1'), { name: 'Our kitchen', owner: members[0], members, createdAt: now(), updatedAt: now(), ...extra })
    })
  }
  async function seedInvite(to: string, from = 'chris', hid = 'h1') {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore() as unknown as Firestore
      await fs.setDoc(fs.doc(db, 'householdInvites', inviteIdFor(hid, to)), { hid, name: 'Our kitchen', from, to, createdAt: now() })
    })
  }
  const home = (db: Firestore) => fs.doc(db, 'households', 'h1')
  const members = async () => {
    let out: string[] = []
    await env.withSecurityRulesDisabled(async (ctx) => {
      out = (await fs.getDoc(fs.doc(ctx.firestore() as unknown as Firestore, 'households', 'h1'))).data()?.members ?? []
    })
    return out
  }

  const entry = (extra: Record<string, unknown> = {}) => ({ id: 'p1', date: '2026-12-29', slot: 'dinner', recipeId: 'r1', note: null, servings: null, order: 0, by: 'chris', ...extra })
  const line = (extra: Record<string, unknown> = {}) => ({
    id: 'g1', name: 'onions', quantity: 2, unit: null, aisle: 'produce', checked: false, sources: [{ recipeId: 'r1', title: 'Tacos' }], manual: false,
    order: 0, createdAt: 1, by: 'chris', ...extra,
  })
  const envelope = (data: Record<string, unknown> | null, extra: Record<string, unknown> = {}) =>
    data ? { data, updatedAt: 5, deleted: false, syncedAt: now(), ...extra } : { updatedAt: 6, deleted: true, syncedAt: now(), ...extra }
  const put = (db: Firestore, kind: string, id: string, body: Record<string, unknown>) => fs.setDoc(fs.doc(db, 'households', 'h1', kind, id), body)

  beforeAll(async () => {
    rut = await import('@firebase/rules-unit-testing')
    fs = await import('firebase/firestore')
    api = await import('./api')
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
  describe('making one', () => {
    it('starts with only its creator in it, as its owner', async () => {
      await ok(api.createHousehold(as('chris'), 'chris', 'Our kitchen'))
      const db = as('chris')
      const base = { name: 'Ours', owner: 'chris', members: ['chris'], createdAt: now(), updatedAt: now() }
      await no(fs.setDoc(fs.doc(db, 'households', 'x1'), { ...base, members: ['chris', 'karen'] }))
      await no(fs.setDoc(fs.doc(db, 'households', 'x2'), { ...base, owner: 'karen', members: ['karen'] }))
      await no(fs.setDoc(fs.doc(db, 'households', 'x3'), { ...base, name: 'n'.repeat(HOUSEHOLD.name + 1) }))
      await no(fs.setDoc(fs.doc(db, 'households', 'x4'), { ...base, name: '' }))
      await no(fs.setDoc(fs.doc(db, 'households', 'x5'), { ...base, createdAt: fs.Timestamp.fromMillis(1000) }))
      await no(fs.setDoc(fs.doc(db, 'households', 'x6'), { ...base, extra: true }))
      await no(fs.setDoc(fs.doc(as(null), 'households', 'x7'), base))
      await ok(fs.setDoc(fs.doc(db, 'households', 'x8'), base))
    })

    it('is read by its members and the people invited, nobody else', async () => {
      await seed(['chris', 'karen'])
      await seedInvite('ben')
      await ok(fs.getDoc(home(as('chris'))))
      await ok(fs.getDoc(home(as('karen'))))
      await ok(fs.getDoc(home(as('ben'))))
      await no(fs.getDoc(home(as('zed'))))
      await no(fs.getDoc(home(as(null))))
      // the list of my households is a query the rules allow, and only finds mine
      const mine = await fs.getDocs(fs.query(fs.collection(as('karen'), 'households'), fs.where('members', 'array-contains', 'karen')))
      if (mine.size !== 1) throw new Error('expected one household')
      await no(fs.getDocs(fs.query(fs.collection(as('karen'), 'households'), fs.where('members', 'array-contains', 'chris'))))
    })

    it('is renamed by a member, and only renamed', async () => {
      await seed(['chris', 'karen'])
      await ok(api.renameHousehold(as('karen'), 'h1', 'The Tabors'))
      await no(api.renameHousehold(as('zed'), 'h1', 'Mine now'))
      await no(fs.updateDoc(home(as('karen')), { name: 'x'.repeat(HOUSEHOLD.name + 1), updatedAt: now() }))
      await no(fs.updateDoc(home(as('karen')), { name: 'Ok', owner: 'karen', updatedAt: now() }))
      await no(fs.updateDoc(home(as('karen')), { createdAt: now(), updatedAt: now() }))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('invitations', () => {
    it('go from a member to someone who isn’t in it yet', async () => {
      await seed(['chris'])
      await ok(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'karen'))
      // inviting again is the same invitation (never rewritten)
      await ok(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'karen'))
      await no(fs.updateDoc(fs.doc(as('chris'), 'householdInvites', 'h1_karen'), { name: 'Other' }))
      // not by someone outside it, not to a member, not to myself, not under another id or name
      await no(api.invite(as('zed'), { id: 'h1', name: 'Our kitchen' }, 'zed', 'ben'))
      await no(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'chris'))
      await no(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'karen', 'ben'))
      await no(api.invite(as('chris'), { id: 'h1', name: 'Another name' }, 'chris', 'ben'))
      await no(api.invite(as('chris'), { id: 'nope', name: 'Our kitchen' }, 'chris', 'ben'))
      await no(fs.setDoc(fs.doc(as('chris'), 'householdInvites', 'h1_someone'), { hid: 'h1', name: 'Our kitchen', from: 'chris', to: 'ben', createdAt: now() }))
      await no(fs.setDoc(fs.doc(as('chris'), 'householdInvites', 'h1_ben'), { hid: 'h1', name: 'Our kitchen', from: 'chris', to: 'ben', createdAt: fs.Timestamp.fromMillis(1) }))
    })

    it('aren’t sent to a member, when it’s full, or to someone who blocked the sender', async () => {
      await seed(['chris', 'karen'])
      await no(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'karen'))
      await env.withSecurityRulesDisabled(async (ctx) => {
        await fs.setDoc(fs.doc(ctx.firestore() as unknown as Firestore, 'blocks', 'ben', 'users', 'chris'), { at: now() })
      })
      await no(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'ben'))
      await seed(['chris', 'a', 'b', 'c', 'd', 'e'])
      await no(api.invite(as('chris'), { id: 'h1', name: 'Our kitchen' }, 'chris', 'karen2'))
    })

    it('are read by the sender, the person invited and the members, and dropped by the first two', async () => {
      await seed(['chris', 'karen'])
      await seedInvite('ben')
      const id = inviteIdFor('h1', 'ben')
      await ok(fs.getDoc(fs.doc(as('chris'), 'householdInvites', id)))
      await ok(fs.getDoc(fs.doc(as('ben'), 'householdInvites', id)))
      await ok(fs.getDoc(fs.doc(as('karen'), 'householdInvites', id)))
      await no(fs.getDoc(fs.doc(as('zed'), 'householdInvites', id)))
      await ok(fs.getDocs(fs.query(fs.collection(as('ben'), 'householdInvites'), fs.where('to', '==', 'ben'))))
      await ok(fs.getDocs(fs.query(fs.collection(as('chris'), 'householdInvites'), fs.where('from', '==', 'chris'))))
      await no(fs.getDocs(fs.query(fs.collection(as('zed'), 'householdInvites'), fs.where('to', '==', 'ben'))))
      await no(api.dropInvite(as('karen'), id))
      await no(api.dropInvite(as('zed'), id))
      await ok(api.dropInvite(as('ben'), id))
      await seedInvite('ben')
      await ok(api.dropInvite(as('chris'), id))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('membership changes only through invitations', () => {
    it('lets someone in who uses up an invitation to them in the same write', async () => {
      await seed(['chris'])
      await seedInvite('karen')
      await ok(api.acceptInvite(as('karen'), { id: inviteIdFor('h1', 'karen'), hid: 'h1' }, 'karen'))
      if ((await members()).join() !== 'chris,karen') throw new Error('Karen should be in')
    })

    it('keeps out anyone without one, or who keeps the invitation, or adds someone else', async () => {
      await seed(['chris'])
      await no(api.acceptInvite(as('karen'), { id: inviteIdFor('h1', 'karen'), hid: 'h1' }, 'karen'))
      await seedInvite('karen')
      // without using it up
      await no(fs.updateDoc(home(as('karen')), { members: fs.arrayUnion('karen'), updatedAt: now() }))
      // someone else's invitation
      await no(api.acceptInvite(as('ben'), { id: inviteIdFor('h1', 'karen'), hid: 'h1' }, 'ben'))
      // bringing a friend along
      const k = as('karen')
      const b = fs.writeBatch(k)
      b.update(home(k), { members: fs.arrayUnion('karen', 'ben'), updatedAt: now() })
      b.delete(fs.doc(k, 'householdInvites', inviteIdFor('h1', 'karen')))
      await no(b.commit())
      // a member can't add anyone directly
      await no(fs.updateDoc(home(as('chris')), { members: fs.arrayUnion('ben'), updatedAt: now() }))
      // nor take the household over while joining
      const c = fs.writeBatch(k)
      c.update(home(k), { members: fs.arrayUnion('karen'), owner: 'karen', updatedAt: now() })
      c.delete(fs.doc(k, 'householdInvites', inviteIdFor('h1', 'karen')))
      await no(c.commit())
    })

    it('never lets a seventh person in', async () => {
      await seed(['chris', 'a', 'b', 'c', 'd', 'e'])
      await seedInvite('karen')
      await no(api.acceptInvite(as('karen'), { id: inviteIdFor('h1', 'karen'), hid: 'h1' }, 'karen'))
    })

    it('lets members leave, the owner handing it on, and the last one out delete it', async () => {
      await seed(['chris', 'karen', 'ben'])
      await ok(api.leaveHousehold(as('karen'), 'h1', 'karen'))
      if ((await members()).join() !== 'chris,ben') throw new Error('Karen should be out')
      // the owner leaving hands it to whoever joined next
      await ok(api.leaveHousehold(as('chris'), 'h1', 'chris'))
      let owner = ''
      await env.withSecurityRulesDisabled(async (ctx) => {
        owner = (await fs.getDoc(fs.doc(ctx.firestore() as unknown as Firestore, 'households', 'h1'))).data()?.owner
      })
      if (owner !== 'ben') throw new Error('Ben should own it now')
      // the last one out deletes it
      await ok(api.leaveHousehold(as('ben'), 'h1', 'ben'))
      await env.withSecurityRulesDisabled(async (ctx) => {
        if ((await fs.getDoc(fs.doc(ctx.firestore() as unknown as Firestore, 'households', 'h1'))).exists()) throw new Error('should be gone')
      })
    })

    it('doesn’t let anyone take others out but the owner, one at a time, or delete it with people in it', async () => {
      await seed(['chris', 'karen', 'ben'])
      await no(api.removeMember(as('karen'), 'h1', 'ben'))
      await no(fs.updateDoc(home(as('chris')), { members: ['chris'], updatedAt: now() }))
      await no(fs.updateDoc(home(as('chris')), { members: fs.arrayRemove('chris'), owner: 'chris', updatedAt: now() }))
      // an owner leaving can't keep the household or give it to someone outside it
      await no(fs.updateDoc(home(as('chris')), { members: fs.arrayRemove('chris'), owner: 'zed', updatedAt: now() }))
      // a member leaving can't take ownership on the way out
      await no(fs.updateDoc(home(as('karen')), { members: fs.arrayRemove('karen'), owner: 'karen', updatedAt: now() }))
      await no(fs.deleteDoc(home(as('chris'))))
      await ok(api.removeMember(as('chris'), 'h1', 'ben'))
      if ((await members()).join() !== 'chris,karen') throw new Error('Ben should be out')
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('the shared plan and list', () => {
    it('are read and written by members only, as the sync engine’s envelopes', async () => {
      await seed(['chris', 'karen'])
      await ok(put(as('chris'), 'plan', 'p1', envelope(entry())))
      await ok(put(as('karen'), 'groceries', 'g1', envelope(line({ by: 'karen' }))))
      await ok(put(as('karen'), 'groceries', 'g1', envelope(line({ checked: true }))))
      await ok(put(as('karen'), 'plan', 'p1', envelope(null)))
      await ok(fs.getDocs(fs.collection(as('karen'), 'households', 'h1', 'groceries')))
      await no(fs.getDocs(fs.collection(as('zed'), 'households', 'h1', 'groceries')))
      await no(fs.getDoc(fs.doc(as('zed'), 'households', 'h1', 'plan', 'p1')))
      await no(put(as('zed'), 'plan', 'p2', envelope(entry())))
      // never hard-deleted, and nothing else lives here
      await no(fs.deleteDoc(fs.doc(as('chris'), 'households', 'h1', 'plan', 'p1')))
      await no(put(as('chris'), 'recipes2', 'x', envelope(entry())))
      // only the sync engine's shape, with the server's time
      await no(put(as('chris'), 'plan', 'p3', { ...envelope(entry()), syncedAt: fs.Timestamp.fromMillis(1) }))
      await no(put(as('chris'), 'plan', 'p4', { ...envelope(entry()), extra: 1 }))
    })

    it('hold only well-formed meals and lines, within the limits', async () => {
      await seed(['chris'])
      const db = as('chris')
      await ok(put(db, 'plan', 'p1', envelope(entry({ recipeId: null, note: 'n'.repeat(HOUSEHOLD.note) }))))
      await no(put(db, 'plan', 'p2', envelope(entry({ note: 'n'.repeat(HOUSEHOLD.note + 1) }))))
      await no(put(db, 'plan', 'p3', envelope(entry({ slot: 'brunch' }))))
      await no(put(db, 'plan', 'p4', envelope(entry({ date: 'tomorrow' }))))
      await no(put(db, 'plan', 'p5', envelope(entry({ secret: 'x' }))))
      await no(put(db, 'plan', 'p6', envelope(entry({ recipeId: 'r'.repeat(129) }))))
      await ok(put(db, 'groceries', 'g1', envelope(line({ sources: Array.from({ length: HOUSEHOLD.sources }, (_, i) => ({ recipeId: 'r' + i, title: 'T' })) }))))
      await no(put(db, 'groceries', 'g2', envelope(line({ sources: Array.from({ length: HOUSEHOLD.sources + 1 }, (_, i) => ({ recipeId: 'r' + i, title: 'T' })) }))))
      await no(put(db, 'groceries', 'g3', envelope(line({ name: 'n'.repeat(HOUSEHOLD.item + 1) }))))
      await no(put(db, 'groceries', 'g4', envelope(line({ checked: 'yes' }))))
      await no(put(db, 'groceries', 'g5', envelope(line({ unit: 'u'.repeat(HOUSEHOLD.unit + 1) }))))
      await no(put(db, 'groceries', 'g6', envelope(line({ notes: 'private' }))))
      await no(put(db, 'groceries', 'x'.repeat(129), envelope(line())))
    })

    it('take ten documents in one batch (the engine’s batches for households)', async () => {
      await seed(['chris', 'karen'])
      const db = as('karen')
      const b = fs.writeBatch(db)
      for (let i = 0; i < 10; i++) b.set(fs.doc(db, 'households', 'h1', 'groceries', 'g' + i), envelope(line({ id: 'g' + i })))
      await ok(b.commit())
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('the recipes members share, and what they add', () => {
    const shared = (from: string, extra: Record<string, unknown> = {}) => ({
      from, title: 'Tacos', image: 'cover:tacos', imageColor: '#f00', thumb: null, updatedAt: 5, recipe: { title: 'Tacos', servings: 4, ingredients: [], steps: [], tags: [] }, ...extra,
    })

    it('a member shares their own recipes; the others read them; only the sharer takes them back', async () => {
      await seed(['chris', 'karen'])
      await ok(api.publishRecipes(as('chris'), 'h1', [{ id: 'r1', data: shared('chris') as never }], []))
      await ok(api.getHouseholdRecipe(as('karen'), 'h1', 'r1'))
      await no(api.getHouseholdRecipe(as('zed'), 'h1', 'r1'))
      await no(api.publishRecipes(as('karen'), 'h1', [{ id: 'r2', data: shared('chris') as never }], []))
      await no(api.publishRecipes(as('zed'), 'h1', [{ id: 'r3', data: shared('zed') as never }], []))
      await no(api.publishRecipes(as('chris'), 'h1', [{ id: 'r4', data: shared('chris', { thumb: 't'.repeat(HOUSEHOLD.thumb + 1) }) as never }], []))
      await no(api.publishRecipes(as('chris'), 'h1', [{ id: 'r5', data: shared('chris', { notes: 'mine' }) as never }], []))
      await no(api.publishRecipes(as('karen'), 'h1', [], ['r1']))
      await ok(api.publishRecipes(as('chris'), 'h1', [], ['r1']))
    })

    it('activity is written by a member as themselves, within the limits, and read by nobody', async () => {
      await seed(['chris', 'karen'])
      const a = { items: 5, meals: [{ title: 'Tacos', day: 'Tuesday' }], mealCount: 1 }
      await ok(api.writeActivity(as('karen'), 'h1', 'karen', a))
      await no(api.writeActivity(as('karen'), 'h1', 'chris', a))
      await no(api.writeActivity(as('zed'), 'h1', 'zed', a))
      await no(api.writeActivity(as('karen'), 'h1', 'karen', { items: 0, meals: [], mealCount: 0 }))
      const col = fs.collection(as('karen'), 'households', 'h1', 'activity')
      await no(fs.addDoc(col, { by: 'karen', at: now(), items: 1, meals: [1, 2, 3, 4], mealCount: 4 }))
      await no(fs.addDoc(col, { by: 'karen', at: now(), items: 1, meals: [{ title: 'x'.repeat(81), day: 'Mon' }], mealCount: 1 }))
      await no(fs.addDoc(col, { by: 'karen', at: now(), items: 1.5, meals: [], mealCount: 0 }))
      await no(fs.getDocs(col))
    })
  })

  // -----------------------------------------------------------------------------------------------------------
  describe('around it', () => {
    it('each person notes which household they kept a copy of (their own, private, envelope)', async () => {
      await ok(api.markCopied(as('karen'), 'karen', 'h1'))
      await no(api.markCopied(as('chris'), 'karen', 'h1'))
    })

    it('phones say whether they want household notifications', async () => {
      const dev = (prefs: Record<string, boolean>) =>
        fs.setDoc(fs.doc(as('karen'), 'users', 'karen', 'devices', 'phone'), { token: 't', platform: 'android', prefs, updatedAt: now() })
      await ok(dev({ messages: true, recipes: true, comments: true, household: false }))
      await no(dev({ messages: true, gossip: true }))
    })
  })
})
