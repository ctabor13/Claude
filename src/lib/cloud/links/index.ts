// Send to phone, as the UI sees it. Main bundle: a zustand store plus actions; the Firestore work is in ./api, loaded
// with Firebase (loadCloud) once someone is signed in. Nothing runs for signed-out people.
//
//   initLinks()        once, from App: follows useAuth, watches the account's queued links
//   useLinks           the links (tombstones left out), for the web version's "waiting for your phone" lists
//   sendToPhone(url)   the web version: queue a link for the phone
//
// On the phone (the Android app) every queued link is claimed, imported like a pasted link, added to the recipes and
// marked done; the recipe reaches the web version through sync. On the web, a link finishing shows a toast.
import { create } from 'zustand'
import type { Firestore, Unsubscribe } from 'firebase/firestore'
import { useAuth } from '../auth'
import { accountEpoch, slotKey } from '../../accounts/registry'
import { cloudEnabled } from '../config'
import { CloudError } from '../errors'
import { useSync } from '../syncStatus'
import { loadCloud } from '..'
import { isNative } from '../../platform'
import { uid as randomId } from '../../id'
import { hostname } from '../../format'
import { ImportError, draftToRecipe, importFromUrl } from '../../importRecipe'
import { useData } from '../../../store/data'
import { nav, useNav } from '../../../store/nav'
import { toast } from '../../../store/toast'
import { fileNew } from '../../organize/autofile'
import { expired, newLinkId, nextToImport, queuedFor, type LinkStatus, type QueuedLink } from './model'

export * from './model'

export interface LinksState {
  me: string | null
  /** the first snapshot has arrived */
  ready: boolean
  /** every live link, newest first */
  links: QueuedLink[]
}

const EMPTY: LinksState = { me: null, ready: false, links: [] }
export const useLinks = create<LinksState>()(() => ({ ...EMPTY }))

/** The web version can hand links to the phone; the app reads them itself. */
export const sendToPhoneAvailable = (): boolean => cloudEnabled && !isNative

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

function myUid(): string {
  const s = useAuth.getState()
  const id = s.status === 'signedIn' ? s.user?.uid : null
  if (!id) throw new CloudError('Sign in first.', 'unauthenticated')
  return id
}

/** This app's name for itself while it works on a link (another phone leaves it alone). */
const DEVICE = randomId()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Queues a link for the phone; the same page already waiting is reused. Resolves with its id. */
export async function sendToPhone(url: string): Promise<string> {
  const me = myUid()
  const known = queuedFor(useLinks.getState().links, url)
  const c = await cloud()
  if (known) {
    if (known.status === 'failed') await c.api.patchLink(c.db, me, known.id, { status: 'waiting', error: null, device: null })
    return known.id
  }
  const id = newLinkId(randomId())
  // Shown at once (the listener confirms it a moment later).
  const now = Date.now()
  const draft: QueuedLink = { id, url, status: 'waiting', error: null, recipeId: null, title: null, device: null, createdAt: now, updatedAt: now, deleted: false }
  useLinks.setState((s) => ({ links: [draft, ...s.links.filter((l) => l.id !== id)] }))
  session?.saw(id, 'waiting')
  try {
    await c.api.queueLink(c.db, me, id, url)
  } catch (err) {
    useLinks.setState((s) => ({ links: s.links.filter((l) => l.id !== id) }))
    throw err
  }
  return id
}

/** Tries a failed link again. */
export async function resendLink(id: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  session?.saw(id, 'waiting')
  await c.api.patchLink(c.db, me, id, { status: 'waiting', error: null, device: null })
}

/** Takes a link off the list. */
export async function forgetLink(id: string): Promise<void> {
  const me = myUid()
  useLinks.setState((s) => ({ links: s.links.filter((l) => l.id !== id) }))
  const c = await cloud()
  await c.api.forgetLink(c.db, me, id)
}

// ---------------------------------------------------------------------------
// The signed-in person's queue
// ---------------------------------------------------------------------------

class Session {
  readonly uid: string
  private stopped = false
  private unsub: Unsubscribe | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private attempt = 0
  /** each link's status when this device last looked: a change from it is news */
  private seen = new Map<string, LinkStatus>()
  private tried = new Set<string>()
  private tidied = new Set<string>()
  private busy = false

  constructor(uid: string) {
    this.uid = uid
  }

  start() {
    useLinks.setState({ ...EMPTY, me: this.uid })
    this.listen()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.unsub?.()
    this.unsub = null
  }

  saw(id: string, status: LinkStatus) {
    this.seen.set(id, status)
  }

  private listen() {
    cloud()
      .then((c) => {
        if (this.stopped) return
        this.unsub = c.api.watchLinks(
          c.db,
          this.uid,
          (links) => this.onLinks(c, links),
          () => this.retry(),
        )
      })
      .catch(() => this.retry())
  }

  private retry() {
    this.unsub = null
    if (this.stopped) return
    this.timer = setTimeout(() => this.listen(), [1500, 5000, 15_000, 60_000][Math.min(this.attempt++, 3)])
  }

  private onLinks(c: Cloud, all: QueuedLink[]) {
    if (this.stopped) return
    this.attempt = 0
    const live = all.filter((l) => !l.deleted).sort((a, b) => b.createdAt - a.createdAt)
    useLinks.setState({ ready: true, links: live })
    const now = Date.now()
    for (const l of live) {
      const before = this.seen.get(l.id)
      this.seen.set(l.id, l.status)
      // Sent again from the web: worth another go.
      if (before && before !== l.status && l.status === 'waiting') this.tried.delete(l.id)
      if (!isNative && before && before !== l.status) this.announce(l)
      if (expired(l, now) && !this.tidied.has(l.id)) {
        this.tidied.add(l.id)
        void c.api.forgetLink(c.db, this.uid, l.id).catch(() => this.tidied.delete(l.id))
      }
    }
    if (isNative) void this.pump(c)
  }

