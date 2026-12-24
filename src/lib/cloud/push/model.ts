// Android notifications: the pure parts (no Firebase, no Capacitor), shared by the UI and ./api and covered by tests.
//
//   users/{uid}/devices/{installId}   { token, platform: 'android', prefs: { messages, recipes, comments, household }, updatedAt }
//
// The Cloud Functions in /functions read these to send a notification when a friend messages you, sends you a recipe
// or a cookbook, comments on a recipe you share, invites you into their household (as a message), or adds to the plan
// or list you share with them (household, batched). Each kind has its own Android channel, so it can also be silenced
// in Android's own settings.

export type PushKind = 'messages' | 'recipes' | 'comments' | 'household'
export type PushPrefs = Record<PushKind, boolean>

export const DEFAULT_PREFS: PushPrefs = { messages: true, recipes: true, comments: true, household: true }

/** Android notification channels, one per kind (ids are what the functions send with). */
export const CHANNELS: { id: PushKind; name: string; description: string }[] = [
  { id: 'messages', name: 'Messages', description: 'When a friend sends you a message' },
  { id: 'recipes', name: 'Recipes sent to you', description: 'When a friend sends you a recipe or a cookbook' },
  { id: 'comments', name: 'Comments', description: 'When someone comments on a recipe you share' },
  { id: 'household', name: 'Household', description: 'When someone in your household adds to the list or plans a meal' },
]

/** Where tapping a notification goes. */
export type PushTarget =
  | { type: 'chat'; uid: string }
  | { type: 'share'; shareId: string; uid?: string }
  | { type: 'cookbook'; id: string; uid?: string }
  | { type: 'comment'; threadId: string }
  /** a household: an invitation into it, or what someone added to its plan ('plan') or list ('groceries') */
  | { type: 'household'; hid: string; tab?: 'plan' | 'groceries'; invite?: string }

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** The data a notification carries (FCM data values are strings), as a place in the app; null when it names none. */
export function targetOf(data: unknown): PushTarget | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const type = str(d.type)
  if (type === 'chat' && str(d.uid)) return { type: 'chat', uid: d.uid as string }
  if (type === 'share' && str(d.shareId)) return { type: 'share', shareId: d.shareId as string, uid: str(d.uid) ?? undefined }
  if (type === 'cookbook' && str(d.id)) return { type: 'cookbook', id: d.id as string, uid: str(d.uid) ?? undefined }
  if (type === 'comment' && str(d.threadId)) return { type: 'comment', threadId: d.threadId as string }
  if (type === 'household' && str(d.hid)) {
    const tab = d.tab === 'plan' || d.tab === 'groceries' ? d.tab : undefined
    return { type: 'household', hid: d.hid as string, ...(tab ? { tab } : {}), ...(str(d.invite) ? { invite: d.invite as string } : {}) }
  }
  return null
}

/** Stored prefs as a full set (missing kinds are on). */
export function readPrefs(v: unknown): PushPrefs {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return {
    messages: o.messages !== false,
    recipes: o.recipes !== false,
    comments: o.comments !== false,
    household: o.household !== false,
  }
}
