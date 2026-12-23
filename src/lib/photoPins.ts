// Photos other people on this device still use. Recipe photos live on the device by id ("img:<id>", lib/images), shared
// by every account's recipes kept here (lib/accounts). Whatever lets go of a photo (deleting a recipe, sync, a restore)
// sees only the recipes showing now; a photo another saved account's recipes still use must stay. deleteImage asks here.
//
// Each slot that isn't showing pins the photos its recipes use. Main bundle, no dependencies.

const bySlot = new Map<string, Set<string>>()
let loading: Promise<void> = Promise.resolve()

/** The photos one slot's recipes use (refs like "img:<id>"). Replaces what it pinned before. */
export function pinSlot(key: string, refs: Iterable<string>): void {
  bySlot.set(key, new Set(refs))
}

/** The slot is showing now (its own recipes say what they use), or gone. */
export function unpinSlot(key: string): void {
  bySlot.delete(key)
}

/** True when a slot that isn't showing still uses this photo. */
export function isPinned(ref: string): boolean {
  for (const refs of bySlot.values()) if (refs.has(ref)) return true
  return false
}

/** Every pinned photo, for tests and clean-ups. */
export function pinnedRefs(): Set<string> {
  const out = new Set<string>()
  for (const refs of bySlot.values()) for (const r of refs) out.add(r)
  return out
}

/** While the pins are first read at start-up, deletions wait for them. */
export function setPinsLoading(p: Promise<void>): void {
  loading = p.catch(() => {})
}

export function whenPinsReady(): Promise<void> {
  return loading
}

/** Tests. */
export function clearPins(): void {
  bySlot.clear()
  loading = Promise.resolve()
}
