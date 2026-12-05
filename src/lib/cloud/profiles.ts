// Public profiles and @handles. Lazy (Firestore).
//
//   users/{uid}       { displayName, handle, photoURL, createdAt }   readable by any signed-in user, written by its owner
//   handles/{handle}  { uid }                                         claimed in a transaction together with users/{uid}.handle
//
// Reusable by features that find or show other people (sharing, comments, messages): getProfile, getProfiles,
// findByHandle.
import {
  doc,
  documentId,
  collection,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore'
import { CloudError } from './errors'
import { isValidHandle, normalizeHandle } from './handles'

export interface Profile {
  uid: string
  displayName: string | null
  handle: string | null
  photoURL: string | null
  /** epoch ms; null while the server hasn't stamped it */
  createdAt: number | null
}

function toProfile(uid: string, v: Record<string, unknown> | undefined): Profile | null {
  if (!v) return null
  const s = (x: unknown) => (typeof x === 'string' && x ? x : null)
  const created = v.createdAt as { toMillis?: () => number } | null | undefined
  return {
    uid,
    displayName: s(v.displayName),
    handle: s(v.handle),
    photoURL: s(v.photoURL),
    createdAt: typeof created?.toMillis === 'function' ? created.toMillis() : null,
  }
}

const profileRef = (db: Firestore, uid: string) => doc(db, 'users', uid)
const handleRef = (db: Firestore, handle: string) => doc(db, 'handles', handle)

export async function getProfile(db: Firestore, uid: string): Promise<Profile | null> {
  const s = await getDoc(profileRef(db, uid))
  return s.exists() ? toProfile(uid, s.data()) : null
}

/** Several profiles at once (e.g. the authors of a comment thread). Missing ones are left out. */
export async function getProfiles(db: Firestore, uids: string[]): Promise<Map<string, Profile>> {
  const out = new Map<string, Profile>()
  const unique = [...new Set(uids)].filter(Boolean)
  for (let i = 0; i < unique.length; i += 30) {
    const chunk = unique.slice(i, i + 30)
    const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', chunk)))
    for (const d of snap.docs) {
      const p = toProfile(d.id, d.data())
      if (p) out.set(d.id, p)
    }
  }
  return out
}

/** The person with this @handle, or null. */
export async function findByHandle(db: Firestore, handle: string): Promise<Profile | null> {
  const h = normalizeHandle(handle)
  if (!isValidHandle(h)) return null
  const claim = await getDoc(handleRef(db, h))
  const uid = claim.exists() ? (claim.data().uid as string | undefined) : undefined
  return uid ? getProfile(db, uid) : null
}

/** 'free', 'mine', or 'taken'. */
export async function handleStatus(db: Firestore, uid: string, handle: string): Promise<'free' | 'mine' | 'taken'> {
  const claim = await getDoc(handleRef(db, handle))
  if (!claim.exists()) return 'free'
  return claim.data().uid === uid ? 'mine' : 'taken'
}

/**
 * Makes sure users/{uid} exists. A new profile gets the name and photo from the sign-in provider and no handle.
 * An existing one gets them filled in if it has none yet.
 */
export async function ensureProfile(
  db: Firestore,
  user: { uid: string; displayName: string | null; photoURL: string | null },
): Promise<Profile> {
  const ref = profileRef(db, user.uid)
  const s = await getDoc(ref)
  if (!s.exists()) {
    const fresh = { displayName: clip(user.displayName, 80), handle: null, photoURL: clip(user.photoURL, 2048) }
    await setDoc(ref, { ...fresh, createdAt: serverTimestamp() })
    return { uid: user.uid, ...fresh, createdAt: null }
  }
  const p = toProfile(user.uid, s.data())!
  const patch: Record<string, string> = {}
  if (!p.displayName && user.displayName) patch.displayName = clip(user.displayName, 80)!
  if (!p.photoURL && user.photoURL) patch.photoURL = clip(user.photoURL, 2048)!
  if (Object.keys(patch).length) {
    await updateDoc(ref, patch)
    Object.assign(p, patch)
  }
  return p
}

/** Changes the profile's name or photo. */
export async function updateProfileFields(db: Firestore, uid: string, patch: { displayName?: string | null; photoURL?: string | null }) {
  const out: Record<string, string | null> = {}
  if ('displayName' in patch) out.displayName = clip(patch.displayName ?? null, 80)
  if ('photoURL' in patch) out.photoURL = clip(patch.photoURL ?? null, 2048)
  if (Object.keys(out).length) await updateDoc(profileRef(db, uid), out)
}

/**
 * Claims @handle for uid and points the profile at it, releasing the old handle, all in one transaction.
 * Throws CloudError 'cloud/handle-taken' or 'cloud/handle-invalid'.
 */
export async function claimHandle(db: Firestore, uid: string, input: string): Promise<string> {
  const handle = normalizeHandle(input)
  if (!isValidHandle(handle)) throw new CloudError('Handles are 3 to 20 characters: lowercase letters, numbers, _ and .', 'cloud/handle-invalid')
  await runTransaction(db, async (tx) => {
    const me = await tx.get(profileRef(db, uid))
    const claim = await tx.get(handleRef(db, handle))
    if (claim.exists() && claim.data().uid !== uid) throw new CloudError(`@${handle} is taken. Try another.`, 'cloud/handle-taken')
    const old = me.exists() ? (me.data().handle as string | null | undefined) : null
    if (old === handle && claim.exists()) return
    if (!claim.exists()) tx.set(handleRef(db, handle), { uid })
    if (me.exists()) tx.update(profileRef(db, uid), { handle })
    else tx.set(profileRef(db, uid), { displayName: null, handle, photoURL: null, createdAt: serverTimestamp() })
    if (old && old !== handle) tx.delete(handleRef(db, old))
  })
  return handle
}

function clip(s: string | null | undefined, max: number): string | null {
  const t = s?.trim()
  return t ? t.slice(0, max) : null
}
