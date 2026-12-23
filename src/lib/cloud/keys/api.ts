// The account's keys on Firestore. Lazy: reached only through import() from ./index. See ./model for the document.
import { doc, onSnapshot, serverTimestamp, setDoc, type Firestore, type Unsubscribe } from 'firebase/firestore'
import { KEYS_DOC, decodeKeys, type AccountKeys, type KeysDoc } from './model'

const ref = (db: Firestore, uid: string) => doc(db, 'users', uid, 'meta', KEYS_DOC)

/** The account's keys, live (null when it never had any). Skips this device's own writes until the server has them. */
export function watchKeys(db: Firestore, uid: string, next: (keys: KeysDoc | null) => void, error: (err: unknown) => void): Unsubscribe {
  return onSnapshot(
    ref(db, uid),
    (s) => {
      if (s.metadata.hasPendingWrites) return
      next(s.exists() ? decodeKeys(s.data()) : null)
    },
    error,
  )
}

export async function saveKeys(db: Firestore, uid: string, keys: AccountKeys, updatedAt: number): Promise<void> {
  const data: Record<string, string> = {}
  if (keys.ai) data.ai = keys.ai
  if (keys.youtube) data.youtube = keys.youtube
  await setDoc(ref(db, uid), { data, updatedAt, deleted: false, syncedAt: serverTimestamp() })
}

/** Takes the keys out of the account (a tombstone: devices don't save them back on their own). */
export async function forgetKeys(db: Firestore, uid: string, updatedAt: number): Promise<void> {
  await setDoc(ref(db, uid), { updatedAt, deleted: true, syncedAt: serverTimestamp() })
}
