// Sharing, comments and messages on Firestore. Lazy: reached only through import() from ./index (the UI's store), so
// the SDK stays out of the main bundle. Every function takes the Firestore instance and the signed-in uid, which is
// how the emulator tests drive several people at once.
//
// Writes are few and batched: a message is one batch (the message + the chat's last-message fields), a recipe sent
// to one person is one batch (thread membership + share + photo + chat + recipe card). A cookbook sent to one person
// is a few batches of its recipes (thread + share + photo each, tagged with the cookbook), then one batch with the
// cookbook document, the chat and its card. Read marks are written only when something is unread. Lists are listened
// to with single-field queries (no composite indexes to deploy).
import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  FieldPath,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore'
import type { Recipe } from '../../../types'
import { load } from '../../persist'
import { base64ToBlob, devicePhotos, encodePhoto, type CloudPhoto } from '../images'
import { uid } from '../../id'
import {
  LIMITS, chatIdFor, chatMembers, clip, cookbookMeta, devicePhotoOf, portableImage, previewOf, recipeSnapshot, safeCover, threadIdFor,
  type Chat, type Comment, type CookbookRef, type CookbookShare, type Friend, type Message, type MessageKind, type Share, type ShareRef,
  type SharedRecipe, type Thread,
} from './model'

type OnError = (err: unknown) => void

const ms = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number } | null | undefined
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null
}
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
/** Server timestamps still on their way show as the device's estimate. */
const ESTIMATE = { serverTimestamps: 'estimate' } as const

// ---------------------------------------------------------------------------
// Reading documents
// ---------------------------------------------------------------------------

export function toChat(id: string, d: DocumentData, me: string): Chat | null {
  const members = Array.isArray(d.members) ? (d.members as string[]) : []
  if (members.length !== 2 || !members.includes(me)) return null
  const lastRead: Record<string, number> = {}
  for (const [k, v] of Object.entries((d.lastRead as Record<string, unknown> | undefined) ?? {})) {
    const t = ms(v)
    if (t != null) lastRead[k] = t
  }
  return {
    id,
    members: members as [string, string],
    other: members[0] === me ? members[1] : members[0],
    lastAt: ms(d.lastAt),
    lastFrom: str(d.lastFrom),
    lastText: str(d.lastText) ?? '',
    lastKind: kindOf(d.lastKind),
    lastRead,
  }
}

const kindOf = (v: unknown): MessageKind => (v === 'recipe' || v === 'cookbook' ? v : 'text')
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null)

function toCookbookRef(v: unknown): CookbookRef | null {
  const c = v as Record<string, unknown> | null
  if (!c || typeof c.id !== 'string') return null
  const covers = Array.isArray(c.covers) ? c.covers.map(safeCover).filter((x): x is string => !!x).slice(0, LIMITS.covers) : []
  return { id: c.id, ...cookbookMeta({ name: str(c.name) ?? 'A cookbook', color: str(c.color), icon: str(c.icon) }), count: Math.max(0, int(c.count) ?? 0), covers }
}

function toShareRef(v: unknown): ShareRef | null {
  const s = v as Record<string, unknown> | null
  if (!s || typeof s.id !== 'string') return null
  return { id: s.id, title: str(s.title) ?? 'A recipe', image: str(s.image), thumb: str(s.thumb) }
}

function toMessage(s: QueryDocumentSnapshot): Message {
  const d = s.data(ESTIMATE)
  const kind = kindOf(d.kind)
  return {
    id: s.id,
    from: str(d.from) ?? '',
    kind,
    text: str(d.text) ?? '',
    at: ms(d.at) ?? Date.now(),
    share: kind === 'recipe' ? toShareRef(d.share) : null,
    cookbook: kind === 'cookbook' ? toCookbookRef(d.cookbook) : null,
    pending: s.metadata.hasPendingWrites,
  }
}

