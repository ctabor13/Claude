// The accounts on this device and the signed-in session: Firebase Auth, the person's profile, and the sync engine.
// Lazy (loaded by auth.ts).
//
// Every account used on this device keeps its own Firebase session, side by side: one named Firebase app each
// (./firebase fbFor), which keeps that session in its own storage. No password is ever stored. The registry
// (lib/accounts/registry) lists them and says whose recipes are showing; each person's recipes are kept under their own
// key (lib/accounts/slots). Switching (activate):
//   1. this device stops getting the outgoing person's notifications (their device registration is removed)
//   2. everything that follows the person stops: social, links, push and the showcase follow useAuth; sync stops here
//   3. the outgoing recipes are saved under their own key, and the incoming person's show at once
//   4. the incoming person's session takes over: their sync resumes from its own bookkeeping, nothing asked
// In a household (lib/cloud/household) the plan and list are the household's: the person's own engine leaves them alone,
// and a second engine keeps them in step with households/{hid}. Two people in the same household switch without the
// plan and list changing at all: both slots show the same ones (useData.shared).
// Signing in adds an account (on a fresh app). The first one on a device takes the device's own recipes with it (and
// may ask how they join the account); any later one starts with its own recipes from the cloud, asking nothing.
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
import { buildSeed } from '../../data/load'
import { defaultSettings, emptyData, useData, type Data, type Lists } from '../../store/data'
import { load, remove, save } from '../persist'
import { isNative } from '../platform'
import { uid as randomId } from '../id'
import { deleteImage } from '../images'
import { pinSlot, unpinSlot } from '../photoPins'
import { dailySnapshot, dropSnapshots, emptiesCookbooks, takeSnapshot } from '../safety'
import {
  activeAccount, bumpAccountEpoch, changeRegistry, cloudUserOf, findAccount, freeAppName, nextAccount, ownerTag, readRegistry,
  removeAccount as unlist, setActive, slotKey, syncStateKey, updateAccount, upsertAccount, type SavedAccount,
} from '../accounts/registry'
import { photoRefsOf } from '../accounts/slots'
import { curtain } from './accounts'
import { useAuth, type CloudUser } from './auth'
import { isSampleOnly } from './core'
import { CloudError } from './errors'
import { dropApp, fbFor, setActiveApp, type Fb } from './firebase'
import { devicePhotos } from './images'
import { claimHandle, ensureProfile, handleStatus, updateProfileFields } from './profiles'
import { SyncEngine, type LocalSide, type SyncScope } from './sync'
import { idleSync, syncControls, useSync } from './syncStatus'
import { emptyState, isSyncState, type SyncState } from './core'
import { householdStateKey, listsKey, loadLists, readHousehold, withHouseholdLists, writeHousehold, type CachedHousehold } from './household/local'
import { combineLists, sharedLists } from './household/model'
import { householdScope } from './household/scope'
import { reportHouseholdSync } from './household'

let started = false
let engine: SyncEngine | null = null
let engineUid: string | null = null
let engineOff: (() => void) | null = null
/** stops listening to the showing account's sign-in state */
let unwatch: (() => void) | null = null
/** the app a sign-in happens on: not any saved account's */
let pendingApp: string | null = null
/** Name typed at sign-up, for the profile created right after. */
let pendingName: string | null = null

let lastSyncCopy = 0

/** Account changes happen one at a time (a switch, adding, removing, signing out). */
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | void> => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))])

/**
 * The app's store, as the sync engine for the recipes under `key` sees it. A change from the cloud only ever lands in
 * that person's recipes: once someone else's are showing, nothing more is applied (and the engine is stopped).
 */
