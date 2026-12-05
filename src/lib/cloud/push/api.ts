// Android notifications on Firestore: this device's registration. Lazy (reached through import() from ./index), so the
// SDK stays out of the main bundle.
import { deleteDoc, doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore'
import type { PushPrefs } from './model'

const ref = (db: Firestore, uid: string, device: string) => doc(db, 'users', uid, 'devices', device)

/** Registers (or refreshes) this device's notification token and what it wants to hear about. */
export async function saveDevice(db: Firestore, uid: string, device: string, token: string, prefs: PushPrefs): Promise<void> {
  await setDoc(ref(db, uid, device), { token, platform: 'android', prefs, updatedAt: serverTimestamp() })
}

/** No more notifications to this device for this account (signing out). */
export async function removeDevice(db: Firestore, uid: string, device: string): Promise<void> {
  await deleteDoc(ref(db, uid, device))
}