export function toShare(id: string, d: DocumentData): Share {
  return {
    id,
    from: str(d.from) ?? '',
    to: str(d.to) ?? '',
    recipeId: str(d.recipeId) ?? '',
    threadId: str(d.threadId) ?? '',
    title: str(d.title) ?? 'A recipe',
    recipe: (d.recipe ?? { title: str(d.title) ?? 'A recipe', servings: 4, ingredients: [], steps: [], tags: [] }) as SharedRecipe,
    image: str(d.image),
    imageColor: str(d.imageColor),
    thumb: str(d.thumb),
    hasPhoto: d.hasPhoto === true,
    note: str(d.note),
    createdAt: ms(d.createdAt),
    savedAt: ms(d.savedAt),
    cookbook: str(d.cookbook),
    pos: int(d.pos),
  }
}

export function toCookbookShare(id: string, d: DocumentData): CookbookShare {
  return {
    id,
    from: str(d.from) ?? '',
    to: str(d.to) ?? '',
    ...cookbookMeta({ name: str(d.name) ?? 'A cookbook', color: str(d.color), icon: str(d.icon) }),
    count: Math.max(0, int(d.count) ?? 0),
    note: str(d.note),
    createdAt: ms(d.createdAt),
    savedAt: ms(d.savedAt),
  }
}

function toThread(id: string, d: DocumentData): Thread {
  return {
    id,
    owner: str(d.owner) ?? '',
    recipeId: str(d.recipeId) ?? '',
    title: str(d.title) ?? '',
    members: Array.isArray(d.members) ? (d.members as string[]) : [],
    updatedAt: ms(d.updatedAt),
  }
}

function toComment(s: QueryDocumentSnapshot): Comment {
  const d = s.data(ESTIMATE)
  return { id: s.id, from: str(d.from) ?? '', text: str(d.text) ?? '', at: ms(d.at) ?? Date.now(), pending: s.metadata.hasPendingWrites }
}

// ---------------------------------------------------------------------------
// Live lists
// ---------------------------------------------------------------------------

/** My chats (sorted by the caller: ordering by another field would need a composite index). */
export function watchChats(db: Firestore, me: string, next: (chats: Chat[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'chats'), where('members', 'array-contains', me)),
    (snap) => next(snap.docs.map((d) => toChat(d.id, d.data(ESTIMATE), me)).filter((c): c is Chat => !!c)),
    error,
  )
}

/** Recipes people sent me. */
export function watchShares(db: Firestore, me: string, next: (shares: Share[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'shares'), where('to', '==', me)),
    (snap) => next(snap.docs.map((d) => toShare(d.id, d.data(ESTIMATE)))),
    error,
  )
}

/** Cookbooks people sent me. */
export function watchCookbookShares(db: Firestore, me: string, next: (list: CookbookShare[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'cookbookShares'), where('to', '==', me)),
    (snap) => next(snap.docs.map((d) => toCookbookShare(d.id, d.data(ESTIMATE)))),
    error,
  )
}

/** Comment threads I'm in (as the recipe's owner or a recipient). */
export function watchThreads(db: Firestore, me: string, next: (threads: Thread[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'threads'), where('members', 'array-contains', me)),
    (snap) => next(snap.docs.map((d) => toThread(d.id, d.data(ESTIMATE)))),
    error,
  )
}

/** The people I've blocked. */
export function watchBlocks(db: Firestore, me: string, next: (uids: string[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(collection(db, 'blocks', me, 'users'), (snap) => next(snap.docs.map((d) => d.id)), error)
}

/** My friends list. */
export function watchFriends(db: Firestore, me: string, next: (friends: Friend[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    collection(db, 'users', me, 'friends'),
    (snap) =>
      next(
        snap.docs.map((d) => {
          const v = d.data(ESTIMATE)
          return { uid: d.id, handle: str(v.handle), displayName: str(v.displayName), addedAt: ms(v.addedAt) }
        }),
      ),
    error,
  )
}

/** The latest `count` messages of a chat, oldest first. */
export function watchMessages(db: Firestore, chatId: string, count: number, next: (messages: Message[], more: boolean) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'chats', chatId, 'messages'), orderBy('at', 'desc'), limit(count)),
    { includeMetadataChanges: true },
    (snap) => next(snap.docs.map(toMessage).reverse(), snap.size >= count),
    error,
  )
}

