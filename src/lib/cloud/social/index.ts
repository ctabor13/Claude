// Sharing, comments and messages, as the UI sees them. Main bundle: a zustand store plus actions; all Firestore work
// is in ./api, loaded with Firebase (loadCloud) the first time it is needed. Nothing runs unless someone is signed in.
//
//   initSocial()        once, from App: follows useAuth, starts/stops the live lists for the signed-in person
//   useSocial           chats, shares and cookbooks received, comment threads, blocked people, unread counts, profiles
//   useUnreadTotal()    the inbox badge
//   social.*            actions: send a recipe, a cookbook or a message, save a share or a cookbook, comment, block...
//   ./showcase          profiles: my published favourites and ratings, and reading a friend's (re-exported here)
import { create } from 'zustand'
import type { Firestore, Unsubscribe } from 'firebase/firestore'
import type { ID, Recipe } from '../../../types'
import type { Profile } from '../profiles'
import type { CloudPhoto } from '../images'
import { useAuth } from '../auth'
import { accountEpoch } from '../../accounts/registry'
import { CloudError, OFFLINE, toCloudError } from '../errors'
import { loadCloud } from '..'
import { useData } from '../../../store/data'
import { nav, useNav } from '../../../store/nav'
import { toast, useToast } from '../../../store/toast'
import { buzz } from '../../haptics'
import { takeSnapshot } from '../../safety'
import {
  COOKBOOK_BATCH, LIMITS, clip, cookbookMeta, displayName, draftFromShare, isLoose, isUnread, planBatches, planCookbookSave, portableImage, sharesIn,
  shortName, type Chat, type Comment, type CookbookShare, type Friend, type Message, type Share, type Thread,
} from './model'
import type { CookbookRecipeOut } from './api'
import { startShowcase } from './showcase'

export * from './model'
export {
  getShowcaseEntry, loadProfile, publishSoon, refreshSent, saveFromShowcase, useProfiles, useShowcase, warmProfiles,
  type ProfileView, type ProfileWhy, type PublishStatus,
} from './showcase'
export type { Profile } from '../profiles'

export interface SocialState {
  /** the signed-in uid the lists belong to */
  me: string | null
  /** the first chats snapshot has arrived */
  ready: boolean
  chats: Record<string, Chat>
  /** recipes sent to me (on their own, or in a cookbook) */
  shares: Record<string, Share>
  /** cookbooks sent to me (their recipes are in `shares`, tagged with the cookbook's id) */
  cookbooks: Record<string, CookbookShare>
  /** comment threads I'm in */
  threads: Record<string, Thread>
  blocked: Record<string, true>
  /** my friends list (one way) */
  friends: Record<string, Friend>
  /** unread messages per chat (only chats with something unread) */
  counts: Record<string, number>
  /** profiles by uid; null = no such person */
  people: Record<string, Profile | null>
}

const EMPTY: SocialState = { me: null, ready: false, chats: {}, shares: {}, cookbooks: {}, threads: {}, blocked: {}, friends: {}, counts: {}, people: {} }

export const useSocial = create<SocialState>()(() => ({ ...EMPTY }))

const set = (patch: Partial<SocialState>) => useSocial.setState(patch)
const get = () => useSocial.getState()

// ---------------------------------------------------------------------------
// Firebase, loaded on demand
// ---------------------------------------------------------------------------

type Api = typeof import('./api')
interface Cloud {
  db: Firestore
  profiles: typeof import('../profiles')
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
    .then(([c, api]) => ({ db: c.db, profiles: c.profiles, api }))
    .catch((err: unknown) => {
      cloudP = null
      throw err
    })
  return cloudP
}

function myUid(): string {
  const s = useAuth.getState()
  const uid = s.status === 'signedIn' ? s.user?.uid : null
  if (!uid) throw new CloudError('Sign in first.', 'unauthenticated')
  return uid
}

/**
 * A listener that comes back after errors (right after sign-in the rules can still see the old credentials for a
 * moment; a chat's first message may reach the server after its listener does). Returns the stop function.
 */
