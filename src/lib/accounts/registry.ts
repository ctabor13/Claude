// The accounts used on this device, and whose recipes are showing. Main bundle, tiny and synchronous (localStorage),
// so a launch knows at once whose data to open and whose session to resume, without loading Firebase.
//
// Nothing secret is kept here: no passwords, no tokens. Each account's Firebase session lives in its own named Firebase
// app, which keeps it in that app's own storage (lib/cloud/firebase.ts); `app` says which one.
//
// Each account's recipes live under their own key in persist (slotKey): 'data:<uid>'. 'data' is this device's own
// recipes, the ones it shows while nobody is signed in (and, before accounts sat side by side, everyone's).
import { create } from 'zustand'
import type { CloudUser } from '../cloud/auth'
import { forgetUserHint, readUserHint } from '../cloud/hint'

export interface SavedAccount {
  uid: string
  /** the Firebase app whose own storage keeps this account's session ('[DEFAULT]' for the one from before) */
  app: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  /** @handle without the "@" */
  handle: string | null
  /** added to this device (ms): lists keep this order, so tiles stay where people expect them */
  addedAt: number
  /** last switched to (ms) */
  usedAt: number
  /** its session here ended (password changed, signed out everywhere): it needs signing in again */
  expired?: boolean
}

export interface Registry {
  v: 1
  /** whose data is showing: an account's uid, or null for this device's own recipes (nobody signed in) */
  active: string | null
  accounts: SavedAccount[]
  /** "Who's cooking?": on a shared device, ask at launch when two or more accounts are saved */
  whosCooking: boolean
  /** the account whose recipes still sit under the old single 'data' key; moved on the next open (lib/accounts/slots) */
  legacy?: string
}

export const DEFAULT_APP = '[DEFAULT]'
const KEY = 'mise:accounts'

/** Where an owner's recipes are kept in persist: an account's own key, or 'data' for this device's own. */
export const slotKey = (owner: string | null): string => (owner ? `data:${owner}` : 'data')
/** The owner a slot key belongs to (null: this device's own). */
export const slotOwner = (key: string): string | null => (key.startsWith('data:') ? key.slice(5) : null)
/** The sync engine's bookkeeping for an account on this device (lib/cloud/sync). */
export const syncStateKey = (uid: string): string => `cloud:sync:${uid}`
/** What earlier copies (lib/safety) say they belong to. */
export const ownerTag = (owner: string | null): string => owner ?? 'device'

export function emptyRegistry(): Registry {
  return { v: 1, active: null, accounts: [], whosCooking: false }
}

// ---------------------------------------------------------------------------
// Pure operations (unit-tested in registry.test.ts)
// ---------------------------------------------------------------------------

/** The registry a device signed in before accounts sat side by side starts with: that account, its data still at 'data'. */
export function fromLegacyHint(hint: CloudUser | null, now: number): Registry {
  const r = emptyRegistry()
  if (!hint) return r
  const acct: SavedAccount = {
    uid: hint.uid,
    app: DEFAULT_APP,
    email: hint.email,
    displayName: hint.displayName,
    photoURL: hint.photoURL,
    handle: hint.handle,
    addedAt: now,
    usedAt: now,
  }
  return { ...r, active: hint.uid, accounts: [acct], legacy: hint.uid }
}

export type AccountInfo = Pick<SavedAccount, 'uid'> & Partial<Omit<SavedAccount, 'uid'>>

/** Adds an account, or updates what is known about it (its place in the list stays). */
export function upsertAccount(r: Registry, info: AccountInfo & { app: string }, now: number): Registry {
  const i = r.accounts.findIndex((a) => a.uid === info.uid)
  if (i === -1) {
    const acct: SavedAccount = {
      email: null,
      displayName: null,
      photoURL: null,
      handle: null,
      addedAt: now,
      usedAt: now,
      ...info,
    }
    return { ...r, accounts: [...r.accounts, acct] }
  }
  const accounts = [...r.accounts]
  accounts[i] = { ...accounts[i], ...info }
  return { ...r, accounts }
}

/** Updates an account that is already saved; unknown uids are left alone. */
export function updateAccount(r: Registry, uid: string, patch: Partial<Omit<SavedAccount, 'uid'>>): Registry {
  const i = r.accounts.findIndex((a) => a.uid === uid)
  if (i === -1) return r
  const next = { ...r.accounts[i], ...patch }
  if (patch.expired === false) delete next.expired
  const accounts = [...r.accounts]
  accounts[i] = next
  return { ...r, accounts }
}

/** Takes an account off the device's list (and off the screen, if it was showing). */
export function removeAccount(r: Registry, uid: string): Registry {
  const next: Registry = { ...r, accounts: r.accounts.filter((a) => a.uid !== uid) }
  if (next.active === uid) next.active = null
  if (next.legacy === uid) delete next.legacy
  return next
}