function localFor(key: string): LocalSide {
  const mine = () => useData.getState().slot === key
  return {
    live: mine,
    get: () => useData.getState(),
    subscribe: (fn) =>
      useData.subscribe((s) => {
        if (s.slot === key) fn()
      }),
    apply: (patch) => {
      if (!mine()) return
      // A copy first when a change from another device takes several recipes out of their cookbooks (lib/safety).
      const cur = useData.getState()
      if (emptiesCookbooks(cur, patch) && Date.now() - lastSyncCopy > 30 * 60_000) {
        lastSyncCopy = Date.now()
        void takeSnapshot('sync', cur)
      }
      useData.getState().applyRemote(patch)
    },
    replace: (data) => {
      if (!mine()) return
      void takeSnapshot('sync', useData.getState())
      useData.getState().replaceAll(data)
    },
  }
}

/**
 * The store as a household's engine sees it: only the plan and list, made fit for the household's rules, and only
 * while they are that household's on that person's slot (switching to someone in another household stops it).
 */
function householdLocal(key: string, lists: string): LocalSide {
  const mine = () => {
    const s = useData.getState()
    return s.slot === key && s.shared === lists
  }
  return {
    live: mine,
    get: () => sharedLists(useData.getState()),
    subscribe: (fn) =>
      useData.subscribe((s) => {
        if (s.slot === key && s.shared === lists) fn()
      }),
    apply: (patch) => {
      if (mine()) useData.getState().applyRemote({ plan: patch.plan, groceries: patch.groceries })
    },
    replace: (data) => {
      if (mine()) useData.getState().replaceLists({ plan: data.plan, groceries: data.groceries })
    },
  }
}

export function startSession(): void {
  if (started) return
  started = true
  watchActive()
  void adoptOrphan()
  if (isNative) void cleanupStalePush()
}

function toCloudUser(u: User, handle: string | null): CloudUser {
  return { uid: u.uid, email: u.email, displayName: u.displayName || pendingName, photoURL: u.photoURL, handle }
}

/** What the registry remembers about an account (shown in the switcher before Firebase loads). */
function remember(cu: CloudUser): void {
  changeRegistry((r) =>
    updateAccount(r, cu.uid, { email: cu.email, displayName: cu.displayName, photoURL: cu.photoURL, handle: cu.handle }),
  )
}

/** Follows the sign-in state of the account whose recipes are showing. */
function watchActive(): void {
  unwatch?.()
  unwatch = null
  const acct = activeAccount(readRegistry())
  if (!acct) {
    useAuth.setState({ status: 'signedOut', user: null, profileReady: false })
    return
  }
  const fb = setActiveApp(acct.app)
  // Modules that keep a Firestore handle take this account's from now on.
  bumpAccountEpoch()
  unwatch = onAuthStateChanged(fb.auth, (user) => void onUser(acct.uid, user))
}

async function onUser(uid: string, user: User | null): Promise<void> {
  if (activating || readRegistry().active !== uid) return
  const acct = findAccount(readRegistry(), uid)
  if (!acct) return
  if (!user || user.uid !== uid) {
    // The session here ended (signed out everywhere, password changed). The account stays on the list, its recipes
    // stay on screen, and Settings offers to sign in again.
    stopEngine()
    changeRegistry((r) => updateAccount(r, uid, { expired: true }))
    useAuth.setState({ status: 'signedOut', user: null, profileReady: false })
    return
  }
  if (acct.expired) changeRegistry((r) => updateAccount(r, uid, { expired: false }))
  const prev = useAuth.getState().user
  const handle = prev?.uid === uid ? prev.handle : acct.handle
  const cu = toCloudUser(user, handle)
  useAuth.setState({ status: 'signedIn', user: cu, profileReady: prev?.uid === uid && useAuth.getState().profileReady })
  remember(cu)
  void startEngine(uid, fbFor(acct.app))
  void loadProfile(user)
}

/**
 * Reads (or creates) the profile, retrying: right after sign-in Firestore can still be sending the previous
 * credentials for a moment (the rules then refuse), and at launch the phone may be offline.
 */
