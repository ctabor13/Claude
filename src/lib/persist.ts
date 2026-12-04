// Durable storage with graceful degradation: IndexedDB, then localStorage, then memory.
// Some hosts (sandboxed iframes, private modes) refuse or hang on IndexedDB, so every path is guarded.
import { createStore, get, set, del, type UseStore } from 'idb-keyval'

type Backend = 'idb' | 'local' | 'memory'

let backend: Backend | null = null
let idbStore: UseStore | null = null
const memory = new Map<string, unknown>()

function timeout<T>(ms: number): Promise<T> {
  return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))
}

async function detect(): Promise<Backend> {
  if (backend) return backend
  try {
    if (typeof indexedDB !== 'undefined') {
      idbStore = createStore('mise', 'kv')
      await Promise.race([get('__probe', idbStore), timeout(2000)])
      backend = 'idb'
      return backend
    }
  } catch {
    idbStore = null
  }
  try {
    const k = '__mise_probe'
    localStorage.setItem(k, '1')
    localStorage.removeItem(k)
    backend = 'local'
  } catch {
    backend = 'memory'
  }
  return backend
}

export async function storageKind(): Promise<Backend> {
  return detect()
}

export async function load<T>(key: string): Promise<T | undefined> {
  const b = await detect()
  try {
    if (b === 'idb' && idbStore) return (await get(key, idbStore)) as T | undefined
    if (b === 'local') {
      const s = localStorage.getItem('mise:' + key)
      return s ? (JSON.parse(s) as T) : undefined
    }
  } catch {
    /* fall through to memory */
  }
  return memory.get(key) as T | undefined
}

export async function save(key: string, value: unknown): Promise<void> {
  const b = await detect()
  memory.set(key, value)
  try {
    if (b === 'idb' && idbStore) await set(key, value, idbStore)
    else if (b === 'local') localStorage.setItem('mise:' + key, JSON.stringify(value))
  } catch {
    /* memory copy is kept */
  }
}

export async function remove(key: string): Promise<void> {
  const b = await detect()
  memory.delete(key)
  try {
    if (b === 'idb' && idbStore) await del(key, idbStore)
    else if (b === 'local') localStorage.removeItem('mise:' + key)
  } catch {
    /* ignore */
  }
}

/** Debounced saver: coalesces rapid writes (typing, toggling) into one write. */
export function debouncedSaver(key: string, ms = 250) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: unknown
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    void save(key, pending)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => timer && flush())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && timer) flush()
    })
  }
  return (value: unknown) => {
    pending = value
    if (timer) clearTimeout(timer)
    timer = setTimeout(flush, ms)
  }
}
