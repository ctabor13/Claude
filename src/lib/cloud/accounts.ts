// The accounts on this device, as the UI sees them (main bundle). The work is in ./session, loaded on first use.
//
//   useAccounts             the saved accounts and whose recipes are showing (lib/accounts/registry)
//   useAccountUI            the switcher sheet, "Who's cooking?", the sign-in sheet (first sign-in, adding an account,
//                           signing in again), the remove question, and the curtain that covers a switch
//   switchAccount(uid)      one tap: the curtain, then the switch; the sign-in sheet if that session has ended here
//   addAccount()            the sign-in sheet, for an account beside the ones already here
//   removeFromDevice(uid)   signs it out here and deletes its recipes from this device (askRemove asks first)
//
// Sharing a device is trust-based: anyone holding it can switch into any account saved on it. The UI says so wherever
// accounts are added.
import { create } from 'zustand'
import { useNav } from '../../store/nav'
import { useGrocerySelection, usePlanSelection, useSelection } from '../../store/selection'
import { toast } from '../../store/toast'
import { load } from '../persist'
import { reduceMotionNow } from '../motionPref'
import {
  accountName, asksWhosCooking, changeRegistry, findAccount, readRegistry, syncStateKey, type SavedAccount,
} from '../accounts/registry'
import { loadSession } from './auth'
import { friendlyMessage } from './errors'
import { useSync } from './syncStatus'

export { accountName, firstName, useAccounts, type SavedAccount } from '../accounts/registry'

export interface SignInIntent {
  /** 'signin': nobody's account is here yet; 'add': another account beside them; 'again': a session that ended here */
  kind: 'signin' | 'add' | 'again'
  email?: string
  uid?: string
}

export interface Curtain {
  id: number
  /** who comes on screen (null: this device's own recipes, nobody signed in) */
  to: SavedAccount | null
  /** 'cover': fading in while the switch happens; 'done': the new person's recipes are showing */
  stage: 'cover' | 'done'
}

interface AccountUI {
  switcher: boolean
  signIn: SignInIntent | null
  /** the uid "Remove from this device" is asking about */
  remove: string | null
  /** "Who's cooking?" */
  picker: boolean
  curtain: Curtain | null
}

export const useAccountUI = create<AccountUI>()(() => ({ switcher: false, signIn: null, remove: null, picker: false, curtain: null }))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// The curtain: a brief cross-fade with the new person's avatar ("Switched to Karen") while the recipes swap behind it
// ---------------------------------------------------------------------------

let curtainSeq = 0
let curtainTimer: ReturnType<typeof setTimeout> | undefined

export const curtain = {
  /** Covers the screen for a switch to `to`. Resolves once it is covered and the screens on top have closed. */
  async cover(to: SavedAccount | null): Promise<number> {
    clearTimeout(curtainTimer)
    const id = ++curtainSeq
    useAccountUI.setState({ curtain: { id, to, stage: 'cover' }, switcher: false, picker: false })
    await sleep(reduceMotionNow() ? 90 : 260)
    closeScreens()
    return id
  },
  /** The new recipes are in: says so, then lifts. */
  done(id: number): void {
    const c = useAccountUI.getState().curtain
    if (!c || c.id !== id) return
    useAccountUI.setState({ curtain: { ...c, stage: 'done' } })
    curtainTimer = setTimeout(() => curtain.clear(id), reduceMotionNow() ? 700 : 950)
  },
  /** Lifts it now (a switch that failed). */
  clear(id?: number): void {
    const c = useAccountUI.getState().curtain
    if (!c || (id !== undefined && c.id !== id)) return
    clearTimeout(curtainTimer)
    useAccountUI.setState({ curtain: null })
  },
}

