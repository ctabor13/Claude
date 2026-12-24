// Households on Firestore: membership, invitations, the recipes members share with the household, and the batched
// activity that notifies the others. Lazy, like social/api: reached only through import() from ./index, so the SDK
// stays out of the main bundle. Functions take the Firestore instance and uids, which is how the emulator tests drive
// several people at once. (The shared plan and list themselves are kept in step by the sync engine: lib/cloud/sync.)
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore'
import { toCloudError } from '../errors'
import { HOUSEHOLD, inviteIdFor, nextOwner, type Activity, type Household, type HouseholdRecipe, type Invite } from './model'
import type { SharedRecipe } from '../social/model'

export { showcaseThumb } from '../social/profileApi'

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const millis = (v: unknown): number | null => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' ? v : null)

const householdRef = (db: Firestore, hid: string) => doc(db, 'households', hid)
const inviteRef = (db: Firestore, id: string) => doc(db, 'householdInvites', id)
const recipesCol = (db: Firestore, hid: string) => collection(db, 'households', hid, 'recipes')
const metaRef = (db: Firestore, uid: string) => doc(db, 'users', uid, 'meta', 'household')

/** Writes per batch: each one's rules look the household up once, and a request may look up 20 documents. */
const BATCH = 10

export function toHousehold(id: string, d: DocumentData): Household {
  return {
    id,
    name: str(d.name) ?? 'Our kitchen',
    owner: str(d.owner) ?? '',
    members: Array.isArray(d.members) ? d.members.filter((m: unknown): m is string => typeof m === 'string') : [],
    createdAt: millis(d.createdAt),
  }
}

export function toInvite(id: string, d: DocumentData): Invite {
  return { id, hid: str(d.hid) ?? '', name: str(d.name) ?? 'A household', from: str(d.from) ?? '', to: str(d.to) ?? '', createdAt: millis(d.createdAt) }
}

export function toHouseholdRecipe(id: string, d: DocumentData): HouseholdRecipe {
  return {
    id,
    from: str(d.from) ?? '',
    title: str(d.title) ?? 'A recipe',
    image: str(d.image),
    imageColor: str(d.imageColor),
    thumb: str(d.thumb),
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : 0,
    recipe: (d.recipe ?? { title: str(d.title) ?? 'A recipe', servings: 4, ingredients: [], steps: [], tags: [] }) as SharedRecipe,
  }
}

// ---------------------------------------------------------------------------
// Live lists
// ---------------------------------------------------------------------------

/**
 * The households I'm in (one, in practice), from the server only: a snapshot from the cache (offline at launch) says
 * nothing about whether I'm still in one, so it isn't passed on.
 */
export function watchMine(db: Firestore, me: string, next: (list: Household[]) => void, onError: (err: unknown) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'households'), where('members', 'array-contains', me)),
    { includeMetadataChanges: true },
    (s) => {
      if (s.metadata.fromCache) return
      next(s.docs.map((d) => toHousehold(d.id, d.data())))
    },
    onError,
  )
}

/** Invitations to me. */
export function watchInvitesTo(db: Firestore, me: string, next: (list: Invite[]) => void, onError: (err: unknown) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'householdInvites'), where('to', '==', me)),
    (s) => next(s.docs.map((d) => toInvite(d.id, d.data()))),
    onError,
  )
}

/** Invitations I sent that nobody has answered yet. */
export function watchInvitesFrom(db: Firestore, me: string, next: (list: Invite[]) => void, onError: (err: unknown) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'householdInvites'), where('from', '==', me)),
    (s) => next(s.docs.map((d) => toInvite(d.id, d.data()))),
    onError,
  )
}

/** The recipes the household's members shared with it (the ones its plan uses). */
export function watchRecipes(db: Firestore, hid: string, next: (list: HouseholdRecipe[]) => void, onError: (err: unknown) => void): Unsubscribe {
  return onSnapshot(recipesCol(db, hid), (s) => next(s.docs.map((d) => toHouseholdRecipe(d.id, d.data()))), onError)
}

export async function getHousehold(db: Firestore, hid: string): Promise<Household | null> {
  const s = await getDoc(householdRef(db, hid))
  return s.exists() ? toHousehold(s.id, s.data()) : null
}

/**
 * Am I in this household, as the server has it now? (A list snapshot can be a moment behind a change made here.)
 * False when it's gone or I can't read it any more; throws when the server can't be reached.
 */
export async function isMember(db: Firestore, hid: string, me: string): Promise<boolean> {
  try {
    const s = await getDocFromServer(householdRef(db, hid))
    return s.exists() && toHousehold(s.id, s.data()).members.includes(me)
  } catch (err) {
    if (toCloudError(err).code === 'permission-denied') return false
    throw err
  }
}

export async function getHouseholdRecipe(db: Firestore, hid: string, id: string): Promise<HouseholdRecipe | null> {
  const s = await getDoc(doc(recipesCol(db, hid), id))
  return s.exists() ? toHouseholdRecipe(s.id, s.data()) : null
}

// ---------------------------------------------------------------------------
// Membership: create, invite, accept or decline, leave, remove
// ---------------------------------------------------------------------------

