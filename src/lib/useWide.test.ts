import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { WIDE_QUERY, isWide, useMedia, useWide } from './useWide'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
function renderHook<R>(hook: () => R) {
  const result = { current: undefined as R }
  const Probe = () => {
    result.current = hook()
    return null
  }
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(createElement(Probe)))
  return result
}

/** A screen `width` px wide, whose width can change later (fires 'change' to listeners). */
function screen(width: number) {
  const listeners = new Set<() => void>()
  let w = width
  const matches = (q: string) => {
    const m = /min-width:\s*(\d+)px/.exec(q)
    return m ? w >= Number(m[1]) : false
  }
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() {
      return matches(q)
    },
    media: q,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  }))
  window.matchMedia = globalThis.matchMedia
  return {
    resize(next: number) {
      w = next
      act(() => listeners.forEach((cb) => cb()))
    },
  }
}

afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount())
  vi.unstubAllGlobals()
})

describe('useWide', () => {
  it('is the same breakpoint as the CSS', () => {
    expect(WIDE_QUERY).toBe('(min-width: 900px)')
  })

  it('is false on a phone and true on a kitchen display', () => {
    screen(390)
    expect(renderHook(() => useWide()).current).toBe(false)
    expect(isWide()).toBe(false)
    screen(1280)
    expect(renderHook(() => useWide()).current).toBe(true)
    expect(isWide()).toBe(true)
  })

  it('follows the screen as it changes (a rotated tablet, a resized window)', () => {
    const s = screen(800)
    const r = renderHook(() => useWide())
    expect(r.current).toBe(false)
    s.resize(1080)
    expect(r.current).toBe(true)
    s.resize(720)
    expect(r.current).toBe(false)
  })

  it('is false where matchMedia is missing', () => {
    vi.stubGlobal('matchMedia', undefined)
    window.matchMedia = undefined as unknown as typeof window.matchMedia
    expect(renderHook(() => useMedia('(min-width: 1px)')).current).toBe(false)
    expect(isWide()).toBe(false)
  })
})
