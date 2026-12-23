// Profiles: what friends see of each other. Main bundle, no Firebase: the Firestore part is ./profileApi, loaded with
// loadCloud() the first time it's needed, and only for someone signed in.
//
//   startShowcase(uid)   (the social Session calls it) keeps my showcase in step with my recipes: my most recent
//                        favourites and rated recipes, as Settings > Your profile allows, a few seconds after changes
//   useShowcase          how publishing is going (Settings shows it)
//   useProfiles          per person: their showcase, the recipes and cookbooks I sent them, and why there's nothing to show
//   loadProfile(uid)     reads someone's profile (kept for a minute); refusals become `why`, never errors
//   saveFromShowcase     saves one of their recipes into my box
import { create } from 'zustand'
import type { Firestore } from 'firebase/firestore'
import type { ID } from '../../../types'
import { useData } from '../../../store/data'
import { load, save } from '../../persist'
import { onIdle } from '../../motion'
import { useAuth } from '../auth'
import { accountEpoch, slotKey } from '../../accounts/registry'
import { useSync } from '../syncStatus'
import { CloudError, toCloudError } from '../errors'
import { loadCloud } from '..'
import {
  devicePhotoOf, draftFromShowcase, pickShowcase, planShowcase, showcaseDoc, showcasePrefs, type CookbookShare, type Share, type ShowcaseEntry,
} from './model'

type Api = typeof import('./profileApi')

/** Firestore for the person showing; taken afresh after a switch (lib/accounts/registry accountEpoch). */
let cloudEpoch = -1
let cloudP: Promise<{ db: Firestore; api: Api }> | null = null
function cloud(): Promise<{ db: Firestore; api: Api }> {
  if (cloudEpoch !== accountEpoch()) {
    cloudEpoch = accountEpoch()
    cloudP = null
  }
  cloudP ??= Promise.all([loadCloud(), import('./profileApi')])
    .then(([c, api]) => ({ db: c.db, api }))
    .catch((err: unknown) => {
      cloudP = null
      throw err
    })
  return cloudP
}

const codeOf = (err: unknown) => (err as { code?: string } | null)?.code ?? ''

/** Are the showcase rules published? Learned from my own reads and writes; null until something has tried. */
let rulesLive: boolean | null = null

// ---------------------------------------------------------------------------
// Publishing my showcase
// ---------------------------------------------------------------------------

export type PublishStatus =
  /** signed out, or nothing has run yet */
  | 'off'
  /** waiting for sync to finish joining the account */
  | 'waiting'
  | 'working'
  /** friends see what's on show now */
  | 'live'
  /** refused: the updated security rules aren't published yet */
  | 'setup'
  /** couldn't reach the server; tries again later */
  | 'offline'

export const useShowcase = create<{ status: PublishStatus; count: number }>()(() => ({ status: 'off', count: 0 }))

const STORE_KEY = 'social:showcase:'
/** Saved list older than this is checked against the server again (another device may have changed it). */
const STALE_MS = 24 * 3600_000
/** a quiet moment after changes; at most this long while changes keep coming */
const QUIET_MS = 4000
const MAX_WAIT_MS = 30_000

interface Saved {
  keys: Record<ID, string>
  at: number
}

const idle = () => new Promise<void>((r) => onIdle(r, 300))

class Publisher {
  private stops: (() => void)[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstAt = 0
  private running = false
  private again = false
  private stopped = false
  private failures = 0
  private published: Saved | null = null
  /** recipes whose thumbnail has been tried this session (a photo still on its way from sync gets one more go) */
  private tried = new Set<ID>()

  readonly uid: string
  constructor(uid: string) {
    this.uid = uid
  }

  start() {
    this.stops.push(
      useData.subscribe((s, prev) => {
        if (s.recipes !== prev.recipes || s.settings.showFavorites !== prev.settings.showFavorites || s.settings.showRatings !== prev.settings.showRatings) {
          this.schedule(QUIET_MS)
        }
      }),
      useSync.subscribe((s, prev) => {
        if (s.phase === 'running' && prev.phase !== 'running') this.schedule(2500)
      }),
    )
    const online = () => this.schedule(2000)
    window.addEventListener('online', online)
    this.stops.push(() => window.removeEventListener('online', online))
    // Leave the launch to the app itself.
    this.schedule(8000)
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    for (const s of this.stops) s()
    this.stops = []
  }

  /** Publishing soon: once things are quiet for `ms`, and no later than MAX_WAIT_MS after the first change. */
  schedule(ms: number) {
    if (this.stopped) return
    const now = Date.now()
    if (!this.timer) this.firstAt = now
    else clearTimeout(this.timer)
    const wait = Math.max(0, Math.min(ms, this.firstAt + MAX_WAIT_MS - now))
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, wait)
  }

