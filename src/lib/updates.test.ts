import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  isNative: true,
  versionJson: '',
  build: '50',
  canInstall: true,
  progress: null as null | ((d: { received: number; total: number }) => void),
  download: vi.fn(async (_o: { url: string }) => ({ path: '/cache/updates/Mise-update.apk', size: 100 })),
  install: vi.fn(async (_o: { path: string }) => {}),
}))

vi.mock('./platform', () => ({
  get isNative() {
    return h.isNative
  },
  fetchText: vi.fn(async (url: string) => {
    if (!url.endsWith('/latest-apk/version.json')) throw new Error('unexpected url ' + url)
    return h.versionJson
  }),
}))
vi.mock('@capacitor/app', () => ({ App: { getInfo: async () => ({ build: h.build, version: '1.0.' + h.build }) } }))
// Like Capacitor's real plugin proxy: every other property, `then` included, is a native call. A `then` that never
// settles reproduces the bug where awaiting the plugin itself hung the "Update now" button.
vi.mock('@capacitor/core', () => {
  const methods: Record<string, unknown> = {
    canInstall: async () => ({ value: h.canInstall }),
    openInstallSettings: async () => {},
    download: async (o: { url: string }) => {
      h.progress?.({ received: 50, total: 100 })
      return h.download(o)
    },
    install: h.install,
    addListener: async (_e: string, cb: (d: { received: number; total: number }) => void) => {
      h.progress = cb
      return { remove: async () => (h.progress = null) }
    },
  }
  return {
    registerPlugin: () =>
      new Proxy({}, { get: (_t, prop: string) => methods[prop] ?? (() => new Promise(() => {})) }),
  }
})

import { checkForUpdate, isNewer, parseRelease, startUpdate, useUpdate } from './updates'

const release = (code: number, extra: object = {}) =>
  JSON.stringify({ versionCode: code, versionName: `1.0.${code}`, sha: 'abc', size: 6_700_000, notes: ['Faster shelf', '', 'Video import'], ...extra })

beforeEach(() => {
  h.isNative = true
  h.build = '50'
  h.canInstall = true
  h.download.mockClear()
  h.install.mockClear()
  useUpdate.setState({ status: 'idle', latest: null, installed: null, progress: 0, received: 0, error: null, sheetOpen: false, lastChecked: 0 })
})

describe('version.json', () => {
  it('parses and tidies the release info', () => {
    expect(parseRelease(release(57))).toEqual({
      versionCode: 57,
      versionName: '1.0.57',
      notes: ['Faster shelf', 'Video import'],
      date: undefined,
      size: 6_700_000,
    })
  })
  it('rejects anything else', () => {
    expect(parseRelease('<html>Not Found</html>')).toBeNull()
    expect(parseRelease(JSON.stringify({ versionName: '1.0' }))).toBeNull()
  })
  it('compares build numbers', () => {
    expect(isNewer(parseRelease(release(57)), { code: 50 })).toBe(true)
    expect(isNewer(parseRelease(release(50)), { code: 50 })).toBe(false)
    expect(isNewer(parseRelease(release(57)), null)).toBe(false)
  })
})

describe('checking', () => {
  it('finds a newer build', async () => {
    h.versionJson = release(57)
    const latest = await checkForUpdate()
    expect(latest?.versionCode).toBe(57)
    expect(useUpdate.getState()).toMatchObject({ status: 'available', installed: { code: 50, name: '1.0.50' } })
  })
  it('says when this is the latest', async () => {
    h.versionJson = release(50)
    expect(await checkForUpdate()).toBeNull()
    expect(useUpdate.getState().status).toBe('current')
  })
  it('stays quiet about a failed background check', async () => {
    h.versionJson = 'oops'
    expect(await checkForUpdate({ quiet: true })).toBeNull()
    expect(useUpdate.getState().status).toBe('idle')
    expect(await checkForUpdate()).toBeNull()
    expect(useUpdate.getState().status).toBe('error')
  })
  it('does nothing outside the Android app', async () => {
    h.isNative = false
    h.versionJson = release(57)
    expect(await checkForUpdate()).toBeNull()
    expect(useUpdate.getState().status).toBe('idle')
  })
})

describe('installing', () => {
  it('asks for the install permission first when Android needs it', async () => {
    h.canInstall = false
    await startUpdate()
    expect(useUpdate.getState().status).toBe('permission')
    expect(h.download).not.toHaveBeenCalled()
  })
  it('downloads with progress, then opens the installer', async () => {
    h.versionJson = release(57)
    await checkForUpdate()
    const seen: number[] = []
    const stop = useUpdate.subscribe((s) => s.status === 'downloading' && seen.push(s.progress))
    await startUpdate()
    stop()
    expect(h.download).toHaveBeenCalledWith({ url: 'https://github.com/ctabor13/Claude/releases/download/latest-apk/IglooEats.apk' })
    expect(seen).toContain(0.5)
    expect(h.install).toHaveBeenCalledWith({ path: '/cache/updates/Mise-update.apk' })
    expect(useUpdate.getState().status).toBe('installing')
  })
  it('shows a readable error when the download fails', async () => {
    h.download.mockRejectedValueOnce(new Error('The update could not be downloaded (HTTP 404).'))
    await startUpdate()
    expect(useUpdate.getState()).toMatchObject({ status: 'error', error: expect.stringMatching(/try again/i) })
    expect(h.install).not.toHaveBeenCalled()
  })
})
