// One back stack for everything that can be dismissed: pushed screens, sheets, dialogs, cook mode.
// Android's back button / back gesture (native) and the browser's back (web/PWA) both pop the top entry.
import { useEffect, useRef } from 'react'

type Entry = { id: number; fn: () => void }

const entries: Entry[] = []
let seq = 0
let useHistory = false
let ignorePops = 0
/** how many of our entries currently sit in browser history above the app's base entry */
let histDepth = 0
let syncQueued = false
/** set while our own history.go() traversal is in flight; nothing else touches history until it lands */
let traversing = false
let traverseTimer: ReturnType<typeof setTimeout> | null = null

/** Call once at startup. On web, mirrors the stack into history so the browser/PWA back gesture works. */
export function initBackHistory(enabled: boolean) {
  useHistory = enabled
  if (!enabled) return
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--
      // Our traversal landed: reconcile anything that changed while it was in flight.
      endTraversal()
      queueSync()
      return
    }
    // The browser already stepped back one entry.
    histDepth = Math.max(0, histDepth - 1)
    handleBack()
    queueSync()
  })
}

// History is reconciled once per tick, so a mount/unmount/mount burst (React StrictMode, quick
// open-close) nets out to the right depth instead of racing async history.back() calls. It waits for the
// next frame too: pushState is not free, and the first frame of a screen transition matters more.
function queueSync() {
  if (!useHistory || syncQueued) return
  syncQueued = true
  const later = () => setTimeout(syncHistory, 0)
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(later)
  else later()
}

function endTraversal() {
  traversing = false
  if (traverseTimer) clearTimeout(traverseTimer)
  traverseTimer = null
}

function syncHistory() {
  syncQueued = false
  // history.go() is asynchronous. Pushing or traversing again before it lands can overshoot (once it
  // even left the app for about:blank), so wait for its popstate, which queues the next sync.
  if (traversing) return
  const want = entries.length
  try {
    while (histDepth < want) {
      histDepth++
      history.pushState({ mise: histDepth }, '')
    }
    if (histDepth > want) {
      const delta = want - histDepth
      histDepth = want
      ignorePops++
      traversing = true
      // Some sandboxes never fire popstate: don't stay locked forever.
      traverseTimer = setTimeout(() => {
        endTraversal()
        queueSync()
      }, 800)
      history.go(delta)
    }
  } catch {
    endTraversal()
    /* sandboxed: history unavailable */
  }
}

export function pushBack(fn: () => void): () => void {
  const entry = { id: ++seq, fn }
  entries.push(entry)
  queueSync()
  return () => {
    const i = entries.indexOf(entry)
    if (i === -1) return
    entries.splice(i, 1)
    queueSync()
  }
}

/** Runs the top handler. Returns false when there is nothing to go back to. */
export function handleBack(): boolean {
  // Remove the entry first: the screen it belongs to unmounts later, and its cleanup must not touch history again.
  const top = entries.pop()
  if (!top) return false
  top.fn()
  // (from the popstate listener this is a no-op; from Escape it steps the browser history back to match)
  queueSync()
  return true
}

export function backDepth() {
  return entries.length
}

/** Registers `onBack` while `active` is true. */
export function useBackHandler(active: boolean, onBack: () => void) {
  const ref = useRef(onBack)
  ref.current = onBack
  useEffect(() => {
    if (!active) return
    return pushBack(() => ref.current())
  }, [active])
}