function resilient(open: (c: Cloud, onError: (err: unknown) => void) => Unsubscribe, onFail?: (err: unknown) => void): () => void {
  let stopped = false
  let unsub: Unsubscribe | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  const go = () => {
    if (stopped) return
    cloud()
      .then((c) => {
        if (stopped) return
        unsub = open(c, (err) => {
          unsub = null
          if (stopped) return
          if (attempt === 2) onFail?.(err)
          timer = setTimeout(go, [600, 1500, 4000, 10_000, 30_000, 60_000][Math.min(attempt++, 5)])
        })
      })
      .catch((err: unknown) => {
        if (stopped) return
        onFail?.(err)
        timer = setTimeout(go, [2000, 8000, 30_000][Math.min(attempt++, 2)])
      })
  }
  go()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsub?.()
  }
}

// ---------------------------------------------------------------------------
// The signed-in person's live lists
// ---------------------------------------------------------------------------

class Session {
  private stops: (() => void)[] = []
  private firstChats = true
  /** lastAt each chat's unread count was taken at */
  private counted = new Map<string, number | null>()

  readonly uid: string
  constructor(uid: string) {
    this.uid = uid
  }

  start() {
    const me = this.uid
    set({ ...EMPTY, me, people: get().people })
    this.stops.push(
      resilient((c, err) => c.api.watchChats(c.db, me, (list) => this.onChats(c, list), err)),
      resilient((c, err) =>
        c.api.watchShares(c.db, me, (list) => {
          set({ shares: Object.fromEntries(list.map((s) => [s.id, s])) })
          need(list.map((s) => s.from))
        }, err),
      ),
      resilient((c, err) =>
        c.api.watchCookbookShares(c.db, me, (list) => {
          set({ cookbooks: Object.fromEntries(list.map((x) => [x.id, x])) })
          need(list.map((x) => x.from))
        }, err),
      ),
      resilient((c, err) =>
        c.api.watchThreads(c.db, me, (list) => {
          set({ threads: Object.fromEntries(list.map((t) => [t.id, t])) })
        }, err),
      ),
      resilient((c, err) =>
        c.api.watchFriends(c.db, me, (list) => {
          set({ friends: Object.fromEntries(list.map((f) => [f.uid, f])) })
          need(list.map((f) => f.uid))
        }, err),
      ),
      resilient((c, err) =>
        c.api.watchBlocks(c.db, me, (uids) => {
          set({ blocked: Object.fromEntries(uids.map((u) => [u, true as const])) })
        }, err),
      ),
      // my favourites and ratings, as my friends see them on my profile
      startShowcase(me),
    )
  }

  private onChats(c: Cloud, list: Chat[]) {
    const me = this.uid
    const prev = get().chats
    const chats = Object.fromEntries(list.map((ch) => [ch.id, ch]))
    // Unread counts: an aggregation per chat whose latest message is new to me (once per new message).
    const counts = { ...get().counts }
    for (const ch of list) {
      if (!isUnread(ch, me)) {
        delete counts[ch.id]
        this.counted.delete(ch.id)
        continue
      }
      counts[ch.id] ??= 1
      if (this.counted.get(ch.id) === ch.lastAt) continue
      this.counted.set(ch.id, ch.lastAt)
      c.api
        .unreadCount(c.db, ch.id, ch.lastRead[me] ?? null)
        .then((n) => {
          const cur = get().chats[ch.id]
          if (cur && isUnread(cur, me) && cur.lastAt === ch.lastAt) set({ counts: { ...get().counts, [ch.id]: Math.max(1, n) } })
        })
        .catch(() => {})
    }
    set({ chats, counts, ready: true })
    need(list.map((ch) => ch.other))

    // Something new while the app is open: a toast (unless that chat is on screen, where it is simply read).
    const first = this.firstChats
    this.firstChats = false
    for (const ch of list) {
      if (!isUnread(ch, me)) continue
      if (ch.id === activeChat) {
        if (visible()) markRead(ch.id)
        continue
      }
      if (first || ch.lastAt === prev[ch.id]?.lastAt || get().blocked[ch.other]) continue
      void announce(ch)
    }
  }

  stop() {
    for (const s of this.stops) s()
    this.stops = []
  }
}

let session: Session | null = null

