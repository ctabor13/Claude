// The signed-in session: Firebase Auth, the person's profile, and the sync engine. Lazy (loaded by auth.ts).
//
// Google on Android: Google refuses OAuth inside WebViews, so @capacitor-firebase/authentication signs in natively
// (skipNativeAuth: true in capacitor.config.ts) and hands back an ID token, and the Firebase JS SDK signs in with
// it (signInWithCredential). On the web, a popup. Email + password is plain JS SDK everywhere.
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updateProfile,
  type User,
} from 'firebase/auth'
import { useData } from '../../store/data'
import { load, remove, save } from '../persist'
import { isNative } from '../platform'
import { emptiesCookbooks, takeSnapshot } from '../safety'
import { useAuth, type CloudUser } from './auth'
import { CloudError } from './errors'
import { firebase } from './firebase'
import { devicePhotos } from './images'
import { claimHandle, ensureProfile, handleStatus, updateProfileFields } from './profiles'
import { SyncEngine, type LocalSide } from './sync'
import { idleSync, syncControls, useSync } from './syncStatus'
import { forgetUserHint, saveUserHint } from './hint'

let started = false
let engine: SyncEngine | null = null
let engineUid: string | null = null
/** Name typed at sign-up, for the profile created right after. */
let pendingName: string | null = null

let lastSyncCopy = 0

/** The app's store, as the sync engine sees it. */
const appLocal: LocalSide = {
  get: () => useData.getState(),
  subscribe: (fn) => useData.subscribe(fn),
  apply: (patch) => {
    // A copy first when a change from another device takes several recipes out of their cookbooks (lib/safety).
    const cur = useData.getState()
    if (emptiesCookbooks(cur, patch) && Date.now() - lastSyncCopy > 30 * 60_000) {
      lastSyncCopy = Date.now()
      void takeSnapshot('sync', cur)
    }
    useData.getState().applyRemote(patch)
  },
  replace: (data) => {
    void takeSnapshot('sync', useData.getState())
    useData.getState().replaceAll(data)
  },
}

export function startSession(): void {
  if (started) return
  started = true
  const { auth } = firebase()
  onAuthStateChanged(auth, (user) => void onUser(user))
}

function toCloudUser(u: User, handle: string | null): CloudUser {
  return { uid: u.uid, email: u.email, displayName: u.displayName || pendingName, photoURL: u.photoURL, handle }
}

async function onUser(user: User | null): Promise<void> {
  if (!user) {
    stopEngine()
    forgetUserHint()
    useAuth.setState({ status: 'signedOut', user: null, profileReady: false })
    return
  }
  const prev = useAuth.getState().user
  const handle = prev?.uid === user.uid ? prev.handle : null
  const cu = toCloudUser(user, handle)
  useAuth.setState({ status: 'signedIn', user: cu, profileReady: prev?.uid === user.uid && useAuth.getState().profileReady })
  saveUserHint(cu)
  void startEngine(user.uid)
  void loadProfile(user)
}

/**
 * Reads (or creates) the profile, retrying: right after sign-in Firestore can still be sending the previous
 * credentials for a moment (the rules then refuse), and at launch the phone may be offline.
 */
async function loadProfile(user: User): Promise<void> {
  for (const wait of [0, 400, 1500, 4000, 10_000, 30_000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    if (useAuth.getState().user?.uid !== user.uid) return
    try {
      const p = await ensureProfile(firebase().db, { uid: user.uid, displayName: user.displayName || pendingName, photoURL: user.photoURL })
      if (useAuth.getState().user?.uid !== user.uid) return
      const next = { ...toCloudUser(user, p.handle), displayName: user.displayName || p.displayName || pendingName }
      useAuth.setState({ user: next, profileReady: true })
      saveUserHint(next)
      return
    } catch {
      /* try again shortly; the cached handle stays meanwhile */
    }
  }
}

async function startEngine(uid: string): Promise<void> {
  if (engine && engineUid === uid) return
  stopEngine()
  engineUid = uid
  await whenDataReady()
  if (engineUid !== uid) return
  const e = new SyncEngine({ db: firebase().db, uid, local: appLocal, kv: { load, save, remove }, photos: devicePhotos })
  engine = e
  e.subscribe((s) => useSync.setState(s))
  syncControls.choose = (mode) => e.choose(mode)
  syncControls.retry = () => e.retry()
  useSync.setState(e.snapshot)
  await e.start()
}

function stopEngine(): void {
  engine?.stop()
  engine = null
  engineUid = null
  syncControls.choose = async () => {}
  syncControls.retry = () => {}
  useSync.setState(idleSync)
}

function whenDataReady(): Promise<void> {
  return new Promise((resolve) => {
    if (useData.getState().ready) return resolve()
    const stop = useData.subscribe((s) => {
      if (!s.ready) return
      stop()
      resolve()
    })
  })
}

// ---------------------------------------------------------------------------
// Actions (called through useAuth)
// ---------------------------------------------------------------------------

export async function signInWithEmail(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(firebase().auth, email.trim(), password)
}

export async function signUpWithEmail(email: string, password: string, name?: string): Promise<void> {
  pendingName = name?.trim() || null
  const { user } = await createUserWithEmailAndPassword(firebase().auth, email.trim(), password)
  if (pendingName) {
    await updateProfile(user, { displayName: pendingName }).catch(() => {})
    await updateProfileFields(firebase().db, user.uid, { displayName: pendingName }).catch(() => {})
    const cur = useAuth.getState().user
    if (cur?.uid === user.uid) useAuth.setState({ user: { ...cur, displayName: pendingName } })
  }
}

export async function resetPassword(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(firebase().auth, email.trim())
  } catch (err) {
    // Don't reveal whether an account exists.
    if ((err as { code?: string }).code === 'auth/user-not-found') return
    throw err
  }
}

export async function signInWithGoogle(): Promise<void> {
  const { auth } = firebase()
  if (!isNative) {
    await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver)
    return
  }
  const { Capacitor } = await import('@capacitor/core')
  // The native plugin only loads when the APK was built with google-services.json.
  if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
    throw new CloudError('Google sign-in isn’t available in this build. Use email instead.', 'cloud/google-unavailable')
  }
  const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
  const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true })
  const idToken = result.credential?.idToken
  if (!idToken) throw new CloudError('Google didn’t confirm the sign-in. Try again.', 'cloud/google-no-token')
  await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
}

export async function signOut(): Promise<void> {
  // This phone stops getting the account's notifications (needs the account, so before signing out).
  await import('./push').then((m) => m.forgetPushDevice()).catch(() => {})
  const e = engine
  stopEngine()
  // This device's bookkeeping for the account goes; its recipes stay. Signing in again asks how to combine them.
  await e?.forget()
  await fbSignOut(firebase().auth)
  if (isNative) {
    // Lets the account picker show next time. Fails quietly when the plugin isn't in this build.
    try {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
      await FirebaseAuthentication.signOut()
    } catch {
      /* not signed in natively, or no plugin */
    }
  }
}

export async function setHandle(input: string): Promise<void> {
  const cur = useAuth.getState().user
  if (!cur) throw new CloudError('Sign in first.', 'unauthenticated')
  const handle = await claimHandle(firebase().db, cur.uid, input)
  const next = { ...cur, handle }
  useAuth.setState({ user: next, profileReady: true })
  saveUserHint(next)
}

export async function checkHandle(handle: string): Promise<'free' | 'mine' | 'taken'> {
  const cur = useAuth.getState().user
  if (!cur) throw new CloudError('Sign in first.', 'unauthenticated')
  return handleStatus(firebase().db, cur.uid, handle)
}
