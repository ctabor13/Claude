// Sharing, comments and messages: the data model and its pure rules. No Firebase here, so the UI (main bundle) and
// the Firestore code (./api, lazy) share it, and plain unit tests cover it.
//
//   threads/{ownerUid_recipeId}          { owner, recipeId, title, members[], updatedAt }      one comment thread per shared recipe
//   threads/{id}/comments/{id}           { from, text, at }
//   shares/{id}                          { from, to, recipeId, threadId, title, recipe, image, imageColor, thumb, hasPhoto,
//                                          note, createdAt, savedAt, cookbook?, pos? }          one per recipient
//   shares/{id}/photo/main               { data, type, w, h }                                    the recipe's photo (base64 JPEG)
//   cookbookShares/{id}                  { from, to, name, color, icon, count, note, createdAt, savedAt }
//                                        a cookbook sent to one person: its recipes are the shares tagged cookbook = id
//   chats/{uidA_uidB}                    { members[2], lastAt, lastFrom, lastText, lastKind, lastRead{uid: time} }
//   chats/{id}/messages/{id}             { from, kind: 'text'|'recipe'|'cookbook', text, at, share?, cookbook? }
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
  /** characters in a shared cookbook's name */
  cookbookName: 80,
  /** recipes in one shared cookbook (a bigger one goes as its first ones) */
  cookbookRecipes: 200,
  /** little pictures on a cookbook card in the chat */
  covers: 3,
  /** characters in each of them (a small JPEG data URL, a cover or a web address) */
  cover: 16_000,
} as const

export type MessageKind = 'text' | 'recipe' | 'cookbook'

/** What a chat message says about a recipe card. */
export interface ShareRef {
  id: ID
  title: string
  /** "cover:<key>" or an https URL; null when the recipe has a photo (see thumb) or no picture */
  image: string | null
  /** small JPEG data URL of the recipe's photo */
  thumb: string | null
}

/** What a chat message says about a cookbook card. */
export interface CookbookRef {
  /** the cookbookShares document */
  id: string
  name: string
  color: string | null
  icon: string | null
  count: number
  /** up to LIMITS.covers pictures for the card: "cover:<key>", an https address or a small JPEG data URL */
  covers: string[]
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
  cookbook: CookbookRef | null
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
  /** the cookbook share it travelled in (cookbookShares/{id}), or null for a recipe sent on its own */
  cookbook: string | null
  /** its place in that cookbook, from 0 */
  pos: number | null
}

/**
 * A cookbook sent to one person: one document that groups the recipes, which travel as ordinary shares tagged with
 * its id (so photos, limits and comment threads work as they do for one recipe).
 */