async function loadProfile(user: User): Promise<void> {
  const acct = findAccount(readRegistry(), user.uid)
  if (!acct) return
  const { db } = fbFor(acct.app)
  for (const wait of [0, 400, 1500, 4000, 10_000, 30_000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait))
    if (useAuth.getState().user?.uid !== user.uid) return
    try {
      const p = await ensureProfile(db, { uid: user.uid, displayName: user.displayName || pendingName, photoURL: user.photoURL })
      if (useAuth.getState().user?.uid !== user.uid) return
      const next = { ...toCloudUser(user, p.handle), displayName: user.displayName || p.displayName || pendingName }
      useAuth.setState({ user: next, profileReady: true })
      remember(next)
      return
    } catch {
      /* try again shortly; the cached handle stays meanwhile */
    }
  }
}

/** bumped by every stop: a start still on its way that sees another number gives up */
let engineGen = 0

async function startEngine(uid: string, fb: Fb): Promise<void> {
  // Running, or starting, for this person already (sign-in state can be reported more than once).
  if (engineUid === uid) return
  stopEngine()
  const gen = engineGen
  engineUid = uid
  await whenDataReady()
  if (gen !== engineGen) return
  const key = slotKey(uid)
  // Never sync an account with anyone else's recipes.
  if (useData.getState().slot !== key) {
    stopEngine()
    return
  }
  // In a household (or on the way in or out of one), the plan and list aren't this engine's.
  const hh = readHousehold(uid)
  const scope: Partial<SyncScope> | undefined = hh || useData.getState().shared ? { kinds: ['recipes', 'collections'] } : undefined
  const e = new SyncEngine({ db: fb.db, uid, local: localFor(key), kv: { load, save, remove }, photos: devicePhotos, scope })
  engine = e
  engineOff = useData.subscribe((s) => {
    if (s.slot !== key && engine === e) stopEngine()
  })
  e.subscribe((s) => {
    if (engine === e) useSync.setState(s)
  })
  syncControls.choose = (mode) => e.choose(mode)
  syncControls.retry = () => {
    e.retry()
    hhEngine?.retry()
  }
  useSync.setState(e.snapshot)
  if (hh) startHouseholdEngine(uid, fb, hh)
  await e.start()
}

/** the household engine of the person showing, when they're in one */
let hhEngine: SyncEngine | null = null

function startHouseholdEngine(uid: string, fb: Fb, hh: CachedHousehold): void {
  const key = slotKey(uid)
  const lists = listsKey(hh.hid)
  const s = useData.getState()
  // Their lists showing aren't the household's yet (joining is under way): applyHousehold starts it once they are.
  if (s.slot !== key || s.shared !== lists) return
  const e = new SyncEngine({
    db: fb.db,
    uid,
    local: householdLocal(key, lists),
    kv: { load, save, remove },
    photos: devicePhotos,
    scope: householdScope(uid, hh),
  })
  hhEngine = e
  e.subscribe((snap) => {
    if (hhEngine !== e) return
    reportHouseholdSync(uid, snap)
    // Joined: how the first sync went is no longer needed.
    if (snap.phase === 'running') {
      const cur = readHousehold(uid)
      if (cur?.hid === hh.hid && cur.join) {
        const { join: _done, ...rest } = cur
        writeHousehold(uid, rest)
      }
    }
  })
  reportHouseholdSync(uid, e.snapshot)
  void e.start()
}

function stopEngine(): void {
  engineGen++
  engineOff?.()
  engineOff = null
  engine?.stop()
  engine = null
  engineUid = null
  stopHouseholdEngine()
  syncControls.choose = async () => {}
  syncControls.retry = () => {}
  useSync.setState(idleSync)
}

function stopHouseholdEngine(): void {
  hhEngine?.stop()
  hhEngine = null
}

/** Stops sync and waits for its bookkeeping to be saved (a switch: it resumes from there next time). */
async function closeEngine(): Promise<void> {
  const e = engine
  const h = hhEngine
  hhEngine = null
  stopEngine()
  await Promise.all([e?.close(), h?.close()])
}

// ---------------------------------------------------------------------------
// Households: joining and leaving move the plan and list between the person's own engine and the household's
// ---------------------------------------------------------------------------