  /** The web version: a link it watched finished on the phone. */
  private announce(l: QueuedLink) {
    // The import screen showing this link says it already.
    const top = useNav.getState().stack.at(-1)?.route
    if (top?.name === 'import' && top.url === l.url) return
    if (l.status === 'done' && l.recipeId) {
      const id = l.recipeId
      void whenRecipe(id).then((ok) => {
        if (!ok || this.stopped) return
        const title = useData.getState().recipes[id]?.title || l.title || 'Your recipe'
        toast({ text: `“${title}” is in your recipes`, icon: 'check', action: { label: 'Open', run: () => nav.openRecipe(id) } }, 6000)
      })
    } else if (l.status === 'failed') {
      toast(
        {
          text: `Your phone couldn’t read ${hostname(l.url) ?? 'that page'}`,
          icon: 'info',
          action: { label: 'Paste text', run: () => useNav.getState().openTextImport('', l.url) },
        },
        8000,
      )
    }
  }

  /** The phone: imports waiting links one at a time, oldest first. */
  private async pump(c: Cloud) {
    if (this.busy) return
    this.busy = true
    try {
      while (!this.stopped) {
        const next = nextToImport(useLinks.getState().links, Date.now(), this.tried)
        if (!next) break
        this.tried.add(next.id)
        let mine = false
        try {
          mine = await c.api.claimLink(c.db, this.uid, next.id, DEVICE)
        } catch {
          mine = false
        }
        if (mine && !this.stopped) await this.importOne(c, next)
      }
    } finally {
      this.busy = false
    }
  }

  private async importOne(c: Cloud, l: QueuedLink) {
    const already = Object.values(useData.getState().recipes).find((r) => r.sourceUrl === l.url)
    if (already) {
      await c.api.patchLink(c.db, this.uid, l.id, { status: 'done', recipeId: already.id, title: already.title, error: null }).catch(() => {})
      return
    }
    try {
      const parsed = await importFromUrl(l.url)
      // Stopped, or someone else's recipes are showing now (lib/accounts): it stays queued for this person.
      if (this.stopped || useData.getState().slot !== slotKey(this.uid)) return
      const id = useData.getState().addRecipe(draftToRecipe(parsed))
      const title = useData.getState().recipes[id]?.title || parsed.title || null
      // Every recipe lives in a cookbook: this one goes into its best guess (Change in the toast).
      fileNew(id, {
        filed: (cookbook) => `Added “${title ?? 'a recipe'}” to ${cookbook}`,
        plain: `Added “${title ?? 'a recipe'}” from the web`,
        action: { label: 'Open', run: () => nav.openRecipe(id) },
      })
      // The recipe goes up before the link says it's done, so the web version finds it when it looks.
      await pushed()
      await c.api.patchLink(c.db, this.uid, l.id, { status: 'done', recipeId: id, title, error: null })
    } catch (e) {
      if (this.stopped) return
      const message = e instanceof ImportError ? e.message : 'We couldn’t open that page.'
      await c.api.patchLink(c.db, this.uid, l.id, { status: 'failed', error: message }).catch(() => {})
      toast(
        {
          text: `Couldn’t import ${hostname(l.url) ?? 'a link'} from the web`,
          icon: 'info',
          // The full import screen has the other ways in (scan the page, paste the text, read it with AI).
          action: {
            label: 'Open',
            run: () => {
              void forgetLink(l.id).catch(() => {})
              useNav.getState().push({ name: 'import', url: l.url, from: 'link' })
            },
          },
        },
        8000,
      )
    }
  }
}

/** Waits (a while) for sync to send what's pending. */
async function pushed(max = 15_000) {
  await sleep(400)
  const end = Date.now() + max
  while (Date.now() < end) {
    const s = useSync.getState()
    if (s.pending === 0 || s.phase === 'idle') return
    await sleep(400)
  }
}

/** Resolves true once the recipe has arrived through sync, false if it doesn't within a minute. */
function whenRecipe(id: string, max = 60_000): Promise<boolean> {
  if (useData.getState().recipes[id]) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop()
      resolve(false)
    }, max)
    const stop = useData.subscribe((s) => {
      if (!s.recipes[id]) return
      clearTimeout(timer)
      stop()
      resolve(true)
    })
  })
}

let session: Session | null = null

/** Follows the signed-in person. Returns the stop function (App's effect cleanup). */
export function initLinks(): () => void {
  if (!cloudEnabled) return () => {}
  const follow = () => {
    const a = useAuth.getState()
    const id = a.status === 'signedIn' ? (a.user?.uid ?? null) : null
    if ((session?.uid ?? null) === id) return
    session?.stop()
    session = null
    if (!id) {
      useLinks.setState({ ...EMPTY })
      return
    }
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

/** True once someone is signed in; waits (a little) while a session resumes at launch. */
export function whenSignedIn(max = 8000): Promise<boolean> {
  const now = useAuth.getState().status
  if (now === 'signedIn') return Promise.resolve(true)
  if (now !== 'loading') return Promise.resolve(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      stop()
      resolve(useAuth.getState().status === 'signedIn')
    }, max)
    const stop = useAuth.subscribe((s) => {
      if (s.status === 'loading') return
      clearTimeout(timer)
      stop()
      resolve(s.status === 'signedIn')
    })
  })
}