/** Shows this account's recipes (or this device's own, with null). */
export function setActive(r: Registry, uid: string | null, now: number): Registry {
  const next: Registry = { ...r, active: uid }
  return uid ? updateAccount(next, uid, { usedAt: now }) : next
}

export function findAccount(r: Registry, uid: string | null | undefined): SavedAccount | null {
  return (uid && r.accounts.find((a) => a.uid === uid)) || null
}

export function activeAccount(r: Registry): SavedAccount | null {
  return findAccount(r, r.active)
}

/** The account to show next when this one leaves: the most recently used other one that can still be opened. */
export function nextAccount(r: Registry, leaving: string): SavedAccount | null {
  return [...r.accounts].filter((a) => a.uid !== leaving && !a.expired).sort((a, b) => b.usedAt - a.usedAt)[0] ?? null
}

/** A Firebase app name no saved account uses: '[DEFAULT]' while it is free (as on every device before), else a new one. */
export function freeAppName(r: Registry, random: () => string, taken: Iterable<string> = []): string {
  const used = new Set([...r.accounts.map((a) => a.app), ...taken])
  if (!used.has(DEFAULT_APP)) return DEFAULT_APP
  let name = `acct-${random()}`
  while (used.has(name)) name = `acct-${random()}`
  return name
}

/** "Who's cooking?" shows at launch: switched on, and two or more accounts to pick from. */
export function asksWhosCooking(r: Registry): boolean {
  return r.whosCooking && r.accounts.length >= 2
}

/** A display name for an account: its name, else the part of its email before the @. */
export function accountName(a: Pick<SavedAccount, 'displayName' | 'email'> | null | undefined): string {
  return a?.displayName?.trim() || a?.email?.split('@')[0] || 'Someone'
}

/** First name, for short labels ("Switched to Karen"). */
export function firstName(a: Pick<SavedAccount, 'displayName' | 'email'> | null | undefined): string {
  return accountName(a).split(/\s+/)[0]
}

export function cloudUserOf(a: SavedAccount): CloudUser {
  return { uid: a.uid, email: a.email, displayName: a.displayName, photoURL: a.photoURL, handle: a.handle }
}

function isRegistry(v: unknown): v is Registry {
  const r = v as Registry | null
  return (
    !!r &&
    r.v === 1 &&
    Array.isArray(r.accounts) &&
    r.accounts.every((a) => a && typeof a.uid === 'string' && typeof a.app === 'string') &&
    (r.active === null || typeof r.active === 'string')
  )
}

// ---------------------------------------------------------------------------
// Storage: localStorage (memory where it is refused), and a store for the UI
// ---------------------------------------------------------------------------

function readStored(): Registry | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as unknown
    return isRegistry(v) ? { ...v, whosCooking: !!v.whosCooking } : null
  } catch {
    return null
  }
}

function writeStored(r: Registry) {
  try {
    localStorage.setItem(KEY, JSON.stringify(r))
  } catch {
    /* blocked: kept in memory for this session */
  }
}

let cached: Registry | null = null

/** The registry; the first read on a device signed in before turns its one account into the first saved account. */
export function readRegistry(): Registry {
  if (cached) return cached
  let r = readStored()
  if (!r) {
    r = fromLegacyHint(readUserHint(), Date.now())
    writeStored(r)
    forgetUserHint()
  }
  // An active uid that isn't saved (a hand-edited or half-written registry) shows this device's own recipes instead.
  if (r.active && !findAccount(r, r.active)) r = { ...r, active: null }
  cached = r
  return r
}

/** Saves the registry and tells the UI. */
export function writeRegistry(r: Registry): Registry {
  cached = r
  writeStored(r)
  useAccounts.setState(r, true)
  return r
}

/** Applies a change to the registry and saves it. */
export function changeRegistry(fn: (r: Registry) => Registry): Registry {
  return writeRegistry(fn(readRegistry()))
}

/** The saved accounts, for the UI (kept in step with every write). */
export const useAccounts = create<Registry>()(() => emptyRegistry())

/** Loads the registry into the UI store. Called once at start-up (lib/cloud initCloud, the data store's hydrate). */
export function initAccounts(): Registry {
  const r = readRegistry()
  if (useAccounts.getState() !== r) useAccounts.setState(r, true)
  return r
}

/** Tests: forget the cached registry. */
export function resetRegistryForTests(): void {
  cached = null
  useAccounts.setState(emptyRegistry(), true)
}

// ---------------------------------------------------------------------------
// The account epoch: bumped whenever whose data is showing changes, so modules that keep a Firestore handle around
// (social, links, the showcase) take a fresh one for the new person instead of the last person's.
// ---------------------------------------------------------------------------

let epoch = 0
export const accountEpoch = (): number => epoch
export function bumpAccountEpoch(): number {
  return ++epoch
}