export interface CookbookShare {
  id: string
  from: string
  to: string
  name: string
  /** the volume's colour (hex) and icon (a CollectionIcon name), as the sender has them */
  color: string | null
  icon: string | null
  /** how many recipes it holds */
  count: number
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
    createdAt: _ca, updatedAt: _ua, image, nutritionCalc, ...rest
  } = r
  const out: SharedRecipe = {
    ...rest,
    // Worked-out nutrition travels (a household's plan adds it up; a friend's copy keeps the fixes and works it out
    // again with their own prices), without the costs: those are the sender's own prices.
    nutritionCalc: nutritionCalc ? { ...nutritionCalc, cost: null, lines: nutritionCalc.lines.map(({ c: _cost, ...l }) => l) } : undefined,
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

/** The inbox line for a message. For a cookbook, `title` is its name and `count` how many recipes it holds. */
export function previewOf(kind: MessageKind, text: string, title?: string | null, count?: number): string {
  const t = text.trim().replace(/\s+/g, ' ')
  const line =
    kind === 'recipe'
      ? `Shared a recipe: ${title || 'a recipe'}` + (t ? ` · ${t}` : '')
      : kind === 'cookbook'
        ? `Shared a cookbook: ${title || 'a cookbook'}` + (count ? ` · ${recipeCount(count)}` : '') + (t ? ` · ${t}` : '')
        : t
  return clip(line, LIMITS.preview) ?? ''
}

/** "1 recipe", "12 recipes". */
export function recipeCount(n: number): string {
  return `${n} ${n === 1 ? 'recipe' : 'recipes'}`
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

// ---------------------------------------------------------------------------
// Cookbooks in transit (cookbookShares/{id}, its recipes as shares tagged cookbook = id)
// ---------------------------------------------------------------------------

/**
 * How a cookbook's recipes go out: a few per batch, so each batch stays inside what the security rules may look up
 * per request (a recipe's share checks its comment thread, its photo checks its share: about four look-ups each, and
 * a batch may make 20) and well inside the 10 MB a request may carry (a photo is up to ~1 MB).
 */
export const COOKBOOK_BATCH = { recipes: 4, bytes: 6_000_000 } as const

/**
 * Splits items (each with its size in bytes) into batches, in order: a batch ends at `max.recipes` items or when the
 * next item would take it past `max.bytes` (an item bigger than that goes alone). Returns the items' indexes.
 */
export function planBatches(sizes: number[], max: { recipes: number; bytes: number } = COOKBOOK_BATCH): number[][] {
  const out: number[][] = []
  let cur: number[] = []
  let bytes = 0
  sizes.forEach((size, i) => {
    if (cur.length && (cur.length >= max.recipes || bytes + size > max.bytes)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(i)
    bytes += size
  })
  if (cur.length) out.push(cur)
  return out
}

/** A cookbook's name, colour and icon as they travel (clipped; the name never empty). */
export function cookbookMeta(c: { name: string; color?: string | null; icon?: string | null }): { name: string; color: string | null; icon: string | null } {
  const color = c.color && /^#[0-9a-f]{3,8}$/i.test(c.color.trim()) ? c.color.trim() : null
  const icon = c.icon && /^[A-Za-z]{1,40}$/.test(c.icon) ? c.icon : null
  return { name: clip(c.name, LIMITS.cookbookName) || 'Cookbook', color, icon }
}

/** A picture a cookbook card may show: a bundled cover, a web address or a small JPEG. Anything else is dropped. */
export function safeCover(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > LIMITS.cover) return null
  if (v.startsWith('cover:') || /^https:\/\//i.test(v) || /^data:image\/(jpeg|png|webp);base64,/i.test(v)) return v
  return null
}

/** The picture of a share for cards: its thumbnail, else its cover or web picture. */
export function sharePicture(s: Pick<Share, 'thumb' | 'image' | 'recipe'>): string | null {
  return s.thumb ?? s.image ?? portableImage(s.recipe?.image) ?? null
}

/** The shares that travelled in this cookbook share, in the cookbook's order. */
export function sharesIn(cb: Pick<CookbookShare, 'id' | 'from' | 'to'>, shares: Iterable<Share>): Share[] {
  const out: Share[] = []
  for (const s of shares) if (s.cookbook === cb.id && s.from === cb.from && s.to === cb.to) out.push(s)
  return out.sort((a, b) => (a.pos ?? 1e9) - (b.pos ?? 1e9) || a.title.localeCompare(b.title))
}

/** A recipe sent on its own (not part of a cookbook): what the Shared list shows one by one. */
export const isLoose = (s: Pick<Share, 'cookbook'>) => !s.cookbook

/** Up to LIMITS.covers pictures for a cookbook card, from its shares. */
export function coversOf(shares: Share[]): string[] {
  const out: string[] = []
  for (const s of shares) {
    const p = safeCover(sharePicture(s))
    if (p) out.push(p)
    if (out.length >= LIMITS.covers) break
  }
  return out
}

/** Names compared the way people mean them: "  weeknight " is "Weeknight". */
export const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/** What saving a cookbook someone sent does (pure; social.saveCookbook carries it out). */
export interface CookbookSavePlan {
  /** my cookbook with the same name, or null: one is made with the sender's name, colour and icon */
  into: ID | null
  /** shares to save, in the cookbook's order */
  save: Share[]
  /** my copies saved from these very shares before that aren't in the cookbook yet: they go in */
  file: ID[]
  /** copies saved from these shares before that are in it already */
  have: number
}

export function planCookbookSave(
  cb: Pick<CookbookShare, 'name'>,
  shares: Share[],
  recipes: Record<ID, Pick<Recipe, 'id' | 'origin' | 'collectionIds'>>,
  collections: Record<ID, { id: ID; name: string; order?: number }>,
): CookbookSavePlan {
  const into = Object.values(collections)
    .filter((c) => sameName(c.name, cb.name))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0]?.id ?? null
  const byShare = new Map<string, Pick<Recipe, 'id' | 'collectionIds'>>()
  for (const r of Object.values(recipes)) if (r.origin?.shareId) byShare.set(r.origin.shareId, r)
  const plan: CookbookSavePlan = { into, save: [], file: [], have: 0 }
  for (const s of shares) {
    const mine = byShare.get(s.id)
    if (!mine) plan.save.push(s)
    else if (into && mine.collectionIds.includes(into)) plan.have++
    else plan.file.push(mine.id)
  }
  return plan
}

/** Has every recipe of this cookbook been saved on this phone (from these very shares)? */
export function cookbookSaved(shares: Pick<Share, 'id'>[], recipes: Record<ID, Pick<Recipe, 'origin'>>): boolean {
  if (!shares.length) return false
  const saved = new Set<string>()
  for (const r of Object.values(recipes)) if (r.origin?.shareId) saved.add(r.origin.shareId)
  return shares.every((s) => saved.has(s.id))
}