/** Follows the signed-in person: starts their lists, and clears everything when they sign out. Returns a stop function. */
export function initSocial(): () => void {
  const follow = () => {
    const a = useAuth.getState()
    const uid = a.status === 'signedIn' ? (a.user?.uid ?? null) : null
    if ((session?.uid ?? null) === uid) return
    session?.stop()
    session = null
    activeChat = null
    if (!uid) {
      set({ ...EMPTY })
      return
    }
    session = new Session(uid)
    session.start()
  }
  follow()
  const unsub = useAuth.subscribe(follow)
  const onVisible = () => {
    if (visible() && activeChat) markRead(activeChat)
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    unsub()
    document.removeEventListener('visibilitychange', onVisible)
    session?.stop()
    session = null
  }
}

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'

async function announce(ch: Chat) {
  await need([ch.other])
  const cur = get().chats[ch.id]
  if (!cur || !isUnread(cur, get().me ?? '') || cur.id === activeChat) return
  const who = shortName(get().people[ch.other])
  let text = `${who}: ${clip(ch.lastText, 60)}`
  let open = () => openChat(ch.other)
  if (ch.lastKind === 'cookbook') {
    // the cookbook document is written in the same batch as the chat
    const latest = Object.values(get().cookbooks)
      .filter((x) => x.from === ch.other)
      .sort((a, b) => (b.createdAt ?? Date.now()) - (a.createdAt ?? Date.now()))[0]
    text = latest ? `${who} shared a cookbook: ${clip(latest.name, 60)}` : `${who} shared a cookbook with you`
    if (latest) open = () => openCookbookShare(latest.id)
  } else if (ch.lastKind === 'recipe') {
    // the share itself usually lands with the chat; name the recipe when it has
    const latest = Object.values(get().shares)
      .filter((s) => s.from === ch.other)
      .sort((a, b) => (b.createdAt ?? Date.now()) - (a.createdAt ?? Date.now()))[0]
    text = latest ? `${who} sent you “${clip(latest.title, 60)}”` : `${who} sent you a recipe`
  }
  buzz('light')
  toast({ text, icon: ch.lastKind === 'text' ? 'info' : 'sparkles', action: { label: 'Open', run: open } }, 5000)
  toasted = { chat: ch.id, toast: useToast.getState().toast?.id ?? null }
}

// ---------------------------------------------------------------------------
// The chat on screen (read as messages arrive, no toast for it)
// ---------------------------------------------------------------------------

let activeChat: string | null = null
/** the toast that announced a message, so opening that chat can put it away */
let toasted: { chat: string; toast: string | null } | null = null

export function setActiveChat(chatId: string | null) {
  activeChat = chatId
  if (!chatId) return
  markRead(chatId)
  if (toasted?.chat === chatId && useToast.getState().toast?.id === toasted.toast) useToast.getState().hide()
}

