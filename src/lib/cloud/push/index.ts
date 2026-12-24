// Android notifications, as the UI sees them. Main bundle and tiny: the plugin (@capacitor-firebase/messaging) and
// Firestore load only in the Android app, for someone signed in.
//
//   initPush()       once, from App: routes notification taps, and registers this phone while someone is signed in
//   usePush          'unsupported' (web) | 'ask' (Android hasn't been asked) | 'denied' | 'on', plus what to hear about
//   enablePush()     asks Android for permission (Android 13+), then registers
//   setPushPref()    messages / recipes / comments / household on or off for this phone
//
// The sending happens in Cloud Functions (/functions): a message, a recipe, a cookbook or a comment written to
// Firestore wakes one, which looks up the recipient's devices here and sends through Firebase Cloud Messaging. While
// the app is open, the inbox's own toasts say it instead (Android doesn't show a notification for the app in front).
import { create } from 'zustand'
import type { Firestore } from 'firebase/firestore'
import { useAuth } from '../auth'
import { cloudEnabled } from '../config'
import { loadCloud } from '..'
import { isNative } from '../../platform'
import { load, save } from '../../persist'
import { uid as randomId } from '../../id'
import { useNav } from '../../../store/nav'
import { toast } from '../../../store/toast'
import { useSocial } from '../social'
import { openInvite } from '../household'
import { CHANNELS, DEFAULT_PREFS, readPrefs, targetOf, type PushKind, type PushPrefs, type PushTarget } from './model'

export * from './model'

export type PushStatus = 'unsupported' | 'checking' | 'ask' | 'denied' | 'on'

interface PushState {
  status: PushStatus
  prefs: PushPrefs
}

export const usePush = create<PushState>()(() => ({ status: isNative && cloudEnabled ? 'checking' : 'unsupported', prefs: DEFAULT_PREFS }))

const DEVICE_KEY = 'push:device'
const PREFS_KEY = 'push:prefs'
const ASKED_KEY = 'push:asked'

type Plugin = typeof import('@capacitor-firebase/messaging').FirebaseMessaging
let pluginP: Promise<Plugin> | null = null
const plugin = () => (pluginP ??= import('@capacitor-firebase/messaging').then((m) => m.FirebaseMessaging))

let deviceId: string | null = null
async function device(): Promise<string> {
  if (deviceId) return deviceId
  const saved = await load<string>(DEVICE_KEY)
  deviceId = saved || randomId()
  if (!saved) await save(DEVICE_KEY, deviceId)
  return deviceId
}

type Api = typeof import('./api')
async function cloud(): Promise<{ db: Firestore; api: Api }> {
  const [c, api] = await Promise.all([loadCloud(), import('./api')])
  return { db: c.db, api }
}

