// One back stack for everything that can be dismissed: pushed screens, sheets, dialogs, cook mode.
// Android's back button / back gesture (native) and the browser's back (web/PWA) both pop the top entry.
import { useEffect, useRef } from 'react'

type Entry = { id: number; fn: () => void }

const entries: Entry[] = []
let seq = 0
let useHistory = false
let inPop = false
let ignorePops = 0

/** Call once at startup. On web, mirrors the stack into history so the browser/PWA back gesture works. */
export function initBackHistory(enabled: boolean) {
  useHistory = enabled
  if (!enabled) return
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--
      return
    }
    inPop = true
    try {
      handleBack()
    } finally {
      inPop = false
    }
  })
}

function pushHistory() {
  if (!useHistory) return
  try {
    history.pushState({ mise: entries.length }, '')
  } catch {
    /* sandboxed */
  }
}

function popHistory() {
  if (!useHistory || inPop) return
  try {
    ignorePops++
    history.back()
  } catch {
    ignorePops--
  }
}

export function pushBack(fn: () => void): () => void {
  const entry = { id: ++seq, fn }
  entries.push(entry)
  pushHistory()
  return () => {
    const i = entries.indexOf(entry)
    if (i === -1) return
    entries.splice(i, 1)
    popHistory()
  }
}

/** Runs the top handler. Returns false when there is nothing to go back to. */
export function handleBack(): boolean {
  // Remove the entry first: the screen it belongs to unmounts later, and its cleanup must not touch history again.
  const top = entries.pop()
  if (!top) return false
  top.fn()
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
