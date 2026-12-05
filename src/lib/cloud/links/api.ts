// Send to phone on Firestore. Lazy: reached only through import() from ./index, so the SDK stays out of the main
// bundle. Every function takes the Firestore instance and the signed-in uid. See ./model for the documents.
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore'
import { MAX_URL, claimable, decodeLink, type LinkStatus, type QueuedLink } from './model'

const ref = (db: Firestore, uid: string, id: string) => doc(db, 'users', uid, 'meta', id)

/** Queues a link for the phone. Resolves once the server has it. */
export async function queueLink(db: Firestore, uid: string, id: string, url: string): Promise<void> {
  const now = Date.now()
  await setDoc(ref(db, uid, id), {
    data: { type: 'link', url: url.slice(0, MAX_URL), status: 'waiting', error: null, recipeId: null, title: null, device: null, createdAt: now },
    updatedAt: now,
    deleted: false,
    syncedAt: serverTimestamp(),
  })
}

/** Every link in the account (tombstones included: the caller filters), live. */
export function watchLinks(db: Firestore, uid: string, next: (links: QueuedLink[]) => void, error: (err: unknown) => void): Unsubscribe {
  const q = query(collection(db, 'users', uid, 'meta'), where('data.type', '==', 'link'))
  return onSnapshot(
    q,
    (s) => {
      const out: QueuedLink[] = []
      for (const d of s.docs) {
        const l = decodeLink(d.id, d.data())
        if (l) out.push(l)
      }
      next(out)
    },
    error,
  )
}

/** Takes a link for this phone, so two phones never import the same one. False when someone else has it. */
export async function claimLink(db: Firestore, uid: string, id: string, device: string): Promise<boolean> {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref(db, uid, id))
    const l = snap.exists() ? decodeLink(id, snap.data()) : null
    if (!l || !claimable(l, Date.now())) return false
    tx.update(ref(db, uid, id), { 'data.status': 'working', 'data.device': device, updatedAt: Date.now(), syncedAt: serverTimestamp() })
    return true
  })
}

export interface LinkPatch {
  status?: LinkStatus
  error?: string | null
  recipeId?: string | null
  title?: string | null
  device?: string | null
}

export async function patchLink(db: Firestore, uid: string, id: string, patch: LinkPatch): Promise<void> {
  const fields: Record<string, unknown> = { updatedAt: Date.now(), syncedAt: serverTimestamp() }
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) fields[`data.${k}`] = v
  await updateDoc(ref(db, uid, id), fields)
}

/** Done with: tombstoned (the rules keep meta documents forever, and so does every device's view of them). */
export async function forgetLink(db: Firestore, uid: string, id: string): Promise<void> {
  await updateDoc(ref(db, uid, id), { deleted: true, updatedAt: Date.now(), syncedAt: serverTimestamp() })
}
