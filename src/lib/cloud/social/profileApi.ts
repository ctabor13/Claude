// Profiles on Firestore: someone's showcase (their favourites and rated recipes, read by the friends they added),
// publishing my own, and the recipes I sent someone. Lazy, like ./api: reached only through import() from
// ./showcase, so the SDK stays out of the main bundle. Functions take the Firestore instance and uid(s), which is
// how the emulator tests drive several people at once.
//
//   profiles/{uid}/showcase/{recipeId}   { title, image, imageColor, thumb, favorite, rating, updatedAt, recipe }
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
} from 'firebase/firestore'
import { load } from '../../persist'
import type { CloudPhoto } from '../images'
import { toShare } from './api'
import { LIMITS, SHOWCASE, devicePhotoOf, showcaseKey, type Share, type SharedRecipe, type ShowcaseEntry } from './model'

export { cookbooksSentTo, storePhoto } from './api'

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

const showcaseCol = (db: Firestore, owner: string) => collection(db, 'profiles', owner, 'showcase')

export function toEntry(id: string, d: DocumentData): ShowcaseEntry {
  const rating = typeof d.rating === 'number' && d.rating > 0 ? Math.min(5, d.rating) : null
  return {
    id,
    title: str(d.title) ?? 'A recipe',
    image: str(d.image),
    imageColor: str(d.imageColor),
    thumb: str(d.thumb),
    favorite: d.favorite === true,
    rating,
    updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : 0,
    recipe: (d.recipe ?? { title: str(d.title) ?? 'A recipe', servings: 4, ingredients: [], steps: [], tags: [] }) as SharedRecipe,
  }
}

// ---------------------------------------------------------------------------
// Reading someone's profile
// ---------------------------------------------------------------------------

/**
 * Someone's showcase, newest first. Throws (permission-denied) unless they added me as a friend, or the rules
 * that allow it aren't published yet.
 */
export async function getShowcase(db: Firestore, owner: string): Promise<ShowcaseEntry[]> {
  const snap = await getDocs(query(showcaseCol(db, owner), orderBy('updatedAt', 'desc'), limit(SHOWCASE.favorites + SHOWCASE.rated)))
  return snap.docs.map((d) => toEntry(d.id, d.data()))
}

export async function getShowcaseEntry(db: Firestore, owner: string, id: string): Promise<ShowcaseEntry | null> {
  const s = await getDoc(doc(showcaseCol(db, owner), id))
  return s.exists() ? toEntry(s.id, s.data()) : null
}

/**
 * Whether the showcase rules are live: I can always read my own showcase under them (the rules before them deny
 * it). Tells "they haven't added you" apart from "not set up yet" when a friend's showcase is refused.
 */
export async function showcaseRulesLive(db: Firestore, me: string): Promise<boolean> {
  try {
    await getDocs(query(showcaseCol(db, me), limit(1)))
    return true
  } catch (err) {
    if ((err as { code?: string }).code === 'permission-denied') return false
    throw err
  }
}

/** The recipes I sent this person (two equality filters: Firestore merges single-field indexes, nothing to deploy). */
export async function sharesSentTo(db: Firestore, me: string, to: string): Promise<Share[]> {
  const snap = await getDocs(query(collection(db, 'shares'), where('from', '==', me), where('to', '==', to)))
  return snap.docs.map((d) => toShare(d.id, d.data({ serverTimestamps: 'estimate' })))
}

// ---------------------------------------------------------------------------
// Publishing my own
// ---------------------------------------------------------------------------

/** What my showcase holds now: the key each entry was written with ("~" at the end: without a thumbnail). */
export async function publishedKeys(db: Firestore, me: string): Promise<Record<string, string>> {
  const snap = await getDocs(showcaseCol(db, me))
  const out: Record<string, string> = {}
  for (const d of snap.docs) {
    const e = toEntry(d.id, d.data())
    out[d.id] = showcaseKey(e) + (e.thumb || e.image ? '' : '~')
  }
  return out
}

/** Writes and removes entries, in batches small enough for the request size limit (thumbnails are up to 60 KB). */
export async function writeShowcase(db: Firestore, me: string, put: { id: string; data: Omit<ShowcaseEntry, 'id'> }[], remove: string[]): Promise<void> {
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [
    ...remove.map((id) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(showcaseCol(db, me), id))),
    ...put.map((p) => (b: ReturnType<typeof writeBatch>) => b.set(doc(showcaseCol(db, me), p.id), p.data)),
  ]
  for (let i = 0; i < ops.length; i += 20) {
    const b = writeBatch(db)
    for (const op of ops.slice(i, i + 20)) op(b)
    await b.commit()
  }
}

/** Removes everything I've published (turning both switches off does this through writeShowcase too). */
export async function clearShowcase(db: Firestore, me: string): Promise<void> {
  const keys = await publishedKeys(db, me)
  await writeShowcase(db, me, [], Object.keys(keys))
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/**
 * A card-sized JPEG data URL (short side ~360px, at most LIMITS.thumb characters) of a recipe's device photo
 * ("img:<id>" or an inline data URL). Null when it has none, it isn't on this device yet, or there's no canvas.
 */
export async function showcaseThumb(image: string | null | undefined): Promise<string | null> {
  const src = devicePhotoOf(image)
  if (!src || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
  let blob: Blob | null = null
  try {
    const stored = src.kind === 'stored' ? await load<Blob | string>('image:' + src.id) : src.url
    if (!stored) return null
    blob = typeof stored === 'string' ? await (await fetch(stored)).blob() : stored
  } catch {
    return null
  }
  const bmp = await createImageBitmap(blob).catch(() => null)
  if (!bmp) return null
  try {
    for (const [side, q] of [[360, 0.72], [360, 0.58], [280, 0.55], [220, 0.5]] as const) {
      const scale = Math.min(1, side / Math.min(bmp.width, bmp.height))
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bmp, 0, 0, w, h)
      const url = canvas.toDataURL('image/jpeg', q)
      if (url.length <= LIMITS.thumb) return url
    }
    return null
  } finally {
    bmp.close?.()
  }
}

/** A thumbnail (data URL) as a photo to keep with a saved copy. */
export async function photoFromDataUrl(url: string): Promise<CloudPhoto | null> {
  const m = /^data:([^;,]*);base64,(.*)$/s.exec(url)
  if (!m) return null
  let w = 0
  let h = 0
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(await (await fetch(url)).blob())
      w = bmp.width
      h = bmp.height
      bmp.close?.()
    } catch {
      /* sizes are a hint only */
    }
  }
  return { data: m[2], type: m[1] || 'image/jpeg', w, h }
}