  private async run() {
    if (this.stopped) return
    if (this.running) {
      this.again = true
      return
    }
    // Before sync has joined the account, this phone's recipes aren't the account's yet.
    if (useSync.getState().phase !== 'running') {
      if (useShowcase.getState().status !== 'setup') useShowcase.setState({ status: 'waiting' })
      return
    }
    this.running = true
    try {
      const c = await cloud()
      if (this.stopped) return
      // Once per session (and after a refusal): are the rules that allow it published? One small read.
      if (rulesLive !== true) {
        rulesLive = await c.api.showcaseRulesLive(c.db, this.uid)
        if (!rulesLive) throw Object.assign(new Error('The showcase rules aren’t published'), { code: 'permission-denied' })
      }
      if (!this.published) {
        const saved = await load<Saved>(STORE_KEY + this.uid)
        this.published = saved && Date.now() - saved.at < STALE_MS ? saved : { keys: await c.api.publishedKeys(c.db, this.uid), at: Date.now() }
      }
      // Only ever this person's own recipes (another account's may be showing by now: lib/accounts).
      if (this.stopped || useData.getState().slot !== slotKey(this.uid)) return
      const { recipes, settings } = useData.getState()
      const picks = pickShowcase(Object.values(recipes), showcasePrefs(settings))
      const retry = new Set<ID>()
      for (const [id, p] of picks) if (!this.tried.has(id) && devicePhotoOf(p.recipe.image)) retry.add(id)
      const plan = planShowcase(picks, this.published.keys, retry)

      if (plan.put.length || plan.remove.length) {
        useShowcase.setState({ status: 'working' })
        // In slices: thumbnails are made between them, and what's written is remembered as it goes.
        let removing = plan.remove
        for (let i = 0; i < Math.max(plan.put.length, 1); i += 10) {
          const put: { id: ID; data: ReturnType<typeof showcaseDoc>; key: string }[] = []
          for (const id of plan.put.slice(i, i + 10)) {
            const p = picks.get(id)!
            const photo = !!devicePhotoOf(p.recipe.image)
            let thumb: string | null = null
            if (photo) {
              this.tried.add(id)
              thumb = await c.api.showcaseThumb(p.recipe.image).catch(() => null)
              await idle()
            }
            put.push({ id, data: showcaseDoc(p, thumb), key: p.key + (photo && !thumb ? '~' : '') })
          }
          if (this.stopped) return
          await c.api.writeShowcase(c.db, this.uid, put, removing)
          const keys: Record<ID, string> = { ...this.published.keys }
          for (const id of removing) delete keys[id]
          for (const p of put) keys[p.id] = p.key
          this.published = { keys, at: this.published.at }
          removing = []
          await save(STORE_KEY + this.uid, this.published)
        }
      }
      this.failures = 0
      useShowcase.setState({ status: 'live', count: picks.size })
    } catch (err) {
      if (this.stopped) return
      if (codeOf(err) === 'permission-denied') {
        // The rules that allow it aren't published yet: nothing to do until they are (next launch, or later).
        rulesLive = false
        this.published = null
        useShowcase.setState({ status: 'setup' })
        this.schedule(15 * 60_000)
      } else {
        useShowcase.setState({ status: 'offline' })
        this.schedule([30_000, 120_000, 600_000][Math.min(this.failures++, 2)])
      }
    } finally {
      this.running = false
      if (this.again && !this.stopped) {
        this.again = false
        this.schedule(1000)
      }
    }
  }
}

let publisher: Publisher | null = null

/** Keeps the signed-in person's showcase published while they stay signed in. Returns the stop function. */
export function startShowcase(uid: string): () => void {
  publisher?.stop()
  const p = new Publisher(uid)
  publisher = p
  p.start()
  return () => {
    p.stop()
    if (publisher === p) {
      publisher = null
      useShowcase.setState({ status: 'off', count: 0 })
      useProfiles.setState({}, true)
    }
  }
}

/** Publish now (after a Settings switch, say) rather than after the usual pause. */
export function publishSoon() {
  publisher?.schedule(600)
}

// ---------------------------------------------------------------------------
// Reading someone's profile
// ---------------------------------------------------------------------------

/**
 * Why someone's favourites and ratings aren't showing:
 *   locked   they haven't added me as a friend (or won't let me see them)
 *   setup    the updated security rules aren't published yet
 *   offline  couldn't reach the server
 */
export type ProfileWhy = 'locked' | 'setup' | 'offline'

