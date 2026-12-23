// Keys kept with the account: the Anthropic key (Settings > Import) and the web version's YouTube key, saved privately
// in users/{uid}/meta/keys so a device you sign in on (an Echo Show can't paste) fills them in by itself.
// One envelope like the rest of meta (see firestore.rules validEnvelope): { data: { ai?, youtube? }, updatedAt,
// deleted, syncedAt }. A tombstone (deleted) means someone turned it off: nothing is saved again on its own.
// Pure helpers here; Firestore in ./api, the live part in ./index.

export const KEYS_DOC = 'keys'

export interface AccountKeys {
  ai?: string
  youtube?: string
}

export interface KeysDoc {
  keys: AccountKeys
  updatedAt: number
  deleted: boolean
}

/** This device's own keys ('' when it has none). */
export interface LocalKeys {
  ai: string
  youtube: string
}

const MAX = 400

/** Anthropic keys start with sk- (sk-ant-...). */
export function validAi(k: string | undefined): k is string {
  const t = (k ?? '').trim()
  return t.startsWith('sk-') && t.length >= 20 && t.length <= MAX && !/\s/.test(t)
}

/** Google API keys look like "AIza" and 35 more characters. */
export function validYouTube(k: string | undefined): k is string {
  return /^AIza[\w-]{30,}$/.test((k ?? '').trim())
}

export function decodeKeys(raw: unknown): KeysDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.updatedAt !== 'number' || typeof r.deleted !== 'boolean') return null
  if (r.deleted) return { keys: {}, updatedAt: r.updatedAt, deleted: true }
  const d = (r.data && typeof r.data === 'object' ? r.data : {}) as Record<string, unknown>
  const keys: AccountKeys = {}
  if (typeof d.ai === 'string' && validAi(d.ai)) keys.ai = d.ai.trim()
  if (typeof d.youtube === 'string' && validYouTube(d.youtube)) keys.youtube = d.youtube.trim()
  return { keys, updatedAt: r.updatedAt, deleted: false }
}

/** The account holds at least one key. */
export function holdsKeys(doc: KeysDoc | null): boolean {
  return !!doc && !doc.deleted && !!(doc.keys.ai || doc.keys.youtube)
}

/** This device has at least one key worth keeping. */
export function hasLocal(local: LocalKeys): boolean {
  return validAi(local.ai) || validYouTube(local.youtube)
}

/**
 * What this device takes from the account: keys saved since it last took or saved them, that it doesn't have yet.
 * Null when there's nothing to take.
 */
export function toApply(remote: KeysDoc | null, local: LocalKeys, lastSeen: number): Partial<LocalKeys> | null {
  if (!remote || remote.deleted || remote.updatedAt <= lastSeen) return null
  const out: Partial<LocalKeys> = {}
  if (remote.keys.ai && remote.keys.ai !== local.ai.trim()) out.ai = remote.keys.ai
  if (remote.keys.youtube && remote.keys.youtube !== local.youtube.trim()) out.youtube = remote.keys.youtube
  return out.ai || out.youtube ? out : null
}

/** What to save: this device's keys over the account's. An empty or odd-looking field keeps the account's. */
export function merged(local: LocalKeys, remote: AccountKeys | null): AccountKeys {
  const out: AccountKeys = {}
  const ai = validAi(local.ai) ? local.ai.trim() : remote?.ai
  const youtube = validYouTube(local.youtube) ? local.youtube.trim() : remote?.youtube
  if (ai) out.ai = ai
  if (youtube) out.youtube = youtube
  return out
}

export function sameKeys(a: AccountKeys, b: AccountKeys | null): boolean {
  return (a.ai ?? '') === (b?.ai ?? '') && (a.youtube ?? '') === (b?.youtube ?? '')
}

export type KeysAction = { type: 'none' } | { type: 'apply'; patch: Partial<LocalKeys> } | { type: 'save'; keys: AccountKeys }

/**
 * What to do when the account's keys are known (on sign-in, and each time they change):
 * - newer keys in the account fill this device in;
 * - an account that never had keys gets this device's (they stay with the account unless someone turns that off);
 * - while it's on, a key changed on this device since it last saved goes up.
 */
export function decide(remote: KeysDoc | null, local: LocalKeys, lastSeen: number): KeysAction {
  const patch = toApply(remote, local, lastSeen)
  if (patch) return { type: 'apply', patch }
  if (remote?.deleted) return { type: 'none' }
  if (!hasLocal(local)) return { type: 'none' }
  const keys = merged(local, remote?.keys ?? null)
  if (remote && sameKeys(keys, remote.keys)) return { type: 'none' }
  return { type: 'save', keys }
}
