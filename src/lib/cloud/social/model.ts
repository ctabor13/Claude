// Sharing, comments and messages: the data model and its pure rules. No Firebase here, so the UI (main bundle) and
// the Firestore code (./api, lazy) share it, and plain unit tests cover it.
//
//   threads/{ownerUid_recipeId}          { owner, recipeId, title, members[], updatedAt }      one comment thread per shared recipe
//   threads/{id}/comments/{id}           { from, text, at }
//   shares/{id}                          { from, to, recipeId, threadId, title, recipe, image, imageColor, thumb, hasPhoto,
//                                          note, createdAt, savedAt }                          one per recipient
//   shares/{id}/photo/main               { data, type, w, h }                                    the recipe's photo (base64 JPEG)
//   chats/{uidA_uidB}                    { members[2], lastAt, lastFrom, lastText, lastKind, lastRead{uid: time} }
//   chats/{id}/messages/{id}             { from, kind: 'text'|'recipe', text, at, share? }
//   blocks/{uid}/users/{otherUid}        { at }                                                  who uid has blocked (owner only)
//   users/{uid}/friends/{friendUid}      { handle, displayName, addedAt }                        uid's friends (owner only, one way)
//   profiles/{uid}/showcase/{recipeId}   { title, image, imageColor, thumb, favorite, rating, updatedAt, recipe }
//                                        uid's favourites and rated recipes: read by uid and the friends uid added
//
// Security rules: firestore.rules, "Shared features".
import type { ID, Recipe } from '../../../types'
import type { RecipeDraft } from '../../../store/data'

/** Mirrored by firestore.rules: change both together. */
export const LIMITS = {
  /** characters in a chat message */
  message: 2000,
  /** characters in a comment */
  comment: 1000,
  /** characters in the note sent with a recipe */
  note: 500,
  title: 200,
  /** the last message as shown in the inbox */
  preview: 140,
  /** a share's thumbnail (data URL) */
  thumb: 60_000,
  /** people in one comment thread */
  members: 50,
} as const

export type MessageKind = 'text' | 'recipe'

/** What a chat message says about a recipe card. */
export interface ShareRef {
  id: ID
  title: string
  /** "cover:<key>" or an https URL; null when the recipe has a photo (see thumb) or no picture */
  image: string | null
  /** small JPEG data URL of the recipe's photo */
  thumb: string | null
}

export interface Chat {
  id: string
  members: [string, string]
  /** the other person */
  other: string
  /** epoch ms of the last message (server time); null while it is being sent */
  lastAt: number | null
  lastFrom: string | null
  lastText: string
  lastKind: MessageKind
  /** epoch ms each member last read up to */
  lastRead: Record<string, number>
}

export interface Message {
  id: string
  from: string
  kind: MessageKind
  text: string
  /** epoch ms (server time; estimated while sending) */
  at: number
  share: ShareRef | null
  /** not yet confirmed by the server */
  pending: boolean
}

/** A recipe as it travels: what makes it a recipe, none of what makes it the sender's (notes, rating, cookbooks...). */
export type SharedRecipe = Omit<
  Recipe,
  'id' | 'notes' | 'favorite' | 'rating' | 'collectionIds' | 'timesCooked' | 'lastCookedAt' | 'origin' | 'createdAt' | 'updatedAt'
>

export interface Share {
  id: string
  from: string
  to: string
  /** the recipe's id in the sender's box */
  recipeId: ID
  threadId: string
  title: string
  recipe: SharedRecipe
  /** "cover:<key>" or https URL (photos travel separately: hasPhoto) */
  image: string | null
  imageColor: string | null
  thumb: string | null
  hasPhoto: boolean
  note: string | null
  createdAt: number | null
  savedAt: number | null
}

export interface Thread {
  id: string
  owner: string
  recipeId: ID
  title: string
  members: string[]
  updatedAt: number | null
}

/** Someone in my friends list (one way, like a saved contact). Name and handle as they were when added. */
export interface Friend {
  uid: string
  handle: string | null
  displayName: string | null
  addedAt: number | null
}