export interface ProfileView {
  /** their favourites and rated recipes, newest first; null until loaded (or when refused) */
  entries: ShowcaseEntry[] | null
  why: ProfileWhy | null
  /** recipes I sent them (on their own, or in a cookbook); null until loaded */
  sent: Share[] | null
  /** cookbooks I sent them; null until loaded */
  sentCookbooks: CookbookShare[] | null
  /** when it was last read (ms), 0 while it never has been */
  at: number
  loading: boolean
}

const EMPTY_VIEW: ProfileView = { entries: null, why: null, sent: null, sentCookbooks: null, at: 0, loading: false }

export const useProfiles = create<Record<string, ProfileView>>()(() => ({}))

const patch = (uid: string, p: Partial<ProfileView>) =>
  useProfiles.setState((s) => ({ [uid]: { ...EMPTY_VIEW, ...s[uid], ...p } }))

function myUid(): string | null {
  const s = useAuth.getState()
  return s.status === 'signedIn' ? (s.user?.uid ?? null) : null
}

const inflight = new Map<string, Promise<void>>()

/** Reads someone's profile: their showcase and what I've sent them. Read again after a minute, or when `force`d. */
export function loadProfile(uid: string, force = false): Promise<void> {
  const cur = useProfiles.getState()[uid]
  if (!force && cur && cur.at && Date.now() - cur.at < 60_000) return Promise.resolve()
  const running = inflight.get(uid)
  if (running) return running
  const job = (async () => {
    const me = myUid()
    if (!me || me === uid) return
    patch(uid, { loading: true })
    let c: { db: Firestore; api: Api }
    try {
      c = await cloud()
    } catch {
      patch(uid, { loading: false, why: cur?.entries ? null : 'offline', at: Date.now() })
      return
    }
    const [show, sent, books] = await Promise.allSettled([
      c.api.getShowcase(c.db, uid),
      c.api.sharesSentTo(c.db, me, uid),
      c.api.cookbooksSentTo(c.db, me, uid),
    ])
    const next: Partial<ProfileView> = { loading: false, at: Date.now() }
    if (show.status === 'fulfilled') {
      next.entries = show.value
      next.why = null
    } else if (codeOf(show.reason) === 'permission-denied') {
      if (rulesLive == null) rulesLive = await c.api.showcaseRulesLive(c.db, me).catch(() => null)
      next.entries = null
      next.why = rulesLive === false ? 'setup' : 'locked'
    } else {
      // offline: keep what was there
      next.why = cur?.entries ? null : 'offline'
    }
    if (sent.status === 'fulfilled') next.sent = sent.value
    else if (!cur?.sent) next.sent = []
    // (refused too while the cookbook rules aren't published: then there are none to show)
    if (books.status === 'fulfilled') next.sentCookbooks = books.value
    else if (!cur?.sentCookbooks) next.sentCookbooks = []
    patch(uid, next)
  })().finally(() => inflight.delete(uid))
  inflight.set(uid, job)
  return job
}

/** One of their showcase recipes: from the loaded profile, else read (a preview opened on its own). */
export async function getShowcaseEntry(owner: string, id: ID): Promise<ShowcaseEntry | null> {
  const have = useProfiles.getState()[owner]?.entries?.find((e) => e.id === id)
  if (have) return have
  if (!myUid()) return null
  const c = await cloud()
  try {
    return await c.api.getShowcaseEntry(c.db, owner, id)
  } catch (err) {
    if (codeOf(err) === 'permission-denied') return null
    throw toCloudError(err)
  }
}

/** Saves one of someone's showcase recipes to my box (its card photo comes along). Returns the new recipe's id. */
export async function saveFromShowcase(owner: string, e: ShowcaseEntry, who: { name: string | null; handle: string | null }): Promise<ID> {
  if (!myUid()) throw new CloudError('Sign in first.', 'unauthenticated')
  let image: string | null = null
  if (e.thumb) {
    try {
      const c = await cloud()
      const photo = await c.api.photoFromDataUrl(e.thumb)
      if (photo) image = await c.api.storePhoto(photo)
    } catch {
      image = null // saved without its photo (the cover colour stands in)
    }
  }
  return useData.getState().addRecipe(draftFromShowcase(owner, e, image, who))
}

/** After sending them recipes: the "You sent" list again. */
export function refreshSent(uid: string): Promise<void> {
  return loadProfile(uid, true)
}

/** Loads the profile code's Firebase part ahead of time (opening a profile), so the first read doesn't wait. */
export function warmProfiles() {
  if (myUid()) void cloud().catch(() => {})
}