export type HouseholdChange =
  /** in `hid` from now on: combine this person's plan and list with it ('merge'), or take the household's ('account') */
  | { kind: 'enter'; hid: string; mode: 'merge' | 'account' }
  /**
   * out of `hid`. 'copy': the plan and list showing (`lists`, the household's as they are now) become the person's own,
   * and go to their account. 'pull': another of their devices did that already; this one takes the account's.
   */
  | { kind: 'leave'; hid: string; keep: 'copy' | 'pull'; lists?: Lists }

/**
 * The person showing joined or left a household (lib/cloud/household has updated what this device remembers): their
 * engines stop, the plan and list change hands, and their engines start again. Someone not showing is left alone:
 * their slot opens the right way next time (lib/accounts/slots).
 */
export function applyHousehold(uid: string, change: HouseholdChange): Promise<void> {
  return serial(async () => {
    const reg = readRegistry()
    const acct = findAccount(reg, uid)
    if (!acct || reg.active !== uid || useData.getState().slot !== slotKey(uid)) return
    await closeEngine()
    await useData.getState().flushSaves()
    const cur = useData.getState()
    if (change.kind === 'enter') {
      const key = listsKey(change.hid)
      const saved = await loadLists(change.hid)
      const known = saved && isSyncState(await load(householdStateKey(change.hid)).catch(() => undefined), change.hid)
      if (saved && known) {
        // This device has the household already (another member's slot): this person's plan and list join it here, and
        // the household's engine sends what's new from where it left off.
        const lists = change.mode === 'merge' ? combineLists(saved, cur, uid) : saved
        await useData.getState().setShared(key, lists)
        const hh = readHousehold(uid)
        if (hh?.join) {
          const { join: _done, ...rest } = hh
          writeHousehold(uid, rest)
        }
      } else {
        // First time here: the household's engine reads it and combines or replaces (its first sync).
        await remove(householdStateKey(change.hid))
        await useData.getState().setShared(key)
      }
    } else if (change.keep === 'pull') {
      // The account has its copy already: forget what this device knew of its plan and list, and take the account's.
      await forgetLists(uid)
      await useData.getState().setShared(null, { plan: [], groceries: [] })
    } else {
      await useData.getState().setShared(null, change.lists ?? { plan: cur.plan, groceries: cur.groceries })
    }
    const a = useAuth.getState()
    if (a.status === 'signedIn' && a.user?.uid === uid) void startEngine(uid, fbFor(acct.app))
  })
}

