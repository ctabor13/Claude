// Send to phone: the data model and its pure rules. No Firebase here (the UI and ./api share it; unit tests cover it).
//
// The web version can't read other sites (browsers block cross-site reads), so a link added there is queued in the
// account, the Android app imports it, and the recipe comes back through sync.
//
//   users/{uid}/meta/link_{id}   { data: { type: 'link', url, status, error, recipeId, title, device, createdAt },
//                                  updatedAt, deleted, syncedAt }
//
// The documents use the same envelope as synced settings (firestore.rules "validEnvelope"), so no new rules are needed.
// The sync engine reads only meta/settings and never sees them. They are never deleted (the rules don't allow it):
// a link that is finished with is tombstoned (deleted: true).

export type LinkStatus = 'waiting' | 'working' | 'done' | 'failed'

export interface QueuedLink {
  id: string
  url: string
  status: LinkStatus
  /** why the phone couldn't import it (status 'failed'), as the phone showed it */
  error: string | null
  /** the recipe it became (status 'done') */
  recipeId: string | null
  title: string | null
  /** the phone working on it (status 'working') */
  device: string | null
  createdAt: number
  updatedAt: number
  deleted: boolean
}

export const LINK_PREFIX = 'link_'
/** a phone that claimed a link and went quiet (closed mid-import): another phone, or the same one later, takes over */
export const STALE_WORK_MS = 3 * 60_000
/** finished links are tombstoned after this */
export const KEEP_FINISHED_MS = 2 * 24 * 60 * 60_000
/** links never picked up are dropped after this */
export const KEEP_WAITING_MS = 30 * 24 * 60 * 60_000
export const MAX_URL = 2000

const STATUSES: readonly LinkStatus[] = ['waiting', 'working', 'done', 'failed']

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** A Firestore document as a QueuedLink; null for anything that isn't one. */
export function decodeLink(id: string, raw: unknown): QueuedLink | null {
  if (!id.startsWith(LINK_PREFIX) || !raw || typeof raw !== 'object') return null
  const env = raw as { data?: unknown; updatedAt?: unknown; deleted?: unknown }
  const d = (env.data && typeof env.data === 'object' ? env.data : {}) as Record<string, unknown>
  const url = str(d.url)
  if (d.type !== 'link' || !url) return null
  const status = STATUSES.includes(d.status as LinkStatus) ? (d.status as LinkStatus) : 'waiting'
  return {
    id,
    url,
    status,
    error: str(d.error),
    recipeId: str(d.recipeId),
    title: str(d.title),
    device: str(d.device),
    createdAt: num(d.createdAt),
    updatedAt: num(env.updatedAt),
    deleted: env.deleted === true,
  }
}

/** Can a phone start on it now? Waiting, or claimed by a phone that went quiet. */
export function claimable(l: QueuedLink, now: number): boolean {
  if (l.deleted) return false
  if (l.status === 'waiting') return true
  return l.status === 'working' && now - l.updatedAt > STALE_WORK_MS
}

/** The oldest link a phone can start on, skipping ones it already tried. */
export function nextToImport(links: readonly QueuedLink[], now: number, skip: ReadonlySet<string> = new Set()): QueuedLink | null {
  let best: QueuedLink | null = null
  for (const l of links) {
    if (skip.has(l.id) || !claimable(l, now)) continue
    if (!best || l.createdAt < best.createdAt) best = l
  }
  return best
}

/** Links nobody needs any more: finished a while ago, or never picked up for a month. */
export function expired(l: QueuedLink, now: number): boolean {
  if (l.deleted) return false
  if (l.status === 'done' || l.status === 'failed') return now - l.updatedAt > KEEP_FINISHED_MS
  return now - l.createdAt > KEEP_WAITING_MS
}

/** What the web version lists as "waiting for your phone": not finished (or failed), newest first. */
export function pendingLinks(links: readonly QueuedLink[]): QueuedLink[] {
  return links.filter((l) => !l.deleted && l.status !== 'done').sort((a, b) => b.createdAt - a.createdAt)
}

/** A link already queued and not finished: sending the same page twice reuses it. */
export function queuedFor(links: readonly QueuedLink[], url: string): QueuedLink | null {
  return links.find((l) => !l.deleted && l.url === url && l.status !== 'done') ?? null
}

export const newLinkId = (random: string) => LINK_PREFIX + random
