// Firebase apps, Auth and Firestore. Lazy: only ever reached through dynamic import(), so the SDK lives in its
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
import { DEFAULT_APP } from '../accounts/registry'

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

// One Firebase app per account used on this device (lib/accounts/registry: `app`). Each keeps that account's session in
// its own storage (Firebase Auth's persistence is per app name), so switching never signs anyone in again and no
// password is ever kept. Apps are made when first needed and stay until their account leaves the device.
const apps = new Map<string, Fb>()
/** the app of the account whose recipes are showing (or the one sign-in uses while nobody is signed in) */
let active: string = DEFAULT_APP

/** The Firebase client of one app, made on first use. Throws when this build has no Firebase config. */
export function fbFor(name: string): Fb {
  const have = apps.get(name)
  if (have) return have
  if (!firebaseConfig) throw new CloudError('Accounts aren’t set up in this build yet.', 'cloud/disabled')
  const fb = createFirebase(firebaseConfig, { name, emulatorHost: emulator ? emulatorHost : null })
  apps.set(name, fb)
  return fb
}

/** Makes this app the one firebase() returns: the account whose recipes are showing. */
export function setActiveApp(name: string): Fb {
  active = name
  return fbFor(name)
}

export function activeAppName(): string {
  return active
}

/** The Firebase client of the person whose recipes are showing. Throws when this build has no Firebase config. */
export function firebase(): Fb {
  return fbFor(active)
}

/** An account left this device: its app goes (signed out first by the caller). */
export async function dropApp(name: string): Promise<void> {
  const fb = apps.get(name)
  apps.delete(name)
  if (fb) await deleteApp(fb.app).catch(() => {})
}

/** Tears down every Firebase app (tests). */
export async function disposeFirebase(): Promise<void> {
  apps.clear()
  active = DEFAULT_APP
  await Promise.all(getApps().map((a) => deleteApp(a)))
}
