import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { defaultSettings, useData } from '../store/data'
import { motionSetting, phoneReducesMotion, reduceMotionNow, shouldReduce, useMotionClass, useReduceMotion, withMotion } from './motionPref'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
/** A tiny renderHook: `result.current` is the hook's latest value; `rerender` passes new props. */
function renderHook<P, R>(hook: (props: P) => R, initialProps?: P) {
  const result = { current: undefined as R }
  const Probe = (props: { p: P }) => {
    result.current = hook(props.p)
    return null
  }
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(createElement(Probe, { p: initialProps as P })))
  return { result, rerender: (p: P) => act(() => root.render(createElement(Probe, { p }))) }
}

/** Makes the phone ask (or not) for reduced motion. */
function phone(asks: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: asks && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
  window.matchMedia = globalThis.matchMedia
}

function setMotion(motion?: 'system' | 'full') {
  useData.setState({ settings: { ...defaultSettings, ...(motion ? { motion } : {}) } })
}

afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount())
  vi.unstubAllGlobals()
  setMotion()
  document.documentElement.classList.remove('motion-full')
})

describe('the Animations setting', () => {
  it('follows the phone unless it is always on', () => {
    expect(shouldReduce(undefined, true)).toBe(true)
    expect(shouldReduce('system', true)).toBe(true)
    expect(shouldReduce('system', false)).toBe(false)
    expect(shouldReduce('system', null)).toBe(false)
    expect(shouldReduce('full', true)).toBe(false)
    expect(shouldReduce('full', false)).toBe(false)
  })

  it('reads the setting and the phone right now', () => {
    phone(true)
    expect(phoneReducesMotion()).toBe(true)
    setMotion()
    expect(motionSetting()).toBe('system')
    expect(reduceMotionNow()).toBe(true)
    setMotion('full')
    expect(motionSetting()).toBe('full')
    expect(reduceMotionNow()).toBe(false)
    phone(false)
    setMotion('system')
    expect(reduceMotionNow()).toBe(false)
  })

  it('useReduceMotion changes with the setting', () => {
    phone(true)
    setMotion('system')
    const { result } = renderHook(() => useReduceMotion())
    expect(result.current).toBe(true)
    act(() => setMotion('full'))
    expect(result.current).toBe(false)
  })

  it('puts motion-full on <html> only while always on', () => {
    const { rerender } = renderHook<'system' | 'full' | undefined, void>((pref) => useMotionClass(pref), 'full')
    expect(document.documentElement.classList.contains('motion-full')).toBe(true)
    rerender('system')
    expect(document.documentElement.classList.contains('motion-full')).toBe(false)
  })

  it('fills the overlay placeholder', () => {
    const script = "var MOTION = '__IGLOO_MOTION__'; var TOKEN = '__IGLOO_TOKEN__'; x('__IGLOO_MOTION__')"
    expect(withMotion(script, 'full')).toBe("var MOTION = 'full'; var TOKEN = '__IGLOO_TOKEN__'; x('full')")
    expect(withMotion(script, 'system')).toBe("var MOTION = 'system'; var TOKEN = '__IGLOO_TOKEN__'; x('system')")
    expect(withMotion(script, undefined)).toBe("var MOTION = 'system'; var TOKEN = '__IGLOO_TOKEN__'; x('system')")
  })
})
