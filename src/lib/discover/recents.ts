// Recent searches, newest first, kept on the device (localStorage; quietly in memory where that is refused).
import { queryKey } from './cache'

const KEY = 'mise:discover:recent'
const MAX = 8
let memory: string[] = []

export function getRecents(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string' && !!s.trim()).slice(0, MAX) : []
  } catch {
    return memory
  }
}

function save(list: string[]) {
  memory = list
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    /* memory only */
  }
}

/** Puts a search at the front (once: "Vegan" replaces an earlier "vegan"). Returns the new list. */
export function addRecent(q: string): string[] {
  const s = q.trim().replace(/\s+/g, ' ')
  if (!s) return getRecents()
  const list = [s, ...getRecents().filter((r) => queryKey(r) !== queryKey(s))].slice(0, MAX)
  save(list)
  return list
}

export function removeRecent(q: string): string[] {
  const list = getRecents().filter((r) => queryKey(r) !== queryKey(q))
  save(list)
  return list
}

export function clearRecents(): string[] {
  save([])
  return []
}