/** A new household with only me in it. Returns its id. */
export async function createHousehold(db: Firestore, me: string, name: string): Promise<string> {
  const ref = doc(collection(db, 'households'))
  await setDoc(ref, {
    name: name.slice(0, HOUSEHOLD.name),
    owner: me,
    members: [me],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return ref.id
}

/** Invites someone (a member's job). Inviting someone already invited is fine: it's the same invitation. */
export async function invite(db: Firestore, h: Pick<Household, 'id' | 'name'>, me: string, to: string): Promise<void> {
  const ref = inviteRef(db, inviteIdFor(h.id, to))
  try {
    await setDoc(ref, { hid: h.id, name: h.name.slice(0, HOUSEHOLD.name), from: me, to, createdAt: serverTimestamp() })
  } catch (err) {
    // Already invited (by me or another member): an invitation is never rewritten.
    if (toCloudError(err).code === 'permission-denied' && (await getDoc(ref).catch(() => null))?.exists()) return
    throw err
  }
}

/** Takes an invitation back (the sender), or turns it down (the person invited). */
export async function dropInvite(db: Firestore, id: string): Promise<void> {
  await deleteDoc(inviteRef(db, id))
}

/** Joins the household the invitation is for: I'm added and the invitation is used up, in one write. */
export async function acceptInvite(db: Firestore, inv: Pick<Invite, 'id' | 'hid'>, me: string): Promise<void> {
  const batch = writeBatch(db)
  batch.update(householdRef(db, inv.hid), { members: arrayUnion(me), updatedAt: serverTimestamp() })
  batch.delete(inviteRef(db, inv.id))
  await batch.commit()
}

/**
 * Leaves the household. The last one out deletes it (functions/ tidies up what was in it); an owner who leaves hands it
 * to whoever joined first after them.
 */
export async function leaveHousehold(db: Firestore, hid: string, me: string): Promise<void> {
  await runTransaction(db, async (tx) => {
    const s = await tx.get(householdRef(db, hid))
    if (!s.exists()) return
    const h = toHousehold(s.id, s.data())
    if (!h.members.includes(me)) return
    if (h.members.length <= 1) {
      tx.delete(householdRef(db, hid))
      return
    }
    const patch: DocumentData = { members: h.members.filter((m) => m !== me), updatedAt: serverTimestamp() }
    if (h.owner === me) patch.owner = nextOwner(h.members, me)
    tx.update(householdRef(db, hid), patch)
  })
}

/** The owner takes someone out of the household. */
export async function removeMember(db: Firestore, hid: string, uid: string): Promise<void> {
  await updateDoc(householdRef(db, hid), { members: arrayRemove(uid), updatedAt: serverTimestamp() })
}

export async function renameHousehold(db: Firestore, hid: string, name: string): Promise<void> {
  await updateDoc(householdRef(db, hid), { name: name.slice(0, HOUSEHOLD.name), updatedAt: serverTimestamp() })
}

// ---------------------------------------------------------------------------
// Leaving: which household this account already kept a copy of (users/{uid}/meta/household, an envelope)
// ---------------------------------------------------------------------------

/** The household whose plan and list this account already kept as its own, or null. From the server. */
export async function copiedFrom(db: Firestore, me: string): Promise<string | null> {
  const s = await getDocFromServer(metaRef(db, me))
  const d = s.exists() ? (s.data() as { data?: { copied?: unknown } }) : null
  return str(d?.data?.copied ?? null)
}

/** Notes the household whose plan and list this account kept as its own (null: none, on joining one). */
export async function markCopied(db: Firestore, me: string, hid: string | null): Promise<void> {
  await setDoc(metaRef(db, me), { data: { copied: hid }, updatedAt: Date.now(), deleted: false, syncedAt: serverTimestamp() })
}

// ---------------------------------------------------------------------------
// The recipes I share with the household, and what I added (for the others' notifications)
// ---------------------------------------------------------------------------

export async function publishRecipes(
  db: Firestore,
  hid: string,
  put: { id: string; data: Omit<HouseholdRecipe, 'id'> }[],
  remove: string[],
): Promise<void> {
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [
    ...put.map((p) => (b: ReturnType<typeof writeBatch>) => b.set(doc(recipesCol(db, hid), p.id), p.data)),
    ...remove.map((id) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(recipesCol(db, hid), id))),
  ]
  for (let i = 0; i < ops.length; i += BATCH) {
    const b = writeBatch(db)
    for (const op of ops.slice(i, i + BATCH)) op(b)
    await b.commit()
  }
}

export async function writeActivity(db: Firestore, hid: string, me: string, a: Activity): Promise<void> {
  await addDoc(collection(db, 'households', hid, 'activity'), {
    by: me,
    at: serverTimestamp(),
    items: Math.min(500, Math.max(0, Math.round(a.items))),
    meals: a.meals.slice(0, HOUSEHOLD.meals).map((m) => ({ title: m.title.slice(0, HOUSEHOLD.mealTitle), day: m.day.slice(0, HOUSEHOLD.day) })),
    mealCount: Math.min(100, Math.max(0, Math.round(a.mealCount))),
  })
}
