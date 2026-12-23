// Accounts, as the UI sees them. Main bundle: a small zustand store whose actions load the Firebase-backed
// session module (./session) on first use, so nothing heavy loads until someone signs in.
import { create } from 'zustand'
import { cloudEnabled } from './config'
import { CloudError, toCloudError } from './errors'
import type * as Session from './session'

export type AuthStatus = 'disabled' | 'loading' | 'signedOut' | 'signedIn'

export interface CloudUser {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  /** @handle without the "@"; null until chosen */
  handle: string | null
}

export interface AuthState {
  status: AuthStatus
  user: CloudUser | null
  /** the profile document has been read, so `user.handle` is known */
  profileReady: boolean
  /**
   * Every sign-in adds the account to this device (beside any already here) and shows its recipes. Native Google
   * sign-in on Android (popup on the web). Throws CloudError; a cancelled sign-in throws a silent one.
   */
  signInWithGoogle(): Promise<void>
  signInWithEmail(email: string, password: string): Promise<void>
  signUpWithEmail(email: string, password: string, name?: string): Promise<void>
  /** Sends a reset email. Succeeds without saying whether the account exists. */
  resetPassword(email: string): Promise<void>
  /**
   * Signs the person showing out of this device: their recipes stay here as the device's own; other accounts saved here
   * stay too. (Switching and removing accounts: ./accounts.)
   */
  signOut(): Promise<void>
  /** Claims a unique @handle (3-20 of a-z 0-9 _ .). Throws CloudError 'cloud/handle-taken' / 'cloud/handle-invalid'. */
  setHandle(handle: string): Promise<void>
  /** Is this handle free for the signed-in user? */
  checkHandle(handle: string): Promise<'free' | 'mine' | 'taken'>
}

let sessionModule: Promise<typeof Session> | null = null

/** Loads (once) and starts the Firebase-backed session. */
export function loadSession(): Promise<typeof Session> {
  if (!cloudEnabled) return Promise.reject(new CloudError('Accounts aren’t set up in this build yet.', 'cloud/disabled'))
  sessionModule ??= import('./session')
    .then((m) => {
      m.startSession()
      return m
    })
    .catch((err: unknown) => {
      sessionModule = null
      throw err
    })
  return sessionModule
}

/** Runs a session call; every failure comes out as a CloudError with a sentence fit for the UI. */
async function call<T>(fn: (s: typeof Session) => Promise<T>): Promise<T> {
  try {
    return await fn(await loadSession())
  } catch (err) {
    throw toCloudError(err)
  }
}

export const useAuth = create<AuthState>()(() => ({
  status: cloudEnabled ? 'signedOut' : 'disabled',
  user: null,
  profileReady: false,
  signInWithGoogle: () => call((s) => s.signInWithGoogle()),
  signInWithEmail: (email, password) => call((s) => s.signInWithEmail(email, password)),
  signUpWithEmail: (email, password, name) => call((s) => s.signUpWithEmail(email, password, name)),
  resetPassword: (email) => call((s) => s.resetPassword(email)),
  signOut: () => call((s) => s.signOut()),
  setHandle: (handle) => call((s) => s.setHandle(handle)),
  checkHandle: (handle) => call((s) => s.checkHandle(handle)),
}))