/** The person's own sync forgets their plan and list, so it reads them from the account again. */
async function forgetLists(uid: string): Promise<void> {
  const st = await load<SyncState>(syncStateKey(uid)).catch(() => undefined)
  if (!isSyncState(st, uid)) return
  const fresh = emptyState(uid)
  await save(syncStateKey(uid), {
    ...st,
    cursors: { ...st.cursors, plan: fresh.cursors.plan, groceries: fresh.cursors.groceries },
    entries: { ...st.entries, plan: {}, groceries: {} },
  })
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
// Switching
// ---------------------------------------------------------------------------

/** set while a switch is under way: sign-in state reported meanwhile is for the person leaving, and ignored */
let activating = false

/**
 * Shows `to`'s recipes (null: this device's own) and hands everything over to their session.
 *   fresh 'device': a new account takes this device's own recipes (the first sign-in on it);
 *   fresh 'empty':  a new account starts with nothing here, and its own recipes arrive from the cloud.
 */
async function activate(to: SavedAccount | null, fresh?: 'device' | 'empty'): Promise<void> {
  const from = readRegistry().active
  const leaving = from && useAuth.getState().status === 'signedIn' ? from : null
  // From here on, the outgoing session's sign-in state is no longer followed.
  activating = true
  unwatch?.()
  unwatch = null
  // The device's own recipes simply become the new account's: nothing on screen changes, so no curtain.
  const covered = fresh === 'device' ? null : await curtain.cover(to)
  try {
    // 1. Everything that follows the person leaving stops: social, links, push and the showcase follow useAuth.
    useAuth.setState(to ? { status: 'loading', user: cloudUserOf(to), profileReady: false } : { status: 'signedOut', user: null, profileReady: false })
    // 2. Their notifications stop here (with their session, which is still the active app). Offline, the removal waits
    //    in that app's queue and is retried later (push stalePush), so the switch never waits long for it.
    if (leaving) await withTimeout(forgetPush(leaving), 1500)
    // Switched away before their session had resumed (a pick at launch): their registration goes later, with it.
    else if (from && isNative) await import('./push').then((m) => m.markStalePush(from)).catch(() => {})
    // 3. Their sync stops, its bookkeeping saved; their recipes are saved under their own key.
    await closeEngine()
    await useData.getState().flushSaves()
    const outgoing = useData.getState()
    const fromKey = outgoing.slot
    const key = slotKey(to?.uid ?? null)
    const keep = deviceSettings(outgoing.settings)
    // 4. The incoming person's recipes come in, with the keys this device shares.
    let data: Data
    let isNew = !!fresh
    if (fresh === 'device') data = outgoing
    else if (fresh === 'empty') data = emptyData({ ...defaultSettings, ...keep })
    else {
      const saved = await load<Data>(key).catch(() => undefined)
      if (saved?.recipes) {
        data = withDeviceKeys(saved, outgoing.settings)
        isNew = data !== saved
      } else {
        isNew = true
        // Their recipes aren't here (storage was cleared): an account's come from the cloud again (its old bookkeeping
        // goes, or every recipe it remembers would look deleted here); this device's own start with the samples.
        if (to) await remove(syncStateKey(to.uid))
        data = to ? emptyData({ ...defaultSettings, ...keep }) : buildSeed({ ...defaultSettings, ...keep })
      }
    }
    // A new account starts afresh: no bookkeeping left from an earlier time on this device may take it for its own.
    if (to && fresh) await remove(syncStateKey(to.uid))
    // In a household, the plan and list are the household's. Someone in the same one as the person leaving: the very
    // same ones, as they are on screen now (nothing changes); else the household's as this device last had them.
    let shared: string | null = null
    const hh = to && !fresh ? readHousehold(to.uid) : null
    if (hh) {
      shared = listsKey(hh.hid)
      if (outgoing.shared === shared) data = { ...data, plan: outgoing.plan, groceries: outgoing.groceries }
      else data = (await withHouseholdLists(to!.uid, data)).data ?? data
    }
    changeRegistry((r) => setActive(r, to?.uid ?? null, Date.now()))
    bumpAccountEpoch()
    await useData.getState().swapSlot(key, data, { persist: isNew, shared })
    if (fresh === 'device') {
      if (fromKey !== key) await remove(fromKey)
    } else if (fromKey !== key) pinSlot(fromKey, photoRefsOf(outgoing))
    unpinSlot(key)
  } catch (err) {
    if (covered) curtain.clear(covered)
    throw err
  } finally {
    // 5. Whoever the registry says is showing now: their session takes over, and their sync resumes.
    activating = false
    watchActive()
  }
  if (covered) curtain.done(covered)
  void dailySnapshot(useData.getState(), Date.now(), ownerTag(to?.uid ?? null))
  if (isNative) void cleanupStalePush()
}

/**
 * Keys that belong to the device, whoever is cooking: the Anthropic key and the browser's link proxy. A household shares
 * them (and a kitchen screen can't paste), so every switch carries them over as they are now, set or cleared. (The
 * YouTube key is the device's already: lib/videos/key keeps it outside the recipes.)
 */
const DEVICE_KEYS = ['aiKey', 'corsProxy'] as const

function withDeviceKeys(d: Data, from: Data['settings']): Data {
  if (DEVICE_KEYS.every((k) => d.settings[k] === from[k])) return d
  const settings = { ...d.settings }
  for (const k of DEVICE_KEYS) {
    if (from[k]) settings[k] = from[k]
    else delete settings[k]
  }
  return { ...d, settings }
}

/** What a new slot starts with from the device: its keys, and how it looks until the account's own settings arrive. */
function deviceSettings(s: Data['settings']): Partial<Data['settings']> {
  const out: Partial<Data['settings']> = { theme: s.theme, motion: s.motion }
  for (const k of DEVICE_KEYS) if (s[k]) out[k] = s[k]
  return out
}

/** Is that account's session still here? (Read from its own storage; works offline.) */
async function sessionOf(acct: SavedAccount): Promise<User | null> {
  const fb = fbFor(acct.app)
  await fb.auth.authStateReady()
  const u = fb.auth.currentUser
  return u && u.uid === acct.uid ? u : null
}

/** Switches to a saved account: 'signIn' when its session here has ended (it needs signing in again). */
export function switchTo(uid: string): Promise<'switched' | 'same' | 'signIn'> {
  return serial(async () => {
    const reg = readRegistry()
    const to = findAccount(reg, uid)
    if (!to) throw new CloudError('That account isn’t on this device any more.', 'cloud/no-account')
    if (!(await sessionOf(to))) {
      changeRegistry((r) => updateAccount(r, uid, { expired: true }))
      return 'signIn'
    }
    if (reg.active === uid) {
      if (to.expired || useAuth.getState().status !== 'signedIn') watchActive()
      return 'same'
    }
    await activate(to)
    return 'switched'
  })
}

/** Signs that account out here and deletes its recipes, bookkeeping and earlier copies from this device. */
export function removeAccount(uid: string): Promise<void> {
  return serial(async () => {
    const reg = readRegistry()
    const acct = findAccount(reg, uid)
    if (!acct) return
    if (reg.active === uid) {
      // Someone else's recipes come on screen first: the most recent other account, else this device's own.
      let next = nextAccount(reg, uid)
      if (next && !(await sessionOf(next))) next = null
      await activate(next)
    }
    const fb = fbFor(acct.app)
    await fb.auth.authStateReady().catch(() => {})
    if (isNative && fb.auth.currentUser?.uid === uid) await withTimeout(removePushFor(fb, uid), 4000)
    await fbSignOut(fb.auth).catch(() => {})
    await dropApp(acct.app)
    const key = slotKey(uid)
    const theirs = await load<Data>(key).catch(() => undefined)
    await Promise.all([remove(key), remove(syncStateKey(uid)), remove('social:showcase:' + uid), dropSnapshots(uid)])
    writeHousehold(uid, null)
    changeRegistry((r) => unlist(r, uid))
    unpinSlot(key)
    // Their photos go too, unless the recipes showing or another slot (lib/photoPins) still use them.
    if (theirs?.recipes) {
      const showing = photoRefsOf(useData.getState())
      for (const ref of photoRefsOf(theirs)) if (!showing.has(ref)) void deleteImage(ref)
    }
  })
}

// ---------------------------------------------------------------------------
// Signing in: every sign-in adds an account (on a fresh app), then shows it
// ---------------------------------------------------------------------------

/** The app a sign-in happens on: one no saved account uses. */
function pending(): { name: string; fb: Fb } {
  const reg = readRegistry()
  if (!pendingApp || reg.accounts.some((a) => a.app === pendingApp)) pendingApp = freeAppName(reg, () => randomId().slice(-8), claimed)
  return { name: pendingApp, fb: fbFor(pendingApp) }
}

/** Apps a sign-in has landed on that aren't on the registry yet. */
const claimed = new Set<string>()

/** A session found in the default app that no saved account owns: one from before, adopted (as signing in would). */
async function adoptOrphan(): Promise<void> {
  const reg = readRegistry()
  if (reg.accounts.length) return
  const { name, fb } = pending()
  await fb.auth.authStateReady()
  const user = fb.auth.currentUser
  // Not if a sign-in has claimed the app meanwhile (that one adds the account itself).
  if (user && pendingApp === name && !readRegistry().accounts.length) await completeSignIn(claim(name), user)
}

/** A sign-in landed on this app: it is about to be an account's, and the next sign-in gets another. */
function claim(name: string): string {
  if (pendingApp === name) pendingApp = null
  claimed.add(name)
  return name
}

/** After a sign-in on `name`: the account joins this device's list (or comes back) and its recipes show. */
function completeSignIn(name: string, user: User): Promise<void> {
  return serial(async () => {
    try {
      await addSignedIn(name, user)
    } finally {
      claimed.delete(name)
    }
  })
}

async function addSignedIn(name: string, user: User): Promise<void> {
  const reg = readRegistry()
  const known = findAccount(reg, user.uid)
  const info = { email: user.email, displayName: user.displayName || pendingName, photoURL: user.photoURL }
  if (known) {
    if (known.app !== name) {
      if (await sessionOf(known)) {
        // Its own session is still good: the extra one goes.
        await fbSignOut(fbFor(name).auth).catch(() => {})
        await dropApp(name)
      } else {
        const old = known.app
        changeRegistry((r) => updateAccount(r, known.uid, { app: name }))
        await dropApp(old)
      }
    }
    changeRegistry((r) => updateAccount(r, known.uid, { ...info, expired: false }))
    const acct = findAccount(readRegistry(), known.uid)!
    if (readRegistry().active === known.uid) {
      // Signed back in: sync picks up where it left off.
      watchActive()
      return
    }
    await activate(acct)
    return
  }
  // A new account on this device. The first one takes the device's own recipes (they may join the account: the
  // first-sync question); any other starts with its own recipes from the cloud, and nothing is merged or asked.
  const fresh = reg.active === null ? 'device' : 'empty'
  const now = Date.now()
  changeRegistry((r) => upsertAccount(r, { uid: user.uid, app: name, handle: null, ...info, addedAt: now, usedAt: now }, now))
  await activate(findAccount(readRegistry(), user.uid), fresh)
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { name, fb } = pending()
  const { user } = await signInWithEmailAndPassword(fb.auth, email.trim(), password)
  await completeSignIn(claim(name), user)
}

export async function signUpWithEmail(email: string, password: string, displayName?: string): Promise<void> {
  pendingName = displayName?.trim() || null
  const { name, fb } = pending()
  const { user } = await createUserWithEmailAndPassword(fb.auth, email.trim(), password)
  claim(name)
  if (pendingName) {
    await updateProfile(user, { displayName: pendingName }).catch(() => {})
    await updateProfileFields(fb.db, user.uid, { displayName: pendingName }).catch(() => {})
  }
  await completeSignIn(name, user)
}

export async function resetPassword(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(pending().fb.auth, email.trim())
  } catch (err) {
    // Don't reveal whether an account exists.
    if ((err as { code?: string }).code === 'auth/user-not-found') return
    throw err
  }
}

