// Firebase settings for accounts + cloud sync. The one place the app learns which Firebase project to use.
//
// The config comes from, in order:
//   1. Emulator mode (VITE_FIREBASE_EMULATOR=1): a demo project wired to the local Auth + Firestore emulators.
//   2. PASTED_CONFIG below: the "firebaseConfig" snippet of a Web app in the Firebase console, if you prefer that.
//   3. android/app/google-services.json, read at build time (see README, "Setting up accounts (Firebase)").
// None of them: firebaseConfig is null, accounts are off, and no Firebase code is ever loaded.
//
// Type-only import: this module is in the main bundle and must not pull the Firebase SDK in.
import type { FirebaseOptions } from 'firebase/app'

/** Paste a Web app's config here to override google-services.json. Values are not secrets (rules protect the data). */
const PASTED_CONFIG: FirebaseOptions | null = null

/** The Android package id; picks the right client out of google-services.json. */
export const ANDROID_PACKAGE = 'app.mise.recipes'

/** Shape of the parts of google-services.json we read. */
export interface GoogleServicesJson {
  project_info?: { project_number?: string; project_id?: string; storage_bucket?: string }
  client?: {
    client_info?: { mobilesdk_app_id?: string; android_client_info?: { package_name?: string } }
    api_key?: { current_key?: string }[]
  }[]
}

/** Turns google-services.json into Firebase JS SDK options. Null when it lacks the essentials. */
export function configFromGoogleServices(json: GoogleServicesJson | null | undefined, pkg = ANDROID_PACKAGE): FirebaseOptions | null {
  const projectId = json?.project_info?.project_id
  const clients = json?.client ?? []
  const client = clients.find((c) => c.client_info?.android_client_info?.package_name === pkg) ?? clients[0]
  const apiKey = client?.api_key?.find((k) => k.current_key)?.current_key
  if (!projectId || !apiKey) return null
  const out: FirebaseOptions = { apiKey, authDomain: `${projectId}.firebaseapp.com`, projectId }
  if (json?.project_info?.project_number) out.messagingSenderId = json.project_info.project_number
  if (json?.project_info?.storage_bucket) out.storageBucket = json.project_info.storage_bucket
  if (client?.client_info?.mobilesdk_app_id) out.appId = client.client_info.mobilesdk_app_id
  return out
}

// Build time: Vite inlines android/app/google-services.json when the file exists (a glob that matches nothing is {}).
const servicesFiles = import.meta.glob<GoogleServicesJson>('../../../android/app/google-services.json', {
  eager: true,
  import: 'default',
})

/** Local emulators (dev + tests). */
export const emulator: boolean = !!import.meta.env.VITE_FIREBASE_EMULATOR
export const emulatorHost: string = (import.meta.env.VITE_FIREBASE_EMULATOR_HOST as string | undefined) || '127.0.0.1'
export const EMULATOR_PORTS = { auth: 9099, firestore: 8080 } as const

export const DEMO_CONFIG: FirebaseOptions = {
  apiKey: 'demo-igloo-key',
  authDomain: 'demo-igloo.firebaseapp.com',
  projectId: 'demo-igloo',
  appId: '1:000000000000:web:demo',
}

export const firebaseConfig: FirebaseOptions | null = emulator
  ? DEMO_CONFIG
  : (PASTED_CONFIG ?? configFromGoogleServices(Object.values(servicesFiles)[0]))

/** True when this build can sign people in. */
export const cloudEnabled = firebaseConfig !== null