const marking = new Set<string>()
/** Marks a chat read, if anything in it is unread (so reading never writes for nothing). */
export function markRead(chatId: string) {
  const me = get().me
  const chat = get().chats[chatId]
  if (!me || !chat || !isUnread(chat, me) || marking.has(chatId)) return
  marking.add(chatId)
  // The badge clears at once; the server's time replaces this guess.
  const counts = { ...get().counts }
  delete counts[chatId]
  set({ chats: { ...get().chats, [chatId]: { ...chat, lastRead: { ...chat.lastRead, [me]: Math.max(Date.now(), chat.lastAt ?? 0) } } }, counts })
  void cloud()
    .then((c) => c.api.markRead(c.db, me, chatId))
    .catch(() => {})
    .finally(() => setTimeout(() => marking.delete(chatId), 1000))
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const wanted = new Set<string>()
const fetching = new Map<string, Promise<void>>()
let flushing: Promise<void> | null = null

/** Loads the profiles of these people into `people` (once each). Resolves when they're in. */
export function need(uids: (string | null | undefined)[]): Promise<void> {
  const have = get().people
  const waits: Promise<void>[] = []
  for (const u of uids) {
    if (!u || u in have) continue
    const f = fetching.get(u)
    if (f) waits.push(f)
    else wanted.add(u)
  }
  if (wanted.size) {
    flushing ??= Promise.resolve().then(flushPeople)
    waits.push(flushing)
  }
  return Promise.all(waits).then(() => {})
}

async function flushPeople() {
  flushing = null
  const uids = [...wanted]
  wanted.clear()
  const job = (async () => {
    try {
      const c = await cloud()
      const found = await c.profiles.getProfiles(c.db, uids)
      const people = { ...get().people }
      for (const u of uids) people[u] = found.get(u) ?? null
      set({ people })
    } catch {
      /* offline: asked again next time someone needs them */
    }
  })()
  for (const u of uids) fetching.set(u, job)
  await job
  for (const u of uids) fetching.delete(u)
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Opens the chat with someone. */
export function openChat(uid: string) {
  const top = useNav.getState().stack.at(-1)?.route
  if (top?.name === 'chat' && top.uid === uid) return
  nav.push({ name: 'chat', uid })
}

/** Opens a cookbook someone sent me (or I sent): its preview, with Save cookbook. */
export function openCookbookShare(id: string) {
  const top = useNav.getState().stack.at(-1)?.route
  if (top?.name === 'cookbookShare' && top.id === id) return
  nav.push({ name: 'cookbookShare', id })
}

/** Opens someone's profile (mine shows how my friends see me). Back to it instead, when it's the screen below. */
export function openProfile(uid: string) {
  const stack = useNav.getState().stack
  const top = stack.at(-1)?.route
  if (top?.name === 'profile' && top.uid === uid) return
  const below = stack.at(-2)?.route
  if (below?.name === 'profile' && below.uid === uid) return nav.pop()
  nav.push({ name: 'profile', uid })
}

/** The person with this @handle (cached with the other profiles), or null. */
async function findByHandle(handle: string): Promise<Profile | null> {
  const c = await cloud()
  const p = await c.profiles.findByHandle(c.db, handle)
  if (p) set({ people: { ...get().people, [p.uid]: p } })
  return p
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> {
  return Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))])
}

export interface SendResult {
  sent: string[]
  /** still on its way (slow or lost connection); it goes out while the app stays open */
  queued: string[]
  failed: { uid: string; message: string }[]
}

/** Sends a recipe to each of these people (photo included when it is a photo on this phone). */
async function sendRecipe(recipe: Recipe, to: string[], note: string | null): Promise<SendResult> {
  const me = myUid()
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new CloudError(OFFLINE, 'cloud/offline')
  const c = await cloud()
  const { photo, thumb } = await c.api.photoFor(recipe.image)
  const out: SendResult = { sent: [], queued: [], failed: [] }
  for (const uid of to) {
    try {
      const r = await withTimeout(c.api.sendRecipeTo(c.db, me, uid, { recipe, note, photo, thumb }), 25_000)
      if (r === 'timeout') out.queued.push(uid)
      else out.sent.push(uid)
    } catch (err) {
      const e = toCloudError(err)
      out.failed.push({ uid, message: e.code === 'permission-denied' ? 'They aren’t accepting recipes from you.' : e.message })
    }
  }
  return out
}

/** Sends a text message. It shows at once; a failure (blocked, offline for good) comes back as a toast. */
async function sendText(other: string, text: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  const { done } = c.api.sendText(c.db, me, other, text)
  done.catch((err: unknown) => {
    buzz('error')
    const e = toCloudError(err)
    toast({ text: e.code === 'permission-denied' ? 'Message not delivered. They aren’t accepting messages from you.' : e.message || 'Message not sent.', icon: 'info' }, 4500)
  })
}

/** The latest messages of a chat, live. Returns the stop function. */
function watchMessages(chatId: string, count: number, next: (m: Message[], more: boolean) => void, onFail?: (err: unknown) => void) {
  return resilient((c, err) => c.api.watchMessages(c.db, chatId, count, next, err), onFail)
}

function watchComments(threadId: string, next: (c: Comment[]) => void, onFail?: (err: unknown) => void) {
  return resilient((c, err) => c.api.watchComments(c.db, threadId, next, err), onFail)
}

async function addComment(threadId: string, text: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  await c.api.addComment(c.db, me, threadId, text).done
}

async function deleteComment(threadId: string, id: string): Promise<void> {
  const c = await cloud()
  await c.api.deleteComment(c.db, threadId, id)
}