export async function signInWithGoogle(): Promise<void> {
  const { name, fb } = pending()
  if (!isNative) {
    const provider = new GoogleAuthProvider()
    // Always ask which Google account: adding a second one must not quietly pick the first again.
    provider.setCustomParameters({ prompt: 'select_account' })
    const { user } = await signInWithPopup(fb.auth, provider, browserPopupRedirectResolver)
    await completeSignIn(claim(name), user)
    return
  }
  const { Capacitor } = await import('@capacitor/core')
  // The native plugin only loads when the APK was built with google-services.json.
  if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
    throw new CloudError('Google sign-in isn’t available in this build. Use email instead.', 'cloud/google-unavailable')
  }
  const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
  // Forget the last Google account picked, so Android shows the account chooser (adding someone else's account).
  if (readRegistry().accounts.length) await FirebaseAuthentication.signOut().catch(() => {})
  const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true })
  const idToken = result.credential?.idToken
  if (!idToken) throw new CloudError('Google didn’t confirm the sign-in. Try again.', 'cloud/google-no-token')
  const { user } = await signInWithCredential(fb.auth, GoogleAuthProvider.credential(idToken))
  await completeSignIn(claim(name), user)
}

/**
 * Signs the person showing out of this device. Their recipes stay here as the device's own (signed-out) recipes, as
 * they always have; the other accounts saved here stay too.
 */
