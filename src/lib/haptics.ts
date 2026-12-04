import { haptic as platformHaptic } from './platform'

type Kind = 'selection' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error'

let enabled = true
export function setHapticsEnabled(on: boolean) {
  enabled = on
}

/** Tactile feedback, respecting the user's setting. Never throws. */
export function buzz(kind: Kind = 'light') {
  if (!enabled) return
  try {
    platformHaptic(kind)
  } catch {
    /* ignore */
  }
}