function signedInUid(): string | null {
  const a = useAuth.getState()
  return a.status === 'signedIn' ? (a.user?.uid ?? null) : null
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

let registeredFor: string | null = null
let lastToken: string | null = null

/** Sends this phone's token and prefs to the account. Quietly retried at the next start when it fails. */
async function register(uid: string, token?: string): Promise<void> {
  const p = await plugin()
  const t = token ?? (await p.getToken()).token
  if (!t) return
  lastToken = t
  const id = await device()
  const { db, api } = await cloud()
  if (signedInUid() !== uid) return
  await api.saveDevice(db, uid, id, t, usePush.getState().prefs)
  // Switched away meanwhile: the switch removes this registration again (it was written before the removal).
  if (signedInUid() !== uid) return
  registeredFor = uid
  await clearStalePush(uid)
}

/** Where the phone stands with Android's permission; registers when it's granted. */
async function refresh(uid: string): Promise<void> {
  const p = await plugin()
  const { receive } = await p.checkPermissions()
  if (receive === 'granted') {
    usePush.setState({ status: 'on' })
    await register(uid).catch(() => {})
  } else if (receive === 'denied') {
    usePush.setState({ status: 'denied' })
  } else {
    usePush.setState({ status: 'ask' })
    await offerOnce()
  }
}

/** One gentle offer, the first time: a toast with "Turn on" (Android's own question follows that tap). */
async function offerOnce(): Promise<void> {
  if (await load<boolean>(ASKED_KEY)) return
  await save(ASKED_KEY, true)
  setTimeout(() => {
    if (usePush.getState().status !== 'ask') return
    toast(
      { text: 'Get a notification when friends message you or send recipes?', icon: 'info', action: { label: 'Turn on', run: () => void enablePush() } },
      9000,
    )
  }, 2500)
}

/** Asks Android (13 and later ask the person; older versions just allow it), then registers. */
export async function enablePush(): Promise<PushStatus> {
  if (!isNative) return 'unsupported'
  const uid = signedInUid()
  try {
    const p = await plugin()
    const { receive } = await p.requestPermissions()
    if (receive !== 'granted') {
      usePush.setState({ status: 'denied' })
      return 'denied'
    }
    usePush.setState({ status: 'on' })
    if (uid) await register(uid)
    return 'on'
  } catch {
    return usePush.getState().status
  }
}

/** Messages / recipes / comments / household on or off for this phone. */
export async function setPushPref(kind: PushKind, on: boolean): Promise<void> {
  const prefs = { ...usePush.getState().prefs, [kind]: on }
  usePush.setState({ prefs })
  await save(PREFS_KEY, prefs)
  const uid = signedInUid()
  if (uid && usePush.getState().status === 'on') await register(uid, lastToken ?? undefined).catch(() => {})
}

/**
 * This phone stops getting an account's notifications: signing out, or switching to someone else (only the person
 * showing gets them here). Called by the session while that account's session is still the active one. Until the
 * server confirms, the account is noted as stale, and its registration is removed later with its own session
 * (session.ts cleanupStalePush) if this one never lands.
 */
export async function forgetPushDevice(uid: string | null = registeredFor): Promise<void> {
  if (!uid || !isNative) return
  if (registeredFor === uid) registeredFor = null
  await markStalePush(uid)
  try {
    const { db, api } = await cloud()
    await api.removeDevice(db, uid, await device())
    await clearStalePush(uid)
  } catch {
    /* offline: tried again later; the functions also drop tokens Android says are gone */
  }
}

const STALE_KEY = 'push:stale'

/** Accounts whose registration on this phone still has to be removed. */
export async function stalePush(): Promise<string[]> {
  return (await load<string[]>(STALE_KEY)) ?? []
}

export async function markStalePush(uid: string): Promise<void> {
  const list = await stalePush()
  if (!list.includes(uid)) await save(STALE_KEY, [...list, uid])
}

export async function clearStalePush(uid: string): Promise<void> {
  const list = await stalePush()
  if (list.includes(uid)) await save(STALE_KEY, list.filter((x) => x !== uid))
}

/** This phone's id under users/{uid}/devices. */
export const pushDeviceId = device

// ---------------------------------------------------------------------------
// Taps
// ---------------------------------------------------------------------------

/** Opens what a tapped notification is about. */
export function openTarget(t: PushTarget): void {
  const nav = useNav.getState()
  if (t.type === 'chat') {
    const top = nav.stack.at(-1)?.route
    if (top?.name === 'chat' && top.uid === t.uid) return
    nav.push({ name: 'chat', uid: t.uid })
  } else if (t.type === 'share') {
    nav.push({ name: 'shared', id: t.shareId })
  } else if (t.type === 'cookbook') {
    // its preview, with Save cookbook (not twice, when it's already open)
    const top = nav.stack.at(-1)?.route
    if (top?.name === 'cookbookShare' && top.id === t.id) return
    nav.push({ name: 'cookbookShare', id: t.id })
  } else if (t.type === 'household') {
    // An invitation: its sheet (accept or decline). Something added: the plan or the list it went on.
    if (t.invite) openInvite(t.invite)
    else {
      useNav.setState({ stack: [] })
      nav.setTab(t.tab ?? 'plan')
    }
  } else {
    // A comment: the recipe it's on, as it was shared with this person, else the inbox's shared list.
    const share = Object.values(useSocial.getState().shares).find((s) => s.threadId === t.threadId)
    nav.push(share ? { name: 'shared', id: share.id } : { name: 'inbox', tab: 'shared' })
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

/** Follows the signed-in person (Android only). Returns the stop function (App's effect cleanup). */
export function initPush(): () => void {
  if (!isNative || !cloudEnabled) return () => {}
  let stopped = false
  const handles: { remove: () => Promise<void> }[] = []

  void (async () => {
    usePush.setState({ prefs: readPrefs(await load(PREFS_KEY)) })
    const p = await plugin()
    if (stopped) return
    // A tap that opened the app arrives here too (kept by the plugin until this listener is added).
    handles.push(
      await p.addListener('notificationActionPerformed', (e) => {
        const t = targetOf(e.notification?.data)
        if (t) setTimeout(() => openTarget(t), 350)
      }),
      await p.addListener('tokenReceived', (e) => {
        const uid = signedInUid()
        if (uid && e.token && e.token !== lastToken) void register(uid, e.token).catch(() => {})
      }),
    )
    for (const c of CHANNELS) {
      await p.createChannel({ id: c.id, name: c.name, description: c.description, importance: 4, visibility: 0, lights: true, lightColor: '#8B5CF6', vibration: true }).catch(() => {})
    }
  })().catch(() => {})

  let following: string | null = null
  const follow = () => {
    const uid = signedInUid()
    if (uid === following) return
    following = uid
    if (uid) void refresh(uid).catch(() => {})
    else usePush.setState({ status: 'checking' })
  }
  follow()
  const unsub = useAuth.subscribe(follow)

  // Back from Android's settings (notifications allowed there): check again.
  const onVisible = () => {
    const uid = signedInUid()
    if (document.visibilityState === 'visible' && uid && usePush.getState().status !== 'on') void refresh(uid).catch(() => {})
  }
  document.addEventListener('visibilitychange', onVisible)

  return () => {
    stopped = true
    unsub()
    document.removeEventListener('visibilitychange', onVisible)
    for (const h of handles) void h.remove()
  }
}

/** Android's notification settings for the app (after notifications were turned off there). */
export async function openNotificationSettings(): Promise<void> {
  if (!isNative) return
  const { registerPlugin } = await import('@capacitor/core')
  await registerPlugin<{ open(): Promise<void> }>('NotifySettings').open()
}
