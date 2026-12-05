// A small note in localStorage saying who was signed in, so a launch can show the account straight away and only
// loads Firebase when there is a session to resume. Main bundle; never throws (storage can be blocked).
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

export function saveUserHint(u: CloudUser): void {
  set(USER_KEY, JSON.stringify(u))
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
