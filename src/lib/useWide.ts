// Wide screens (a kitchen display like the Echo Show 15, a laptop, a big tablet) get their own layouts where a
// different arrangement needs different markup, not just CSS. Same breakpoint as the CSS: wide = min-width 900px
// (styles/global.css also sets --rail-w there).
import { useSyncExternalStore } from 'react'

export const WIDE_QUERY = '(min-width: 900px)'

function query(q: string): MediaQueryList | null {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(q) : null
  } catch {
    return null
  }
}

/** Whether a media query matches, live. False where matchMedia is missing (tests, old WebViews). */
export function useMedia(q: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = query(q)
      if (!mq) return () => {}
      mq.addEventListener?.('change', cb)
      return () => mq.removeEventListener?.('change', cb)
    },
    () => !!query(q)?.matches,
    () => false,
  )
}

/** A wide screen right now (min-width 900px). */
export function useWide(): boolean {
  return useMedia(WIDE_QUERY)
}

/** Outside React: the same answer, right now. */
export function isWide(): boolean {
  return !!query(WIDE_QUERY)?.matches
}
