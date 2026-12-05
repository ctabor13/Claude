// Firebase app, Auth and Firestore. Lazy: only ever reached through dynamic import(), so the SDK lives in its
// own chunks and never weighs on the main bundle (and never loads at all when accounts are off).
import { deleteApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app'
import {
  browserLocalPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  initializeAuth,
  type Auth,
  type Persistence,
} from 'firebase/auth'
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, type Firestore } from 'firebase/firestore'
import { EMULATOR_PORTS, emulator, emulatorHost, firebaseConfig } from './config'
import { CloudError } from './errors'

export interface Fb {
  app: FirebaseApp
  auth: Auth
  db: Firestore
}

export interface FbOptions {
  /** Named app (tests run two "devices" in one process). */
  name?: string
  /** Connect to the local emulators at this host. */
  emulatorHost?: string | null
  /** 'device': stay signed in across launches (IndexedDB, then localStorage). 'memory': tests. */
  persistence?: 'device' | 'memory'
}

/**
 * Builds one Firebase client. Firestore uses a memory cache: the app's own store is the offline copy, and the
 * sync engine keeps track of what still has to reach the server, so nothing is stored twice on the phone.
 */
export function createFirebase(config: FirebaseOptions, opts: FbOptions = {}): Fb {
  const app = initializeApp(config, opts.name)
  const persistence: Persistence[] =
    opts.persistence === 'memory' ? [inMemoryPersistence] : [indexedDBLocalPersistence, browserLocalPersistence]
  // initializeAuth (not getAuth) so no popup/redirect machinery loads up front: inside the Android WebView it
  // would only try to load Google's auth iframe. Web Google sign-in passes its resolver when it needs it.
  const auth = initializeAuth(app, { persistence })
  const db = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true })
  if (opts.emulatorHost) {
    connectAuthEmulator(auth, `http://${opts.emulatorHost}:${EMULATOR_PORTS.auth}`, { disableWarnings: true })
    connectFirestoreEmulator(db, opts.emulatorHost, EMULATOR_PORTS.firestore)
  }
  return { app, auth, db }
}

let main: Fb | null = null

/** The app's Firebase client, created on first use. Throws when this build has no Firebase config. */
export function firebase(): Fb {
  if (main) return main
  if (!firebaseConfig) throw new CloudError('Accounts aren’t set up in this build yet.', 'cloud/disabled')
  main = createFirebase(firebaseConfig, { emulatorHost: emulator ? emulatorHost : null })
  return main
}

/** Tears down every Firebase app (tests). */
export async function disposeFirebase(): Promise<void> {
  main = null
  await Promise.all(getApps().map((a) => deleteApp(a)))
}