/** Adds someone to my friends list (they aren't asked or told). */
async function addFriend(p: Pick<Profile, 'uid' | 'handle' | 'displayName'>): Promise<void> {
  const me = myUid()
  if (p.uid === me) throw new CloudError('That’s you.', 'cloud/self')
  const c = await cloud()
  const friend: Friend = { uid: p.uid, handle: p.handle, displayName: p.displayName, addedAt: get().friends[p.uid]?.addedAt ?? Date.now() }
  set({ friends: { ...get().friends, [p.uid]: friend } })
  try {
    await c.api.addFriend(c.db, me, p)
  } catch (err) {
    const friends = { ...get().friends }
    delete friends[p.uid]
    set({ friends })
    throw toCloudError(err)
  }
}

async function removeFriend(uid: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  const before = get().friends[uid]
  const friends = { ...get().friends }
  delete friends[uid]
  set({ friends })
  try {
    await c.api.removeFriend(c.db, me, uid)
  } catch (err) {
    if (before) set({ friends: { ...get().friends, [uid]: before } })
    throw toCloudError(err)
  }
}

async function block(uid: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  set({ blocked: { ...get().blocked, [uid]: true } })
  try {
    await c.api.block(c.db, me, uid)
  } catch (err) {
    const blocked = { ...get().blocked }
    delete blocked[uid]
    set({ blocked })
    throw toCloudError(err)
  }
}

async function unblock(uid: string): Promise<void> {
  const me = myUid()
  const c = await cloud()
  const blocked = { ...get().blocked }
  delete blocked[uid]
  set({ blocked })
  try {
    await c.api.unblock(c.db, me, uid)
  } catch (err) {
    set({ blocked: { ...get().blocked, [uid]: true } })
    throw toCloudError(err)
  }
}

/** A share by id: from the list of received ones, else read (a sender opening their own card). */
async function getShare(id: string): Promise<Share | null> {
  const have = get().shares[id]
  if (have) return have
  const c = await cloud()
  return c.api.getShare(c.db, id)
}

/** Photos of shares opened this session (a few; each is up to ~700 KB). */
const photos = new Map<string, Promise<CloudPhoto | null>>()
function sharePhoto(share: Share): Promise<CloudPhoto | null> {
  if (!share.hasPhoto) return Promise.resolve(null)
  let p = photos.get(share.id)
  if (!p) {
    p = cloud()
      .then((c) => c.api.getSharePhoto(c.db, share.id))
      .catch((err: unknown) => {
        photos.delete(share.id)
        throw err
      })
    photos.set(share.id, p)
    while (photos.size > 4) photos.delete(photos.keys().next().value!)
  }
  return p
}

/** The share's photo as a URL for <img>, or null. */
async function sharePhotoUrl(share: Share): Promise<string | null> {
  const p = await sharePhoto(share).catch(() => null)
  return p ? `data:${p.type || 'image/jpeg'};base64,${p.data}` : null
}

/** Saves a received recipe into my box (photo and all) and tells the sender. Returns the new recipe's id. */
async function saveShare(share: Share): Promise<string> {
  myUid()
  const c = await cloud()
  let image: string | null = null
  if (share.hasPhoto) {
    const photo = await sharePhoto(share).catch(() => null)
    if (photo) image = await c.api.storePhoto(photo).catch(() => null)
  }
  await need([share.from])
  const p = get().people[share.from]
  const id = useData.getState().addRecipe(draftFromShare(share, image, { name: p?.displayName ?? null, handle: p?.handle ?? null }))
  void c.api.markSaved(c.db, share.id).catch(() => {})
  return id
}

/** Takes a share out of "Shared with you" (and out of the sender's reach: it is deleted). */
async function removeShare(share: Share): Promise<void> {
  const c = await cloud()
  const shares = { ...get().shares }
  delete shares[share.id]
  set({ shares })
  await c.api.removeShare(c.db, share)
}

// ---------------------------------------------------------------------------
// Cookbooks
// ---------------------------------------------------------------------------

export interface CookbookSendProgress {
  /** recipes of the cookbook on their way so far */
  sent: number
  total: number
  /** 0..1 over everything: every person, every batch */
  fraction: number
}