export function signOut(): Promise<void> {
  return serial(async () => {
    const reg = readRegistry()
    const acct = activeAccount(reg)
    if (!acct) return
    const uid = acct.uid
    const signedIn = useAuth.getState().status === 'signedIn'
    unwatch?.()
    unwatch = null
    useAuth.setState({ status: 'signedOut', user: null, profileReady: false })
    // This device stops getting the account's notifications (needs the account, so before signing out).
    if (signedIn) await withTimeout(forgetPush(uid), 4000)
    // This device's bookkeeping for the account goes; its recipes stay. Signing in again asks how to combine them.
    await closeEngine()
    await remove(syncStateKey(uid))
    const st = useData.getState()
    await st.flushSaves()
    const data = useData.getState()
    // What this device had as its own recipes is kept as an earlier copy before the account's take their place.
    const before = await load<Data>(slotKey(null)).catch(() => undefined)
    if (before?.recipes && Object.keys(before.recipes).length && !isSampleOnly(before)) await takeSnapshot('accounts', before, ownerTag(null))
    await save(slotKey(null), dataOf(data))
    // Their plan and list stay as the device's own (a copy of the household's, when they're in one).
    writeHousehold(uid, null)
    changeRegistry((r) => unlist(r, uid))
    bumpAccountEpoch()
    await useData.getState().swapSlot(slotKey(null), dataOf(data))
    unpinSlot(slotKey(null))
    await remove(slotKey(uid))
    await fbSignOut(fbFor(acct.app).auth).catch(() => {})
    await dropApp(acct.app)
    if (isNative) {
      // Lets the account picker show next time. Fails quietly when the plugin isn't in this build.
      try {
        const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
        await FirebaseAuthentication.signOut()
      } catch {
        /* not signed in natively, or no plugin */
      }
    }
    watchActive()
  })
}

