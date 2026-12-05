// Turns Firebase / plugin failures into sentences people can act on. Raw codes never reach the UI.

/** An error whose message is safe to show. `silent` ones (a cancelled sign-in) need no message at all. */
export class CloudError extends Error {
  code: string
  silent: boolean
  constructor(message: string, code = 'cloud/error', silent = false) {
    super(message)
    this.name = 'CloudError'
    this.code = code
    this.silent = silent
  }
}

const GENERIC = 'Something went wrong. Try again in a moment.'
export const OFFLINE = 'You’re offline. Check your connection and try again.'

const MESSAGES: Record<string, string> = {
  // Auth
  'auth/invalid-email': 'That email address doesn’t look right.',
  'auth/missing-email': 'Enter your email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/user-not-found': 'That email and password don’t match. Try again, or reset your password.',
  'auth/wrong-password': 'That email and password don’t match. Try again, or reset your password.',
  'auth/invalid-credential': 'That email and password don’t match. Try again, or reset your password.',
  'auth/invalid-login-credentials': 'That email and password don’t match. Try again, or reset your password.',
  'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead.',
  'auth/credential-already-in-use': 'That account is already linked to another sign-in.',
  'auth/account-exists-with-different-credential':
    'You already have an account with that email. Sign in the way you did before (Google or email).',
  'auth/weak-password': 'Use a password with at least 6 characters.',
  'auth/password-does-not-meet-requirements': 'That password is too simple. Try a longer one.',
  'auth/too-many-requests': 'Too many tries. Wait a minute, then try again.',
  'auth/network-request-failed': OFFLINE,
  'auth/user-disabled': 'This account has been turned off.',
  'auth/operation-not-allowed': 'That way of signing in isn’t turned on for Igloo Eats yet.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth/unauthorized-domain': 'Google sign-in isn’t set up for this website yet. Use email instead.',
  'auth/operation-not-supported-in-this-environment': 'Google sign-in doesn’t work here. Use email instead.',
  'auth/web-storage-unsupported': 'This browser blocks the storage sign-in needs. Try another browser.',
  'auth/requires-recent-login': 'For your security, sign in again first.',
  'auth/internal-error': GENERIC,
  'auth/invalid-api-key': 'Accounts aren’t set up correctly in this build.',
  'auth/app-not-authorized': 'Accounts aren’t set up correctly in this build.',
  // Firestore
  'permission-denied': 'Your account isn’t allowed to do that.',
  unauthenticated: 'You’ve been signed out. Sign in again to keep syncing.',
  unavailable: 'Can’t reach the sync service right now. Your changes are safe on this phone.',
  'deadline-exceeded': 'The sync service is slow to answer. Your changes are safe on this phone.',
  'resource-exhausted': 'The sync service is busy for today. Your changes are safe on this phone and will sync later.',
  'invalid-argument': 'One item was too big to sync.',
  // App
  'cloud/disabled': 'Accounts aren’t set up in this build yet.',
  'cloud/google-unavailable': 'Google sign-in isn’t available in this build. Use email instead.',
  'cloud/handle-invalid': 'Handles are 3 to 20 characters: lowercase letters, numbers, _ and .',
  'cloud/handle-taken': 'That handle is taken. Try another.',
  'cloud/offline': OFFLINE,
}

/** Codes that mean the person backed out on purpose: say nothing. */
const SILENT = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled', 'cloud/cancelled'])

function codeOf(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null
  if (e && typeof e.code === 'string' && e.code) return e.code
  return ''
}

/** Normalises anything thrown by Firebase, the Capacitor plugin or our own code into a CloudError. */
export function toCloudError(err: unknown): CloudError {
  if (err instanceof CloudError) return err
  const code = codeOf(err)
  const msg = String((err as { message?: unknown } | null)?.message ?? '')
  if (SILENT.has(code) || /cancel(l)?ed|canceled by the user|user cancel/i.test(msg)) {
    return new CloudError('', code || 'cloud/cancelled', true)
  }
  // Capacitor: the native plugin didn't load (no google-services.json in this build) or isn't on this platform.
  if (code === 'UNIMPLEMENTED' || /not implemented|plugin is not available/i.test(msg)) {
    return new CloudError(MESSAGES['cloud/google-unavailable'], 'cloud/google-unavailable')
  }
  // Google Sign-In without a web client id / SHA-1 (Developer console not set up), or no Google account on the phone.
  if (/developer_error|\b10\b:|WILL_BE_OVERRIDDEN|no credentials available|NoCredentialException/i.test(msg)) {
    return new CloudError(
      /no credentials/i.test(msg)
        ? 'There’s no Google account on this phone. Add one in Android settings, or use email.'
        : 'Google sign-in isn’t set up for this build yet. Use email instead.',
      'cloud/google-unavailable',
    )
  }
  if (code && MESSAGES[code]) return new CloudError(MESSAGES[code], code)
  // Firestore codes sometimes arrive prefixed ("firestore/unavailable").
  const bare = code.replace(/^firestore\//, '')
  if (bare && MESSAGES[bare]) return new CloudError(MESSAGES[bare], bare)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return new CloudError(OFFLINE, 'cloud/offline')
  return new CloudError(GENERIC, code || 'cloud/error')
}

/** The sentence to show for an error, or null when nothing should be shown. */
export function friendlyMessage(err: unknown): string | null {
  const e = toCloudError(err)
  return e.silent ? null : e.message
}