export type CookbookSendResult = SendResult & {
  /** the cookbook share made for each person it went to */
  ids: Record<string, string>
  /** how many recipes went (a cookbook bigger than LIMITS.cookbookRecipes goes as its first ones) */
  count: number
}

const refusal = (err: unknown) => {
  const e = toCloudError(err)
  return e.code === 'permission-denied' ? 'They aren’t accepting recipes from you.' : e.message
}

/**
 * Sends a cookbook (any list of recipes, under a cookbook's name, colour and icon) to each of these people as one
 * thing: its recipes in batches (each photo encoded once for everyone), then the cookbook and one chat card each.
 * Someone a batch fails for gets nothing more, and what had gone to them is taken back.
 */
async function sendCookbook(
  book: { name: string; color?: string | null; icon?: string | null },
  recipes: Recipe[],
  to: string[],
  note: string | null,
  onProgress?: (p: CookbookSendProgress) => void,
): Promise<CookbookSendResult> {
  const me = myUid()
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new CloudError(OFFLINE, 'cloud/offline')
  const c = await cloud()
  const list = recipes.slice(0, LIMITS.cookbookRecipes)
  const out: CookbookSendResult = { sent: [], queued: [], failed: [], ids: {}, count: list.length }
  if (!list.length || !to.length) return out
  const meta = cookbookMeta(book)
  for (const u of to) out.ids[u] = c.api.newCookbookShareId(c.db)
  const failed = new Map<string, string>()
  /** people whose writes are slow to be confirmed: the rest goes out after them without waiting */
  const slow = new Set<string>()
  const later: Promise<void>[] = []
  const written = new Map<string, { id: string; hasPhoto: boolean }[]>(to.map((u) => [u, []]))
  const covers: string[] = []
  const units = list.length * to.length + to.length
  let done = 0
  let sent = 0
  const report = () => onProgress?.({ sent, total: list.length, fraction: Math.min(1, done / units) })
  report()

  /** Commits a write for one person: waits up to 25 s, after which it goes on in the background. */
  const commit = async (u: string, job: Promise<void>): Promise<void> => {
    const guarded = job.catch((err: unknown) => {
      if (!failed.has(u)) failed.set(u, refusal(err))
      throw err
    })
    if (slow.has(u)) {
      later.push(guarded.catch(() => {}))
      return
    }
    try {
      if ((await withTimeout(guarded, 25_000)) === 'timeout') {
        slow.add(u)
        later.push(guarded.catch(() => {}))
      }
    } catch {
      /* recorded in failed */
    }
  }

  // A batch at a time (COOKBOOK_BATCH): its photos are encoded, it is split by size if need be, and sent to everyone.
  const step = COOKBOOK_BATCH.recipes
  for (let i = 0; i < list.length; i += step) {
    const chunk: CookbookRecipeOut[] = []
    for (let pos = i; pos < Math.min(list.length, i + step); pos++) {
      const r = list[pos]
      const { photo, thumb } = await c.api.photoFor(r.image)
      chunk.push({ recipe: r, pos, photo, thumb })
      if (covers.length < LIMITS.covers) {
        const cover = portableImage(r.image) ?? (photo ? await c.api.makeThumb(photo, 150, LIMITS.cover).catch(() => null) : null)
        if (cover) covers.push(cover)
      }
    }
    const sizes = chunk.map((it) => (it.photo?.data.length ?? 0) + (it.thumb?.length ?? 0) + JSON.stringify(it.recipe).length)
    for (const idx of planBatches(sizes)) {
      const items = idx.map((k) => chunk[k])
      for (const u of to) {
        if (failed.has(u)) continue
        const { shareIds, done: job } = c.api.sendCookbookPart(c.db, me, u, out.ids[u], items)
        written.get(u)!.push(...shareIds.map((id, k) => ({ id, hasPhoto: !!items[k].photo })))
        await commit(u, job)
        done += items.length
        report()
      }
      sent += items.length
      report()
    }
    if (to.every((u) => failed.has(u))) break
  }

  // The cookbook itself, its chat card and the notification, once its recipes are there.
  for (const u of to) {
    if (failed.has(u)) continue
    await commit(u, c.api.finishCookbook(c.db, me, u, out.ids[u], { ...meta, count: list.length, note, covers }))
    done++
    report()
  }
  const settle = (u: string) => {
    if (!failed.has(u)) return
    // Take back what went to them, so nothing half-sent lingers (they never saw it: no cookbook, no card).
    void c.api.removeShares(c.db, written.get(u) ?? []).catch(() => {})
  }
  for (const u of to) {
    if (failed.has(u)) {
      out.failed.push({ uid: u, message: failed.get(u)! })
      settle(u)
    } else if (slow.has(u)) out.queued.push(u)
    else out.sent.push(u)
  }
  if (out.queued.length) {
    // Slow ones finish while the app stays open; say so if one fails after all.
    void Promise.all(later).then(() => {
      const lost = out.queued.filter((u) => failed.has(u))
      for (const u of lost) settle(u)
      if (lost.length) {
        buzz('error')
        toast({ text: `Couldn’t send ${meta.name} to ${lostNames(lost)}. ${failed.get(lost[0])}`, icon: 'info' }, 5000)
      }
    })
  }
  return out
}