function dataOf(s: Data): Data {
  return { version: 1, recipes: s.recipes, collections: s.collections, plan: s.plan, groceries: s.groceries, settings: s.settings }
}

export async function setHandle(input: string): Promise<void> {
  const cur = useAuth.getState().user
  if (!cur) throw new CloudError('Sign in first.', 'unauthenticated')
  const acct = findAccount(readRegistry(), cur.uid)
  if (!acct) throw new CloudError('Sign in first.', 'unauthenticated')
  const handle = await claimHandle(fbFor(acct.app).db, cur.uid, input)
  const next = { ...cur, handle }
  if (useAuth.getState().user?.uid === cur.uid) useAuth.setState({ user: next, profileReady: true })
  remember(next)
}

export async function checkHandle(handle: string): Promise<'free' | 'mine' | 'taken'> {
  const cur = useAuth.getState().user
  if (!cur) throw new CloudError('Sign in first.', 'unauthenticated')
  const acct = findAccount(readRegistry(), cur.uid)
  if (!acct) throw new CloudError('Sign in first.', 'unauthenticated')
  return handleStatus(fbFor(acct.app).db, cur.uid, handle)
}

// ---------------------------------------------------------------------------
// Notifications: only the person showing gets them on this device
// ---------------------------------------------------------------------------

async function forgetPush(uid: string): Promise<void> {
  await import('./push').then((m) => m.forgetPushDevice(uid)).catch(() => {})
}

async function removePushFor(fb: Fb, uid: string): Promise<void> {
  const push = await import('./push')
  const api = await import('./push/api')
  await api.removeDevice(fb.db, uid, await push.pushDeviceId())
  await push.clearStalePush(uid)
}

/** Registrations a switch couldn't remove (offline then) go now, each with its own account's session. */
async function cleanupStalePush(): Promise<void> {
  try {
    const push = await import('./push')
    const reg = readRegistry()
    for (const uid of await push.stalePush()) {
      if (uid === reg.active) {
        // Showing again: its registration is the current one (push registers it again), not stale.
        await push.clearStalePush(uid)
        continue
      }
      const acct = findAccount(reg, uid)
      if (!acct) {
        await push.clearStalePush(uid)
        continue
      }
      const fb = fbFor(acct.app)
      await fb.auth.authStateReady()
      if (fb.auth.currentUser?.uid !== uid) continue
      await removePushFor(fb, uid).catch(() => {})
    }
  } catch {
    /* tried again at the next switch or launch */
  }
}