export interface Comment {
  id: string
  from: string
  text: string
  at: number
  pending: boolean
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/** One chat per pair of people: the two uids, sorted, joined by "_" (Firebase uids never contain "_"). */
export function chatIdFor(a: string, b: string): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`
}

export function chatMembers(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a]
}

/** One comment thread per shared recipe, owned by the person whose recipe it is. */
export function threadIdFor(ownerUid: string, recipeId: ID): string {
  return `${ownerUid}_${recipeId}`
}

/**
 * The comment threads a recipe in my box belongs to: the one it was shared into me from (a saved copy), and my own
 * (if I have shared it). Usually one; both when I passed on a recipe someone shared with me.
 */
export function threadIdsOf(r: Pick<Recipe, 'id' | 'origin'>, me: string): string[] {
  const out: string[] = []
  if (r.origin?.uid && r.origin.recipeId && r.origin.uid !== me) out.push(threadIdFor(r.origin.uid, r.origin.recipeId))
  out.push(threadIdFor(me, r.id))
  return out
}

// ---------------------------------------------------------------------------
// Recipes in transit
// ---------------------------------------------------------------------------

/** Pictures every phone can show as they are: bundled covers and web URLs. Device photos ("img:", data URLs) can't. */
export function portableImage(image: string | null | undefined): string | null {
  if (!image) return null
  if (image.startsWith('cover:') || /^https:\/\//i.test(image)) return image.length <= 2048 ? image : null
  return null
}

/** The device photo behind a recipe's picture, if it has one: "img:<id>" or an inline data URL. */
export function devicePhotoOf(image: string | null | undefined): { kind: 'stored'; id: string } | { kind: 'inline'; url: string } | null {
  if (!image) return null
  if (image.startsWith('img:')) return { kind: 'stored', id: image.slice(4) }
  if (image.startsWith('data:image/')) return { kind: 'inline', url: image }
  return null
}

/**
 * The recipe as sent: no private notes, rating, cookbooks, cooking log or link to where I got it. Plain JSON (no
 * undefined), ready for Firestore.
 */
export function recipeSnapshot(r: Recipe): SharedRecipe {
  const {
    id: _id, notes: _n, favorite: _f, rating: _r, collectionIds: _c, timesCooked: _t, lastCookedAt: _l, origin: _o,
    createdAt: _ca, updatedAt: _ua, image, ...rest
  } = r
  const out: SharedRecipe = {
    ...rest,
    title: clip(r.title, LIMITS.title) || 'Untitled recipe',
    image: portableImage(image),
    ingredients: r.ingredients.slice(0, 400),
    steps: r.steps.slice(0, 300),
    tags: r.tags.slice(0, 40),
  }
  return JSON.parse(JSON.stringify(out)) as SharedRecipe
}

/**
 * A received recipe, ready for `addRecipe`: the sender's recipe with a link back to its comment thread. `photo` is
 * the "img:<id>" of its photo once stored on this device.
 */
export function draftFromShare(share: Share, photo: string | null, sender: { name: string | null; handle: string | null }): RecipeDraft {
  const r = share.recipe
  return {
    ...r,
    title: r.title || share.title,
    image: photo ?? r.image ?? share.image ?? null,
    imageColor: r.imageColor ?? share.imageColor ?? undefined,
    // Where it came from, when the recipe doesn't already say: the person who sent it.
    sourceName: r.sourceName || sender.name || (sender.handle ? '@' + sender.handle : null),
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
    origin: {
      uid: share.from,
      recipeId: share.recipeId,
      shareId: share.id,
      name: sender.name,
      handle: sender.handle,
      savedAt: Date.now(),
    },
  }
}

// ---------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------

/** Has the other person written since I last read this chat? */
export function isUnread(chat: Chat, me: string): boolean {
  if (!chat.lastAt || !chat.lastFrom || chat.lastFrom === me) return false
  return chat.lastAt > (chat.lastRead[me] ?? 0)
}

/** The inbox line for a message. */
export function previewOf(kind: MessageKind, text: string, title?: string | null): string {
  const t = text.trim().replace(/\s+/g, ' ')
  const line = kind === 'recipe' ? `Shared a recipe: ${title || 'a recipe'}` + (t ? ` · ${t}` : '') : t
  return clip(line, LIMITS.preview) ?? ''
}

/** A message ready to send, or why it can't be. */
export function cleanMessage(text: string): { ok: true; text: string } | { ok: false; reason: 'empty' | 'long' } {
  const t = text.replace(/\s+$/g, '').replace(/^\s*\n/g, '')
  if (!t.trim()) return { ok: false, reason: 'empty' }
  if (t.length > LIMITS.message) return { ok: false, reason: 'long' }
  return { ok: true, text: t }
}

/** Comments: trimmed, 1 to LIMITS.comment characters. */
export function cleanComment(text: string): string | null {
  const t = text.trim()
  return t && t.length <= LIMITS.comment ? t : null
}

export function clip(s: string | null | undefined, max: number): string | null {
  const t = s?.trim()
  if (!t) return null
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/** Name to show for someone: their name, else their @handle, else a neutral word. */
export function displayName(p: { displayName?: string | null; handle?: string | null } | null | undefined, fallback = 'Someone'): string {
  return p?.displayName?.trim() || (p?.handle ? '@' + p.handle : fallback)
}

/** First name for compact places ("Ana" from "Ana María López"); falls back like displayName. */
export function shortName(p: { displayName?: string | null; handle?: string | null } | null | undefined, fallback = 'Someone'): string {
  const n = p?.displayName?.trim()
  if (n) return n.split(/\s+/)[0]
  return p?.handle ? '@' + p.handle : fallback
}

/** "Ana", "Ana and Ben", "Ana, Ben and 2 others". */
export function listNames(names: string[], max = 2): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= max) return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]
  const rest = names.length - max
  return names.slice(0, max).join(', ') + ` and ${rest} other${rest === 1 ? '' : 's'}`
}

// ---------------------------------------------------------------------------
// Showcase: what friends see of my box (profiles/{uid}/showcase/{recipeId})
// ---------------------------------------------------------------------------

/**
 * How many recipes of each kind are on show (the most recent ones). The rules can't count documents, so the
 * publisher (./showcase) keeps to it; a friend's profile reads at most SHOWCASE.favorites + SHOWCASE.rated documents.
 */
export const SHOWCASE = {
  favorites: 60,
  rated: 60,
} as const

/** What the owner chose to show (Settings > Your profile). Both on unless turned off. */
export interface ShowcasePrefs {
  favorites: boolean
  ratings: boolean
}

export function showcasePrefs(s: { showFavorites?: boolean; showRatings?: boolean }): ShowcasePrefs {
  return { favorites: s.showFavorites !== false, ratings: s.showRatings !== false }
}

/** One recipe on someone's profile: the card, and the recipe itself so a friend can save a copy. */
export interface ShowcaseEntry {
  /** the recipe's id in the owner's box */
  id: ID
  title: string
  /** "cover:<key>" or an https URL; a device photo travels as `thumb` only */
  image: string | null
  imageColor: string | null
  /** small JPEG data URL of the recipe's photo (at most LIMITS.thumb characters) */
  thumb: string | null
  favorite: boolean
  /** 1 to 5 stars; null when unrated (or ratings aren't shown) */
  rating: number | null
  /** the recipe's own updatedAt (client ms): newest first */
  updatedAt: number
  recipe: SharedRecipe
}

/** A recipe of mine chosen for the showcase, what it shows, and the key that says whether it changed. */
export interface ShowcasePick {
  recipe: Recipe
  favorite: boolean
  rating: number | null
  key: string
}

/** The bundled sample recipes as they came: their hearts and stars aren't the person's own choice. */
export function isUntouchedSample(r: Pick<Recipe, 'id' | 'createdAt' | 'updatedAt'>): boolean {
  return r.id.startsWith('r_') && r.updatedAt === r.createdAt
}

const starsOf = (r: Pick<Recipe, 'rating'>): number | null =>
  typeof r.rating === 'number' && r.rating > 0 ? Math.min(5, r.rating) : null

/** Says whether a published entry still matches the recipe: its date, and what it shows. */
export function showcaseKey(e: { updatedAt: number; favorite: boolean; rating: number | null }): string {
  return `${e.updatedAt}|${e.favorite ? 1 : 0}|${e.rating ?? 0}`
}

/**
 * The recipes to show: the most recent favourites and the most recent rated recipes (SHOWCASE caps each), as the
 * owner allows. A recipe in either list shows its heart and its stars (when allowed). Untouched samples stay out.
 */
export function pickShowcase(
  recipes: Iterable<Recipe>,
  prefs: ShowcasePrefs,
  caps: { favorites: number; rated: number } = SHOWCASE,
): Map<ID, ShowcasePick> {
  const mine = [...recipes].filter((r) => !isUntouchedSample(r)).sort((a, b) => b.updatedAt - a.updatedAt)
  const chosen = new Set<ID>()
  if (prefs.favorites) for (const r of mine.filter((r) => r.favorite).slice(0, caps.favorites)) chosen.add(r.id)
  if (prefs.ratings) for (const r of mine.filter((r) => starsOf(r) != null).slice(0, caps.rated)) chosen.add(r.id)
  const out = new Map<ID, ShowcasePick>()
  for (const r of mine) {
    if (!chosen.has(r.id)) continue
    const favorite = prefs.favorites && r.favorite
    const rating = prefs.ratings ? starsOf(r) : null
    out.set(r.id, { recipe: r, favorite, rating, key: showcaseKey({ updatedAt: r.updatedAt, favorite, rating }) })
  }
  return out
}

/** The document for a picked recipe (thumb: its photo's thumbnail, when it has a device photo). */
export function showcaseDoc(p: ShowcasePick, thumb: string | null): Omit<ShowcaseEntry, 'id'> {
  const r = p.recipe
  return {
    title: clip(r.title, LIMITS.title) || 'Untitled recipe',
    image: portableImage(r.image),
    imageColor: r.imageColor ?? null,
    thumb: thumb && thumb.length <= LIMITS.thumb ? thumb : null,
    favorite: p.favorite,
    rating: p.rating,
    updatedAt: r.updatedAt,
    recipe: recipeSnapshot(r),
  }
}

/**
 * What to write and remove so the published showcase (the key each recipe was last written with) matches the picks.
 * A key ending in "~" went out without the photo it should have had: `retryThumbs` lists the ids worth another try.
 */
export function planShowcase(
  picks: Map<ID, Pick<ShowcasePick, 'key'>>,
  published: Record<ID, string>,
  retryThumbs: ReadonlySet<ID> = new Set(),
): { put: ID[]; remove: ID[] } {
  const put: ID[] = []
  const remove: ID[] = []
  for (const [id, p] of picks) {
    const had = published[id]
    if (had === p.key) continue
    if (had === p.key + '~' && !retryThumbs.has(id)) continue
    put.push(id)
  }
  for (const id of Object.keys(published)) if (!picks.has(id)) remove.push(id)
  return { put, remove }
}

/** A recipe from someone's profile, ready for `addRecipe` (photo: "img:<id>" once stored on this device). */
export function draftFromShowcase(owner: string, e: ShowcaseEntry, photo: string | null, who: { name: string | null; handle: string | null }): RecipeDraft {
  const r = e.recipe
  return {
    ...r,
    title: r.title || e.title,
    image: photo ?? r.image ?? e.image ?? null,
    imageColor: r.imageColor ?? e.imageColor ?? undefined,
    sourceName: r.sourceName || who.name || (who.handle ? '@' + who.handle : null),
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
    origin: { uid: owner, recipeId: e.id, name: who.name, handle: who.handle, savedAt: Date.now() },
  }
}

/** My copy of someone's recipe, if I have one (saved from their profile, or from a share of the same recipe). */
export function copyOf(recipes: Record<ID, Pick<Recipe, 'id' | 'origin'>>, owner: string, recipeId: ID): ID | null {
  for (const r of Object.values(recipes)) if (r.origin?.uid === owner && r.origin.recipeId === recipeId) return r.id
  return null
}