const lostNames = (uids: string[]) => uids.map((u) => shortName(get().people[u])).join(', ')

/** A cookbook share by id: from the ones sent to me, else read (a sender opening their own card). */
async function getCookbookShare(id: string): Promise<CookbookShare | null> {
  const have = get().cookbooks[id]
  if (have) return have
  const c = await cloud()
  return c.api.getCookbookShare(c.db, id)
}

/** The recipes of a cookbook share, in order: from the live list when they're all in, else read. */
async function cookbookRecipes(cb: CookbookShare): Promise<Share[]> {
  const me = myUid()
  if (cb.to === me) {
    const have = sharesIn(cb, Object.values(get().shares))
    if (have.length >= cb.count) return have
  }
  const c = await cloud()
  return sharesIn(cb, await c.api.cookbookShareRecipes(c.db, me, cb))
}

export interface CookbookSaved {
  /** the cookbook they went into */
  into: ID
  /** made for them (no cookbook of mine had that name) */
  created: boolean
  /** the new recipes, in the cookbook's order */
  saved: ID[]
  /** copies I had saved from these shares before, now in the cookbook too */
  filed: ID[]
  /** puts everything back: the new copies go, the earlier copies leave the cookbook, a cookbook made for it goes */
  undo: () => void
}

/**
 * Saves a cookbook someone sent me: into my cookbook with the same name (or a new one with their name, colour and
 * icon), every recipe not saved from these shares before, photos and all. An earlier copy of my recipes and
 * cookbooks is kept first (Settings > Your data > Earlier copies). `onEach` hears of each recipe as it lands.
 */
async function saveCookbook(cb: CookbookShare, shares: Share[], onEach?: (share: Share, id: ID, i: number, n: number) => void): Promise<CookbookSaved> {
  myUid()
  const c = await cloud()
  const data = useData.getState()
  void takeSnapshot('shared', data)
  const plan = planCookbookSave(cb, shares, data.recipes, data.collections)
  const meta = cookbookMeta(cb)
  const created = !plan.into
  const into = plan.into ?? data.addCollection(meta.name, meta.color ?? '#9d7fff', meta.icon ?? 'BookOpen')
  const before = new Map(plan.file.map((id) => [id, useData.getState().recipes[id]?.collectionIds ?? []]))
  if (plan.file.length) useData.getState().addRecipesToCollection(plan.file, into)

  await need([cb.from])
  const p = get().people[cb.from]
  const sender = { name: p?.displayName ?? null, handle: p?.handle ?? null }
  // Photos are fetched a few ahead of the one being saved, so they land one after another.
  const photoOf = (s: Share) => (s.hasPhoto ? sharePhoto(s).catch(() => null) : Promise.resolve(null))
  const ahead = new Map<string, Promise<CloudPhoto | null>>()
  const fetch = (k: number) => {
    const s = plan.save[k]
    if (s && !ahead.has(s.id)) ahead.set(s.id, photoOf(s))
  }
  const saved: ID[] = []
  for (let k = 0; k < plan.save.length; k++) {
    for (let j = k; j < k + 3; j++) fetch(j)
    const s = plan.save[k]
    const photo = await ahead.get(s.id)!
    ahead.delete(s.id)
    const image = photo ? await c.api.storePhoto(photo).catch(() => null) : null
    const id = useData.getState().addRecipe({ ...draftFromShare(s, image, sender), collectionIds: [into] })
    saved.push(id)
    onEach?.(s, id, k, plan.save.length)
  }
  // The sender sees it saved.
  void c.api.markCookbookSaved(c.db, cb.id, plan.save.map((s) => s.id)).catch(() => {})

  const undo = () => {
    const st = useData.getState()
    st.deleteRecipes(saved)
    for (const [id, ids] of before) if (useData.getState().recipes[id]) useData.getState().setRecipeCollections(id, ids)
    if (created && !Object.values(useData.getState().recipes).some((r) => r.collectionIds.includes(into))) useData.getState().deleteCollection(into)
  }
  return { into, created, saved, filed: plan.file, undo }
}