/** Screens and selections that belong to the last person's recipes close (Settings stays, if that's where it started). */
function closeScreens() {
  const nav = useNav.getState()
  const keep = nav.stack[0]?.route.name === 'settings' ? nav.stack.slice(0, 1) : []
  useNav.setState({ stack: keep, addOpen: false, importText: null, importImage: null, importAsText: null, libraryTag: null })
  for (const s of [useSelection, usePlanSelection, useGrocerySelection]) s.getState().clear()
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export function openSwitcher(): void {
  useAccountUI.setState({ switcher: true })
}

export function closeSwitcher(): void {
  useAccountUI.setState({ switcher: false })
}

/** The sign-in sheet: the first account on this device, or another beside the ones here. */
export function addAccount(): void {
  const kind = readRegistry().accounts.length ? 'add' : 'signin'
  useAccountUI.setState({ switcher: false, picker: false, signIn: { kind } })
}

/** The sign-in sheet for an account whose session here ended, its email filled in. */
export function signInAgain(uid: string): void {
  const a = findAccount(readRegistry(), uid)
  useAccountUI.setState({ switcher: false, picker: false, signIn: { kind: 'again', uid, email: a?.email ?? undefined } })
}

export function closeSignIn(): void {
  useAccountUI.setState({ signIn: null })
}

/** One tap: shows that person's recipes and picks up their sync where it left off. */
export async function switchAccount(uid: string): Promise<void> {
  const reg = readRegistry()
  const to = findAccount(reg, uid)
  if (!to) return
  if (to.expired) return signInAgain(uid)
  if (reg.active === uid) {
    useAccountUI.setState({ switcher: false, picker: false })
    return
  }
  try {
    const s = await loadSession()
    const result = await s.switchTo(uid)
    if (result === 'signIn') signInAgain(uid)
  } catch (err) {
    curtain.clear()
    toast({ text: friendlyMessage(err) ?? 'Couldn’t switch accounts. Try again.', icon: 'info' })
  }
}

/** Asks before "Remove from this device". */
export function askRemove(uid: string): void {
  useAccountUI.setState({ remove: uid, switcher: false })
}

/** Signs the account out here and deletes its recipes from this device. They stay in the account. */
export async function removeFromDevice(uid: string): Promise<void> {
  useAccountUI.setState({ remove: null })
  const name = accountName(findAccount(readRegistry(), uid))
  try {
    const s = await loadSession()
    await s.removeAccount(uid)
    toast({ text: `${name} is no longer on this device`, icon: 'check' })
  } catch (err) {
    curtain.clear()
    toast({ text: friendlyMessage(err) ?? 'Couldn’t remove that account. Try again.', icon: 'info' })
  }
}

/** Changes made on this device that haven't reached that account yet (they would be lost with its recipes here). */
export async function unsyncedChanges(uid: string): Promise<number> {
  const reg = readRegistry()
  if (reg.active === uid) return useSync.getState().pending
  const st = await load<{ entries?: Record<string, Record<string, { p?: 1 }>>; hold?: Record<string, unknown> }>(syncStateKey(uid)).catch(() => undefined)
  let n = Object.keys(st?.hold ?? {}).length
  for (const kind of Object.values(st?.entries ?? {})) for (const e of Object.values(kind)) if (e?.p) n++
  return n
}

// ---------------------------------------------------------------------------
// "Who's cooking?"
// ---------------------------------------------------------------------------

export function setWhosCooking(on: boolean): void {
  changeRegistry((r) => ({ ...r, whosCooking: on }))
}

export function closePicker(): void {
  useAccountUI.setState({ picker: false })
}

/** At launch, and back after a long while away (a kitchen screen left open): the picker, when it's on. */
export function initWhosCooking(): void {
  if (asksWhosCooking(readRegistry())) useAccountUI.setState({ picker: true })
  let hiddenAt = 0
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS && asksWhosCooking(readRegistry()) && !useAccountUI.getState().curtain) {
      useAccountUI.setState({ picker: true })
    }
  })
}

/** Away this long counts as opening the app again. */
const AWAY_MS = 30 * 60_000
