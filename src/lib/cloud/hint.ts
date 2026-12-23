// Small notes in localStorage. Main bundle; never throws (storage can be blocked).
// The note of who was signed in is from before accounts sat side by side: lib/accounts/registry reads it once, to turn
// that account into the first saved account, and forgets it.
import type { CloudUser } from './auth'

const USER_KEY = 'mise:cloud:user'
const ASKED_KEY = 'mise:cloud:handleAsked:'

function get(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function set(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* blocked: the app simply loads Firebase to find out */
  }
}

export function readUserHint(): CloudUser | null {
  try {
    const v = JSON.parse(get(USER_KEY) ?? 'null') as CloudUser | null
    return v && typeof v.uid === 'string' ? v : null
  } catch {
    return null
  }
}

export function forgetUserHint(): void {
  set(USER_KEY, null)
}

/** The handle prompt shows once per account on this device. */
export function handleAsked(uid: string): boolean {
  return get(ASKED_KEY + uid) === '1'
}

export function markHandleAsked(uid: string): void {
  set(ASKED_KEY + uid, '1')
}