/** Takes a cookbook I sent back: its recipes (and their photos), then the cookbook itself. */
async function unsendCookbook(cb: CookbookShare): Promise<void> {
  const me = myUid()
  if (cb.from !== me) throw new CloudError('Only the person who sent it can take it back.', 'permission-denied')
  const c = await cloud()
  const shares = await c.api.cookbookShareRecipes(c.db, me, cb)
  await c.api.removeShares(c.db, shares, cb.id)
}

/** Warms up Firebase and the social code (e.g. when the share sheet opens), so the first tap doesn't wait. */
function warm() {
  void cloud().catch(() => {})
}

export const social = {
  findByHandle,
  sendRecipe,
  sendCookbook,
  getCookbookShare,
  cookbookRecipes,
  saveCookbook,
  unsendCookbook,
  sendText,
  watchMessages,
  watchComments,
  addComment,
  deleteComment,
  addFriend,
  removeFriend,
  block,
  unblock,
  getShare,
  sharePhotoUrl,
  saveShare,
  removeShare,
  markRead,
  warm,
}

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

/** Unread messages across my chats (blocked people's don't count). */
export function unreadTotal(s: SocialState): number {
  if (!s.me) return 0
  let n = 0
  for (const ch of Object.values(s.chats)) {
    if (!s.blocked[ch.other] && isUnread(ch, s.me)) n += s.counts[ch.id] ?? 1
  }
  return n
}

export const useUnreadTotal = () => useSocial(unreadTotal)

/** My chats, newest first, without blocked people's. */
export function chatList(s: Pick<SocialState, 'chats' | 'blocked'>): Chat[] {
  return Object.values(s.chats)
    .filter((c) => !s.blocked[c.other] && c.lastAt)
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
}

/** Recipes sent to me on their own (a cookbook's recipes show with it), newest first, without blocked people's. */
export function shareList(s: Pick<SocialState, 'shares' | 'blocked'>): Share[] {
  return Object.values(s.shares)
    .filter((x) => !s.blocked[x.from] && isLoose(x))
    .sort((a, b) => (b.createdAt ?? Date.now()) - (a.createdAt ?? Date.now()))
}

/** Cookbooks sent to me, newest first, without blocked people's. */
export function cookbookShareList(s: Pick<SocialState, 'cookbooks' | 'blocked'>): CookbookShare[] {
  return Object.values(s.cookbooks)
    .filter((x) => !s.blocked[x.from])
    .sort((a, b) => (b.createdAt ?? Date.now()) - (a.createdAt ?? Date.now()))
}

/** My friends, by name, without anyone I've blocked. Names come from their profiles when loaded. */
export function friendList(s: Pick<SocialState, 'friends' | 'blocked' | 'people'>): Friend[] {
  const name = (f: Friend) => displayName(s.people[f.uid] ?? f).toLowerCase()
  return Object.values(s.friends)
    .filter((f) => !s.blocked[f.uid])
    .sort((a, b) => name(a).localeCompare(name(b)))
}

/** People I've talked with, most recent first (for "send to"). */
export function recentPeople(s: Pick<SocialState, 'chats' | 'blocked' | 'shares' | 'cookbooks'>): string[] {
  const seen = new Set<string>()
  for (const c of chatList(s)) seen.add(c.other)
  for (const x of shareList(s)) seen.add(x.from)
  for (const x of cookbookShareList(s)) seen.add(x.from)
  return [...seen]
}
