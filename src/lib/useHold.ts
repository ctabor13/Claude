// Long-press: the gesture that starts select mode everywhere (recipe cards, planned meals, list items, picker rows).
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'

/** Holding this long (without moving) counts as a long-press. */
const HOLD_MS = 440

/**
 * Fires `onHold` once the finger has rested HOLD_MS; scrolling (moving more than a few pixels) or lifting first
 * cancels it. Spread `handlers` on the element; in its click handler, `consume()` is true (once) for the click that
 * ends a long-press, which should then do nothing.
 */
export function useHold(onHold: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    start.current = null
  }
  useEffect(() => cancel, [])
  const consume = () => {
    const f = fired.current
    fired.current = false
    return f
  }
  if (!enabled) return { consume, handlers: {} }
  return {
    consume,
    handlers: {
      onPointerDown: (e: ReactPointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        fired.current = false
        start.current = { x: e.clientX, y: e.clientY }
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          timer.current = null
          fired.current = true
          onHold()
        }, HOLD_MS)
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const s = start.current
        if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 9) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: ReactMouseEvent) => {
        // a long-press on Android (or a right-click) would open the system menu over it
        e.preventDefault()
      },
    },
  }
}
