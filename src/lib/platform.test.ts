import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Platform = typeof import('./platform')

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
async function settle(times = 6) {
  for (let i = 0; i < times; i++) await tick()
}

async function freshPlatform(): Promise<Platform> {
  vi.resetModules()
  return import('./platform')
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.doUnmock('@capacitor/core')
  vi.doUnmock('@capacitor/app')
  vi.doUnmock('@capacitor/haptics')
  delete (globalThis as { Capacitor?: unknown }).Capacitor
  window.history.replaceState(null, '', '/')
})

describe('platform (web)', () => {
  it('detects the web', async () => {
    const p = await freshPlatform()
    expect(p.platformName).toBe('web')
    expect(p.isNative).toBe(false)
  })

  it('vibrates with short patterns and never throws', async () => {
    const p = await freshPlatform()
    const vibrate = vi.fn(() => true)
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    p.haptic('selection')
    p.haptic('success')
    expect(vibrate).toHaveBeenNthCalledWith(1, 6)
    expect(vibrate).toHaveBeenNthCalledWith(2, [12, 60, 18])
    vibrate.mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => p.haptic('heavy')).not.toThrow()
  })

  it('shares with navigator.share, treats cancel as failed, falls back to the clipboard', async () => {
    const p = await freshPlatform()
    const shareFn = vi.fn(async () => {})
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'share', { value: shareFn, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    expect(await p.share({ title: 'Pasta', url: 'https://x.test/r' })).toBe('shared')

    shareFn.mockRejectedValueOnce(Object.assign(new Error('Share canceled'), { name: 'AbortError' }))
    expect(await p.share({ text: 'hi' })).toBe('failed')
    expect(writeText).not.toHaveBeenCalled()

    shareFn.mockRejectedValueOnce(Object.assign(new Error('nope'), { name: 'NotAllowedError' }))
    expect(await p.share({ title: 'Pasta', text: 'Boil water', url: 'https://x.test/r' })).toBe('copied')
    expect(writeText).toHaveBeenCalledWith('Pasta\nBoil water\nhttps://x.test/r')

    expect(await p.share({ text: '   ' })).toBe('failed')
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  })

  it('fetches directly, then through the CORS proxy, else explains', async () => {
    const p = await freshPlatform()
    const fetchMock = vi.fn(async (input: string) => {
      if (input.startsWith('https://proxy.test/')) return new Response('<html>proxied</html>')
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(p.fetchText('https://site.test/a?b=1', { corsProxy: 'https://proxy.test/?u=' })).resolves.toBe(
      '<html>proxied</html>',
    )
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://proxy.test/?u=' + encodeURIComponent('https://site.test/a?b=1'),
      expect.anything(),
    )
    await expect(p.fetchText('https://site.test/a')).rejects.toThrow(/site\.test.*CORS proxy/)
    await expect(p.fetchText('not a link')).rejects.toThrow(/web link/)

    fetchMock.mockImplementation(async () => new Response('ok'))
    await expect(p.fetchText('https://site.test/b')).resolves.toBe('ok')
  })

  it('reads a PWA share_target launch once and cleans the address bar', async () => {
    window.history.replaceState(null, '', '/?title=Pasta&text=' + encodeURIComponent('So good https://ex.test/r?id=1.') + '&keep=1')
    const p = await freshPlatform()
    const got: unknown[] = []
    const off = p.onSharedContent((s) => got.push(s))
    await settle()
    expect(got).toEqual([{ title: 'Pasta', text: 'So good', url: 'https://ex.test/r?id=1' }])
    expect(window.location.search).toBe('?keep=1')
    off()
    p.onSharedContent((s) => got.push(s))
    await settle()
    expect(got).toHaveLength(1)
  })

  it('holds one screen wake lock even when requests overlap, and releases it', async () => {
    const p = await freshPlatform()
    const held = new Set<{ released: boolean }>()
    const request = vi.fn(async () => {
      await tick()
      const lock = Object.assign(new EventTarget(), {
        released: false,
        release: async () => {
          lock.released = true
          held.delete(lock)
        },
      })
      held.add(lock)
      return lock
    })
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    // React StrictMode runs an effect, its cleanup and the effect again before the first request lands.
    void p.keepAwake(true)
    void p.keepAwake(false)
    await p.keepAwake(true)
    await settle()
    expect(held.size).toBe(1)
    await p.keepAwake(false)
    expect(held.size).toBe(0)
    delete (navigator as { wakeLock?: unknown }).wakeLock
  })

  it('no-ops the native-only helpers', async () => {
    const p = await freshPlatform()
    const off = p.onBackButton(() => true)
    expect(() => off()).not.toThrow()
    await expect(p.keepAwake(true)).resolves.toBeUndefined()
    await expect(p.keepAwake(false)).resolves.toBeUndefined()
    expect(() => p.hideSplash()).not.toThrow()
    expect(() => p.registerServiceWorker()).not.toThrow()
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
    p.setStatusBar('dark', '#100e0c')
    expect(meta.getAttribute('content')).toBe('#100e0c')
    meta.remove()
  })
})

describe('platform (native android)', () => {
  let shareListener: ((d: { title?: string; text?: string }) => void) | null
  let pendingShare: { title?: string; text?: string }
  let backListener: (() => void) | null
  const App = {
    addListener: vi.fn(async (_event: string, cb: () => void) => {
      backListener = cb
      return { remove: async () => {} }
    }),
    minimizeApp: vi.fn(async () => {}),
    exitApp: vi.fn(async () => {}),
  }
  const httpGet = vi.fn()
  const Haptics = { vibrate: vi.fn(async () => {}), impact: vi.fn(async () => {}), notification: vi.fn(async () => {}) }

  beforeEach(() => {
    shareListener = null
    backListener = null
    pendingShare = {}
    ;(globalThis as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    }
    vi.doMock('@capacitor/core', () => ({
      registerPlugin: () => ({
        addListener: async (_e: string, cb: (d: { title?: string; text?: string }) => void) => {
          shareListener = cb
          return { remove: async () => {} }
        },
        getSharedText: async () => {
          const out = pendingShare
          pendingShare = {}
          return out
        },
      }),
      CapacitorHttp: { get: httpGet },
    }))
    vi.doMock('@capacitor/app', () => ({ App }))
    vi.doMock('@capacitor/haptics', () => ({
      Haptics,
      ImpactStyle: { Heavy: 'HEAVY', Medium: 'MEDIUM', Light: 'LIGHT' },
      NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
    }))
  })

  it('detects android', async () => {
    const p = await freshPlatform()
    expect(p.isNative).toBe(true)
    expect(p.platformName).toBe('android')
  })

  it('delivers cold- and warm-start shares, surviving a StrictMode re-subscribe', async () => {
    pendingShare = { title: 'Reel', text: 'https://www.instagram.com/reel/abc/?igsh=x' }
    const p = await freshPlatform()
    const got: unknown[] = []
    const off = p.onSharedContent((s) => got.push(['first', s]))
    off() // StrictMode cleanup before anything arrived
    p.onSharedContent((s) => got.push(s))
    await settle()
    expect(got).toEqual([{ title: 'Reel', url: 'https://www.instagram.com/reel/abc/?igsh=x' }])

    shareListener?.({ text: 'Try this https://vm.tiktok.com/ZM123/' })
    shareListener?.({ text: 'Try this https://vm.tiktok.com/ZM123/' }) // duplicate delivery is dropped
    await settle()
    expect(got).toEqual([
      { title: 'Reel', url: 'https://www.instagram.com/reel/abc/?igsh=x' },
      { text: 'Try this', url: 'https://vm.tiktok.com/ZM123/' },
    ])
  })

  it('runs back handlers newest first and minimizes when none handle it', async () => {
    const p = await freshPlatform()
    const calls: string[] = []
    p.onBackButton(() => {
      calls.push('root')
      return false
    })
    const offSheet = p.onBackButton(() => {
      calls.push('sheet')
      return true
    })
    await settle()
    backListener?.()
    expect(calls).toEqual(['sheet'])
    offSheet()
    backListener?.()
    expect(calls).toEqual(['sheet', 'root'])
    await settle()
    expect(App.minimizeApp).toHaveBeenCalledTimes(1)
    expect(App.addListener).toHaveBeenCalledTimes(1)
  })

  it('fetches through CapacitorHttp with a mobile User-Agent', async () => {
    const p = await freshPlatform()
    httpGet.mockResolvedValueOnce({ status: 200, data: '<html>ok</html>' })
    await expect(p.fetchText('https://site.test/r')).resolves.toBe('<html>ok</html>')
    const opts = httpGet.mock.calls[0][0]
    expect(opts.url).toBe('https://site.test/r')
    expect(opts.headers['User-Agent']).toMatch(/Android.*Mobile/)
    httpGet.mockResolvedValueOnce({ status: 404, data: 'nope' })
    await expect(p.fetchText('https://site.test/missing')).rejects.toThrow(/HTTP 404/)
  })

  it('uses crisp native haptics', async () => {
    const p = await freshPlatform()
    p.haptic('selection')
    p.haptic('success')
    await settle()
    expect(Haptics.vibrate).toHaveBeenCalledWith({ duration: 8 })
    expect(Haptics.notification).toHaveBeenCalledWith({ type: 'SUCCESS' })
  })
})
