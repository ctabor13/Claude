// Keys that stay with the account. While someone is signed in, this follows users/{uid}/meta/keys:
// - keys saved there fill this device in (so the Echo Show, which can't paste, never needs them typed);
// - this device's keys are saved there when the account has none, and again whenever they change here;
// - turning it off (Settings > Import) takes them out of the account; devices that have them keep them.
// The keys themselves stay device settings (settings.aiKey, the YouTube key in ../../videos/key), shared by every
// account on the device, and never synced with the rest of the settings or put in backups.
import { create } from 'zustand'
import type { Firestore, Unsubscribe } from 'firebase/firestore'
import { useAuth } from '../auth'
import { accountEpoch } from '../../accounts/registry'
import { cloudEnabled } from '../config'
import { loadCloud } from '..'
import { setYouTubeKey, useYouTubeKey } from '../../videos/key'
import { useData } from '../../../store/data'
import { toast } from '../../../store/toast'
import { decide, holdsKeys, type KeysDoc, type LocalKeys } from './model'

export * from './model'

export interface AccountKeysState {
  uid: string | null
  /** the account's keys are known */
  ready: boolean
  /** the account holds keys (the Settings switch) */
  saved: boolean
  /** someone turned it off */
  off: boolean
  busy: boolean
}

const EMPTY: AccountKeysState = { uid: null, ready: false, saved: false, off: false, busy: false }
export const useAccountKeys = create<AccountKeysState>()(() => ({ ...EMPTY }))

type Api = typeof import('./api')
interface Cloud {
  db: Firestore
  api: Api
}
/** Firestore for the person showing; taken afresh after a switch (lib/accounts/registry accountEpoch). */
let cloudEpoch = -1
let cloudP: Promise<Cloud> | null = null
function cloud(): Promise<Cloud> {
  if (cloudEpoch !== accountEpoch()) {
    cloudEpoch = accountEpoch()
    cloudP = null
  }
  cloudP ??= Promise.all([loadCloud(), import('./api')])
    .then(([c, api]) => ({ db: c.db, api }))
    .catch((err: unknown) => {
      cloudP = null
      throw err
    })
  return cloudP
}

function localKeys(): LocalKeys {
  return { ai: useData.getState().settings.aiKey ?? '', youtube: useYouTubeKey.getState().key }
}

// When this device last took the account's keys or saved its own, per account.
const seenKey = (uid: string) => `mise:keysSeen:${uid}`
function seen(uid: string): number {
  try {
    return Number(localStorage.getItem(seenKey(uid))) || 0
  } catch {
    return 0
  }
}
function markSeen(uid: string, at: number) {
  try {
    localStorage.setItem(seenKey(uid), String(at))
  } catch {
    /* private mode: it asks again next time */
  }
}

class Session {
  private unsub: Unsubscribe | null = null
  private stopped = false
  private remote: KeysDoc | null = null
  private known = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private saving = false
  private offLocal: (() => void)[] = []

  readonly uid: string
  constructor(uid: string) {
    this.uid = uid
  }

  start() {
    void cloud()
      .then(({ db, api }) => {
        if (this.stopped) return
        this.unsub = api.watchKeys(
          db,
          this.uid,
          (doc) => this.onRemote(doc),
          () => useAccountKeys.setState({ ready: false }),
        )
      })
      .catch(() => {})
    // A key typed or pasted here goes up a moment later.
    this.offLocal.push(
      useData.subscribe((s, p) => {
        if (s.settings.aiKey !== p.settings.aiKey) this.soon()
      }),
      useYouTubeKey.subscribe((s, p) => {
        if (s.key !== p.key) this.soon()
      }),
    )
  }

  stop() {
    this.stopped = true
    this.unsub?.()
    if (this.timer) clearTimeout(this.timer)
    for (const off of this.offLocal.splice(0)) off()
  }

  private publish() {
    const r = this.remote
    useAccountKeys.setState({ uid: this.uid, ready: this.known, saved: holdsKeys(r), off: !!r?.deleted })
  }

  private onRemote(doc: KeysDoc | null) {
    if (this.stopped) return
    this.remote = doc
    this.known = true
    this.publish()
    this.reconcile()
  }

  private soon() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.reconcile()
    }, 1500)
  }

  private reconcile() {
    if (this.stopped || !this.known || this.saving) return
    const act = decide(this.remote, localKeys(), seen(this.uid))
    if (act.type === 'apply') {
      markSeen(this.uid, this.remote!.updatedAt)
      if (act.patch.ai !== undefined) useData.getState().setSettings({ aiKey: act.patch.ai })
      if (act.patch.youtube !== undefined) setYouTubeKey(act.patch.youtube)
      const both = act.patch.ai && act.patch.youtube
      toast({
        text: both ? 'Your keys came from your account' : act.patch.ai ? 'Your Anthropic key came from your account' : 'Your YouTube key came from your account',
        icon: 'sparkles',
      })
    } else if (act.type === 'save') {
      void this.save(act.keys)
    }
  }

  async save(keys: Parameters<Api['saveKeys']>[2]) {
    this.saving = true
    try {
      const { db, api } = await cloud()
      const at = Date.now()
      markSeen(this.uid, at)
      await api.saveKeys(db, this.uid, keys, at)
      this.remote = { keys, updatedAt: at, deleted: false }
      this.publish()
    } finally {
      this.saving = false
    }
  }

  async forget() {
    this.saving = true
    try {
      const { db, api } = await cloud()
      const at = Date.now()
      markSeen(this.uid, at)
      await api.forgetKeys(db, this.uid, at)
      this.remote = { keys: {}, updatedAt: at, deleted: true }
      this.publish()
    } finally {
      this.saving = false
    }
  }

  /** Turns it back on: saves this device's keys (over the account's). */
  async resume() {
    const prev = this.remote
    const act = decide(prev && !prev.deleted ? prev : null, localKeys(), Number.MAX_SAFE_INTEGER)
    if (act.type === 'save') await this.save(act.keys)
    else this.publish()
  }
}

let session: Session | null = null

export function initAccountKeys(): () => void {
  if (!cloudEnabled) return () => {}
  const follow = () => {
    const a = useAuth.getState()
    const id = a.status === 'signedIn' ? (a.user?.uid ?? null) : null
    if ((session?.uid ?? null) === id) return
    session?.stop()
    session = null
    useAccountKeys.setState({ ...EMPTY, uid: id })
    if (!id) return
    session = new Session(id)
    session.start()
  }
  follow()
  const unsub = useAuth.subscribe(follow)
  return () => {
    unsub()
    session?.stop()
    session = null
  }
}

/** The Settings switch. False when there was nothing to save. */
export async function setKeysInAccount(on: boolean): Promise<boolean> {
  const s = session
  if (!s) return false
  useAccountKeys.setState({ busy: true })
  try {
    if (on) {
      await s.resume()
      return useAccountKeys.getState().saved
    }
    await s.forget()
    return true
  } finally {
    useAccountKeys.setState({ busy: false })
  }
}
