/** A small least-recently-used cache whose entries expire. In memory: recent searches and opened recipes. */
export function createCache<T>(max: number, ttlMs: number, now: () => number = Date.now) {
  const map = new Map<string, { at: number; value: T }>()
  return {
    get(key: string): T | undefined {
      const hit = map.get(key)
      if (!hit) return undefined
      if (now() - hit.at > ttlMs) {
        map.delete(key)
        return undefined
      }
      // most recently used goes last
      map.delete(key)
      map.set(key, hit)
      return hit.value
    },
    set(key: string, value: T) {
      map.delete(key)
      map.set(key, { at: now(), value })
      while (map.size > max) map.delete(map.keys().next().value!)
    },
    delete(key: string) {
      map.delete(key)
    },
    clear() {
      map.clear()
    },
    get size() {
      return map.size
    },
  }
}

/** Queries that differ only in case and spacing share a cache entry. */
export function queryKey(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ')
}
