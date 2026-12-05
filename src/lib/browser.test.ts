import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  open: vi.fn(async (_o: { url: string; script: string }) => {}),
  close: vi.fn(async (_o?: { reason?: string }) => {}),
  external: vi.fn((_url: string) => true),
}))

vi.mock('./platform', () => ({ platformName: 'android', openExternal: (url: string) => h.external(url) }))
vi.mock('./browserImport', () => ({ attach: async () => {} }))
vi.mock('./browserScript', () => ({ OVERLAY_SCRIPT: "/* overlay */ var MOTION = '__IGLOO_MOTION__'" }))
// Like Capacitor's real plugin proxy: every other property, `then` included, is a native call. A `then` that never
// settles reproduces the bug where awaiting the plugin itself hung "Find it on Google".
vi.mock('@capacitor/core', () => {
  const methods: Record<string, unknown> = {
    open: h.open,
    close: h.close,
    addListener: async () => ({ remove: async () => {} }),
  }
  return {
    registerPlugin: () => new Proxy({}, { get: (_t, prop: string) => methods[prop] ?? (() => new Promise(() => {})) }),
  }
})

import { closeRecipeBrowser, openRecipeBrowser } from './browser'
import { defaultSettings, useData } from '../store/data'

const settle = () => new Promise((r) => setTimeout(r, 30))

beforeEach(() => {
  useData.setState({ settings: { ...defaultSettings } })
  h.open.mockClear()
  h.close.mockClear()
  h.external.mockClear()
})

describe('the in-app recipe browser', () => {
  it('opens the page in the native browser with the overlay script', async () => {
    expect(openRecipeBrowser('https://www.google.com/search?q=salsa+chicken+recipe')).toBe(true)
    await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(h.open).toHaveBeenCalledWith({ url: 'https://www.google.com/search?q=salsa+chicken+recipe', script: "/* overlay */ var MOTION = 'system'" })
    expect(h.external).not.toHaveBeenCalled()
  })

  it('tells the overlay to play the scan when Animations is Always on', async () => {
    useData.setState({ settings: { ...defaultSettings, motion: 'full' } })
    openRecipeBrowser('https://www.allrecipes.com/recipe/1/')
    await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(h.open).toHaveBeenCalledWith({ url: 'https://www.allrecipes.com/recipe/1/', script: "/* overlay */ var MOTION = 'full'" })
  })

  it('opens again on a second tap, and closes', async () => {
    openRecipeBrowser('https://www.pinterest.com/search/pins/?q=tacos')
    await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(1), { timeout: 1000 })
    closeRecipeBrowser()
    await vi.waitFor(() => expect(h.close).toHaveBeenCalledWith({ reason: 'app' }), { timeout: 1000 })
  })

  it('refuses anything but web links', async () => {
    expect(openRecipeBrowser('javascript:alert(1)')).toBe(false)
    await settle()
    expect(h.open).not.toHaveBeenCalled()
  })
})
