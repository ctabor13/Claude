// @handles: 3 to 20 characters, lowercase letters, digits, "_" and ".". Unique, claimed in handles/{handle}.
// Kept free of Firebase so the UI can validate as people type.

export const HANDLE_MIN = 3
export const HANDLE_MAX = 20
export const HANDLE_RE = /^[a-z0-9_.]{3,20}$/

/** What someone typed, as a handle: lowercase, no leading "@", no spaces. */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@+/, '').toLowerCase().replace(/\s+/g, '')
}

export function isValidHandle(h: string): boolean {
  return HANDLE_RE.test(h)
}

/** Why a handle isn't valid, in words, or null when it is. */
export function handleProblem(h: string): string | null {
  if (!h) return null
  if (/[^a-z0-9_.]/.test(h)) return 'Only lowercase letters, numbers, _ and .'
  if (h.length < HANDLE_MIN) return `At least ${HANDLE_MIN} characters`
  if (h.length > HANDLE_MAX) return `At most ${HANDLE_MAX} characters`
  return null
}

/** A starting suggestion from a name or email: "Ana María López" -> "ana.maria.lopez". */
export function suggestHandle(name?: string | null, email?: string | null): string {
  const from = (name && name.trim()) || (email ? email.split('@')[0] : '') || ''
  let h = from
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '.')
    .replace(/[^a-z0-9_.]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, HANDLE_MAX)
  if (h.length < HANDLE_MIN) h = (h + 'cook').slice(0, HANDLE_MAX)
  return h
}