/** A thread's comments, oldest first (the latest 200). */
export function watchComments(db: Firestore, threadId: string, next: (comments: Comment[]) => void, error: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'threads', threadId, 'comments'), orderBy('at'), limitToLast(200)),
    { includeMetadataChanges: true },
    (snap) => next(snap.docs.map(toComment)),
    error,
  )
}

/** How many messages arrived after `since` (my read mark). An aggregation: one read per 1000 messages counted. */
export async function unreadCount(db: Firestore, chatId: string, since: number | null): Promise<number> {
  const col = collection(db, 'chats', chatId, 'messages')
  const q = since ? query(col, where('at', '>', Timestamp.fromMillis(since))) : col
  return (await getCountFromServer(q)).data().count
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/** The chat's "last message" fields, written with every message (rules check blocks there). */
function chatStamp(me: string, other: string, kind: MessageKind, preview: string) {
  return {
    members: chatMembers(me, other),
    lastAt: serverTimestamp(),
    lastFrom: me,
    lastText: preview,
    lastKind: kind,
    // my own message: everything before it is read
    lastRead: { [me]: serverTimestamp() },
  }
}

/**
 * Sends a text message. It shows in the chat at once (pending) and the promise settles when the server has it;
 * offline it waits until the connection is back (while the app stays open).
 */
export function sendText(db: Firestore, me: string, other: string, text: string): { id: string; done: Promise<void> } {
  const body = text.slice(0, LIMITS.message)
  const chat = doc(db, 'chats', chatIdFor(me, other))
  const msg = doc(collection(chat, 'messages'))
  const b = writeBatch(db)
  b.set(chat, chatStamp(me, other, 'text', previewOf('text', body)), { merge: true })
  b.set(msg, { from: me, kind: 'text', text: body, at: serverTimestamp() })
  return { id: msg.id, done: b.commit() }
}

/** Marks a chat read up to now. Call only when something is unread. */
export async function markRead(db: Firestore, me: string, chatId: string): Promise<void> {
  await updateDoc(doc(db, 'chats', chatId), new FieldPath('lastRead', me), serverTimestamp())
}

// ---------------------------------------------------------------------------
// Sharing recipes
// ---------------------------------------------------------------------------

export interface Outgoing {
  recipe: Recipe
  note: string | null
  /** the recipe's photo, encoded once for every recipient (see photoFor) */
  photo: CloudPhoto | null
  thumb: string | null
}

/**
 * Sends a recipe to one person, in one batch: they join the recipe's comment thread, get the share (a snapshot,
 * with its photo as a separate document) and a recipe card in our chat.
 */
export async function sendRecipeTo(db: Firestore, me: string, to: string, out: Outgoing): Promise<{ shareId: string }> {
  const r = out.recipe
  const snapshot = recipeSnapshot(r)
  const title = snapshot.title
  const note = clip(out.note, LIMITS.note)
  const threadId = threadIdFor(me, r.id)
  const b = writeBatch(db)
  // Merge + arrayUnion: creates the thread the first time, adds this person after that, no read needed.
  b.set(doc(db, 'threads', threadId), { owner: me, recipeId: r.id, title, members: arrayUnion(me, to), updatedAt: serverTimestamp() }, { merge: true })
  const share = doc(collection(db, 'shares'))
  const image = portableImage(r.image)
  const thumb = out.thumb && out.thumb.length <= LIMITS.thumb ? out.thumb : null
  b.set(share, {
    from: me,
    to,
    recipeId: r.id,
    threadId,
    title,
    recipe: snapshot,
    image,
    imageColor: r.imageColor ?? null,
    thumb,
    hasPhoto: !!out.photo,
    note,
    createdAt: serverTimestamp(),
    savedAt: null,
  })
  if (out.photo) b.set(doc(share, 'photo', 'main'), { data: out.photo.data, type: out.photo.type, w: out.photo.w, h: out.photo.h })
  const chat = doc(db, 'chats', chatIdFor(me, to))
  b.set(chat, chatStamp(me, to, 'recipe', previewOf('recipe', note ?? '', title)), { merge: true })
  b.set(doc(collection(chat, 'messages')), {
    from: me,
    kind: 'recipe',
    text: note ?? '',
    at: serverTimestamp(),
    share: { id: share.id, title, image, thumb },
  })
  await b.commit()
  return { shareId: share.id }
}

/** The recipe's photo as it travels (and a small thumbnail for cards), when it is a photo on this device. */
export async function photoFor(image: string | null | undefined): Promise<{ photo: CloudPhoto | null; thumb: string | null }> {
  const src = devicePhotoOf(image)
  if (!src) return { photo: null, thumb: null }
  let stored: Blob | string | undefined
  try {
    stored = src.kind === 'stored' ? await load<Blob | string>('image:' + src.id) : src.url
  } catch {
    stored = undefined
  }
  if (!stored) return { photo: null, thumb: null }
  let photo: CloudPhoto | null = null
  try {
    photo = await encodePhoto(stored)
  } catch {
    photo = null // too big or unreadable: it goes without its photo
  }
  const thumb = photo ? await makeThumb(photo).catch(() => null) : null
  return { photo, thumb }
}

/**
 * A small JPEG data URL of a photo: ~300px for recipe cards, smaller for a cookbook card's covers (`side`, at most
 * `max` characters). Null where there is no canvas (tests).
 */
export async function makeThumb(photo: CloudPhoto, side = 300, max: number = LIMITS.thumb): Promise<string | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
  const bmp = await createImageBitmap(base64ToBlob(photo.data, photo.type))
  try {
    const scale = Math.min(1, side / Math.min(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * scale))
    const h = Math.max(1, Math.round(bmp.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0, w, h)
    for (const q of [0.7, 0.55, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', q)
      if (url.length <= max) return url
    }
    return null
  } finally {
    bmp.close?.()
  }
}

/** A share I sent or received; null when it's gone (the rules refuse reads of a missing share: same answer). */
export async function getShare(db: Firestore, id: string): Promise<Share | null> {
  try {
    const s = await getDoc(doc(db, 'shares', id))
    return s.exists() ? toShare(s.id, s.data(ESTIMATE)) : null
  } catch (err) {
    if ((err as { code?: string }).code === 'permission-denied') return null
    throw err
  }
}

export async function getSharePhoto(db: Firestore, id: string): Promise<CloudPhoto | null> {
  const s = await getDoc(doc(db, 'shares', id, 'photo', 'main'))
  if (!s.exists()) return null
  const d = s.data()
  return typeof d.data === 'string' ? { data: d.data, type: str(d.type) ?? 'image/jpeg', w: Number(d.w) || 0, h: Number(d.h) || 0 } : null
}

/** Puts a received photo on this device, as a recipe photo ("img:<id>"); sync takes it to the account from there. */
export async function storePhoto(photo: CloudPhoto): Promise<string> {
  const id = uid()
  await devicePhotos.write(id, photo)
  return 'img:' + id
}

/** The recipient saved it (the sender sees "Saved"). */
export async function markSaved(db: Firestore, id: string): Promise<void> {
  await updateDoc(doc(db, 'shares', id), { savedAt: serverTimestamp() })
}

/** Removes a share (and its photo) for both sides. */
export async function removeShare(db: Firestore, share: Pick<Share, 'id' | 'hasPhoto'>): Promise<void> {
  const b = writeBatch(db)
  if (share.hasPhoto) b.delete(doc(db, 'shares', share.id, 'photo', 'main'))
  b.delete(doc(db, 'shares', share.id))
  await b.commit()
}

// ---------------------------------------------------------------------------
// Sharing cookbooks
//
// A cookbook sent to one person is cookbookShares/{id} plus one share per recipe tagged `cookbook: id` and `pos`.
// The recipes go first, a few per batch (COOKBOOK_BATCH in ./model), in the cookbook's order; the last batch writes
// the cookbook document, the chat's last-message fields and one cookbook card. So the recipient sees the cookbook
// appear whole (the Shared list hides tagged shares until their cookbook is there), and it is that card alone that
// notifies them: the recipes write no messages.
// ---------------------------------------------------------------------------

/** A new cookbook share's id (made on the device, so its recipes can carry it before it exists). */
export function newCookbookShareId(db: Firestore): string {
  return doc(collection(db, 'cookbookShares')).id
}

export interface CookbookRecipeOut {
  recipe: Recipe
  /** its place in the cookbook, from 0 */
  pos: number
  photo: CloudPhoto | null
  thumb: string | null
}

/**
 * One batch of a cookbook's recipes for one person: thread membership, share (tagged) and photo for each. The share
 * ids are known at once (to take them back if the rest fails); `done` settles when the server has them.
 */
export function sendCookbookPart(db: Firestore, me: string, to: string, cookbookId: string, items: CookbookRecipeOut[]): { shareIds: string[]; done: Promise<void> } {
  const b = writeBatch(db)
  const shareIds: string[] = []
  for (const it of items) {
    const r = it.recipe
    const snapshot = recipeSnapshot(r)
    const threadId = threadIdFor(me, r.id)
    b.set(doc(db, 'threads', threadId), { owner: me, recipeId: r.id, title: snapshot.title, members: arrayUnion(me, to), updatedAt: serverTimestamp() }, { merge: true })
    const share = doc(collection(db, 'shares'))
    shareIds.push(share.id)
    b.set(share, {
      from: me,
      to,
      recipeId: r.id,
      threadId,
      title: snapshot.title,
      recipe: snapshot,
      image: portableImage(r.image),
      imageColor: r.imageColor ?? null,
      thumb: it.thumb && it.thumb.length <= LIMITS.thumb ? it.thumb : null,
      hasPhoto: !!it.photo,
      note: null,
      createdAt: serverTimestamp(),
      savedAt: null,
      cookbook: cookbookId,
      pos: it.pos,
    })
    if (it.photo) b.set(doc(share, 'photo', 'main'), { data: it.photo.data, type: it.photo.type, w: it.photo.w, h: it.photo.h })
  }
  return { shareIds, done: b.commit() }
}

export interface CookbookOut {
  name: string
  color: string | null
  icon: string | null
  /** how many recipes went */
  count: number
  note: string | null
  /** pictures for the chat card (see safeCover) */
  covers: string[]
}

/** The last batch: the cookbook document, the chat's last-message fields and the cookbook card (which notifies them). */
export async function finishCookbook(db: Firestore, me: string, to: string, cookbookId: string, out: CookbookOut): Promise<void> {
  const meta = cookbookMeta(out)
  const note = clip(out.note, LIMITS.note)
  const covers = out.covers.map(safeCover).filter((c): c is string => !!c).slice(0, LIMITS.covers)
  const b = writeBatch(db)
  b.set(doc(db, 'cookbookShares', cookbookId), { from: me, to, ...meta, count: out.count, note, createdAt: serverTimestamp(), savedAt: null })
  const chat = doc(db, 'chats', chatIdFor(me, to))
  b.set(chat, chatStamp(me, to, 'cookbook', previewOf('cookbook', note ?? '', meta.name, out.count)), { merge: true })
  b.set(doc(collection(chat, 'messages')), {
    from: me,
    kind: 'cookbook',
    text: note ?? '',
    at: serverTimestamp(),
    cookbook: { id: cookbookId, ...meta, count: out.count, covers },
  })
  await b.commit()
}

/** A cookbook share I sent or received; null when it's gone (or not mine to read: the same answer). */
export async function getCookbookShare(db: Firestore, id: string): Promise<CookbookShare | null> {
  try {
    const s = await getDoc(doc(db, 'cookbookShares', id))
    return s.exists() ? toCookbookShare(s.id, s.data(ESTIMATE)) : null
  } catch (err) {
    if ((err as { code?: string }).code === 'permission-denied') return null
    throw err
  }
}

/** The recipes of a cookbook share (two equality filters: single-field indexes merge, nothing to deploy). */
export async function cookbookShareRecipes(db: Firestore, me: string, cb: Pick<CookbookShare, 'id' | 'from' | 'to'>): Promise<Share[]> {
  const side = cb.from === me ? 'from' : 'to'
  const snap = await getDocs(query(collection(db, 'shares'), where(side, '==', me), where('cookbook', '==', cb.id)))
  return snap.docs.map((d) => toShare(d.id, d.data(ESTIMATE)))
}

/** Cookbooks I sent this person. */
export async function cookbooksSentTo(db: Firestore, me: string, to: string): Promise<CookbookShare[]> {
  const snap = await getDocs(query(collection(db, 'cookbookShares'), where('from', '==', me), where('to', '==', to)))
  return snap.docs.map((d) => toCookbookShare(d.id, d.data(ESTIMATE)))
}

/** I saved these recipes (and the cookbook they came in, when its id is given): the sender sees "Saved". */
export async function markCookbookSaved(db: Firestore, cookbookId: string | null, shareIds: string[]): Promise<void> {
  const ids = [...new Set(shareIds)]
  for (let i = 0; i < Math.max(ids.length, 1); i += 400) {
    const b = writeBatch(db)
    for (const id of ids.slice(i, i + 400)) b.update(doc(db, 'shares', id), { savedAt: serverTimestamp() })
    if (cookbookId && i === 0) b.update(doc(db, 'cookbookShares', cookbookId), { savedAt: serverTimestamp() })
    await b.commit()
  }
}

/**
 * Takes shares back (the sender): each share and its photo, and the cookbook document when given (last, so the
 * cookbook never shows empty). In batches of up to 400 writes.
 */
export async function removeShares(db: Firestore, shares: Pick<Share, 'id' | 'hasPhoto'>[], cookbookId?: string): Promise<void> {
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = []
  for (const s of shares) {
    if (s.hasPhoto) ops.push((b) => b.delete(doc(db, 'shares', s.id, 'photo', 'main')))
    ops.push((b) => b.delete(doc(db, 'shares', s.id)))
  }
  if (cookbookId) ops.push((b) => b.delete(doc(db, 'cookbookShares', cookbookId)))
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db)
    for (const op of ops.slice(i, i + 400)) op(b)
    await b.commit()
  }
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export function addComment(db: Firestore, me: string, threadId: string, text: string): { id: string; done: Promise<void> } {
  const ref = doc(collection(db, 'threads', threadId, 'comments'))
  return { id: ref.id, done: setDoc(ref, { from: me, text: text.slice(0, LIMITS.comment), at: serverTimestamp() }) }
}

export async function deleteComment(db: Firestore, threadId: string, id: string): Promise<void> {
  await deleteDoc(doc(db, 'threads', threadId, 'comments', id))
}

// ---------------------------------------------------------------------------
// Friends (one way: adding someone tells them nothing)
// ---------------------------------------------------------------------------

export async function addFriend(db: Firestore, me: string, p: { uid: string; handle: string | null; displayName: string | null }): Promise<void> {
  await setDoc(doc(db, 'users', me, 'friends', p.uid), {
    handle: p.handle,
    displayName: clip(p.displayName, 80),
    addedAt: serverTimestamp(),
  })
}

export async function removeFriend(db: Firestore, me: string, uid: string): Promise<void> {
  await deleteDoc(doc(db, 'users', me, 'friends', uid))
}

// ---------------------------------------------------------------------------
// Blocking
// ---------------------------------------------------------------------------

export async function block(db: Firestore, me: string, other: string): Promise<void> {
  await setDoc(doc(db, 'blocks', me, 'users', other), { at: serverTimestamp() })
}

export async function unblock(db: Firestore, me: string, other: string): Promise<void> {
  await deleteDoc(doc(db, 'blocks', me, 'users', other))
}
