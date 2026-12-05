// Whether Igloo Eats keeps still (the motion vocabulary itself is lib/motion.ts). A phone can ask apps to reduce
// motion (Android "Remove animations", or animation scales turned off): by default the app follows it. Settings >
// Appearance > Animations > "Always on" plays the animations anyway. Everything that would check
// prefers-reduced-motion goes through here instead:
//
//   useReduceMotion()        components (replaces motion/react's useReducedMotion)
//   reduceMotionNow()        one-off checks outside React
//   useMotionClass(pref)     keeps <html class="motion-full"> in step, so the CSS reduced-motion rules stand down
//   withMotion(script, pref) fills the recipe browser overlay's __IGLOO_MOTION__ placeholder
import { useReducedMotion } from 'motion/react'
import { useEffect } from 'react'
import type { Settings } from '../types'
import { useData } from '../store/data'

export type MotionPref = NonNullable<Settings['motion']>

const QUERY = '(prefers-reduced-motion: reduce)'

/** The phone is asking apps to reduce motion right now. */
export function phoneReducesMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches
  } catch {
    return false
  }
}

/** The rule: keep still when the phone asks, unless the setting says always on. */
export function shouldReduce(pref: MotionPref | undefined, phoneAsks: boolean | null | undefined): boolean {
  return pref === 'full' ? false : !!phoneAsks
}

/** The Animations setting ('system' when unset). */
export function motionSetting(): MotionPref {
  return useData.getState().settings.motion === 'full' ? 'full' : 'system'
}

/** For components: true when animations should be cut down. Follows the setting and the phone live. */
export function useReduceMotion(): boolean {
  const phoneAsks = useReducedMotion()
  const pref = useData((s) => s.settings.motion)
  return shouldReduce(pref, phoneAsks)
}

/** Outside React: the same answer as useReduceMotion, right now. */
export function reduceMotionNow(): boolean {
  return shouldReduce(motionSetting(), phoneReducesMotion())
}

/** Whether the phone itself asks for less motion (live), whatever the setting: for the hint in Settings. */
export function usePhoneReducesMotion(): boolean {
  return !!useReducedMotion()
}

/** Puts .motion-full on <html> while the setting is "Always on" (the CSS reduced-motion rules are scoped by it). */
export function useMotionClass(pref: MotionPref | undefined) {
  useEffect(() => {
    document.documentElement.classList.toggle('motion-full', pref === 'full')
  }, [pref])
}

/** The overlay script with its motion placeholder filled in: 'full' plays the scan whatever the phone says. */
export function withMotion(script: string, pref: MotionPref | undefined): string {
  return script.split('__IGLOO_MOTION__').join(pref === 'full' ? 'full' : 'system')
}
