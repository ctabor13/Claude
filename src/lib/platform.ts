// Platform bridge. The one module that knows whether Igloo Eats runs as the Android app (Capacitor),
// an installed PWA, a browser tab, or inside a sandboxed iframe (preview hosts).
//
// Rules: every export works or quietly no-ops everywhere, and never throws (async ones resolve
// or reject only where documented). Capacitor plugins are loaded with dynamic import() and only
// on native, so the web/iframe build never executes native code paths.
//
// Call from src/main.tsx at startup: registerServiceWorker(), onBackButton(), onSharedContent(),
// and hideSplash() once the first screen has rendered.

import type { PluginListenerHandle } from '@capacitor/core'

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string }

function detectPlatform(): 'android' | 'ios' | 'web' {
  try {
    // Capacitor's native bridge defines window.Capacitor before any app script runs.
    const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor
    if (cap?.isNativePlatform?.() === true) {
      const name = cap.getPlatform?.()
      if (name === 'android' || name === 'ios') return name
    }
  } catch {
    /* fall through to web */
  }
  return 'web'
}

export const platformName: 'android' | 'ios' | 'web' = detectPlatform()
export const isNative: boolean = platformName !== 'web'

/** Load a module once; a failed load may be retried later. */
function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () =>
    (pending ??= load().catch((err: unknown) => {
      pending = null
      throw err
    }))
}

const loadCore = lazy(() => import('@capacitor/core'))
const loadApp = lazy(() => import('@capacitor/app'))
const loadHaptics = lazy(() => import('@capacitor/haptics'))
const loadShare = lazy(() => import('@capacitor/share'))
const loadStatusBar = lazy(() => import('@capacitor/status-bar'))
const loadSplash = lazy(() => import('@capacitor/splash-screen'))
const loadKeepAwake = lazy(() => import('@capacitor-community/keep-awake'))

const ignore = () => {}

// ---------------------------------------------------------------------------
// Haptics
// ---------------------------------------------------------------------------

export type HapticKind = 'selection' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error'

// navigator.vibrate patterns (ms), kept short so taps feel like ticks rather than buzzes.
const VIBRATION: Record<HapticKind, number | number[]> = {
  selection: 6,
  light: 10,
  medium: 16,
  heavy: 24,
  success: [12, 60, 18],
  warning: [18, 70, 18],
  error: [22, 50, 22, 50, 28],
}

/** Tactile feedback. Fire and forget. */
export function haptic(kind: HapticKind): void {
  if (!isNative) {
    try {
      // Unsupported on iOS Safari and refused in cross-origin iframes until the user taps; both no-op.
      // Skipped before the first tap (e.g. a share opening the import sheet), which only logs a warning.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return
      navigator.vibrate?.(VIBRATION[kind])
    } catch {
      /* ignore */
    }
    return
  }
  void loadHaptics()
    .then(({ Haptics, ImpactStyle, NotificationType }) => {
      switch (kind) {
        // Capacitor's Android impact presets are long (43-60 ms) buzzes, so the light kinds use
        // short one-shot pulses at the device's default strength instead.
        case 'selection':
          return Haptics.vibrate({ duration: 8 })
        case 'light':
          return Haptics.vibrate({ duration: 12 })
        case 'medium':
          return Haptics.vibrate({ duration: 20 })
        case 'heavy':
          return Haptics.impact({ style: ImpactStyle.Heavy })
        case 'success':
          return Haptics.notification({ type: NotificationType.Success })
        case 'warning':
          return Haptics.notification({ type: NotificationType.Warning })
        case 'error':
          return Haptics.notification({ type: NotificationType.Error })
      }
    })
    .catch(ignore)
}

// ---------------------------------------------------------------------------
// Keep the screen on (cook mode)
// ---------------------------------------------------------------------------

let wakeWanted = false
let wakeLock: WakeLockSentinel | null = null
let wakeHooked = false

async function acquireWakeLock(): Promise<void> {
  if (!wakeWanted || (wakeLock && !wakeLock.released)) return
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return
  if (document.visibilityState !== 'visible') return // re-acquired on visibilitychange
  const lock = await navigator.wakeLock.request('screen')
  // Turned off meanwhile, or a request that overlapped this one already holds the lock: one is enough
  // (a second, unreleased lock would keep the screen on after cook mode closes).
  if (!wakeWanted || (wakeLock && !wakeLock.released)) {
    await lock.release().catch(ignore)
    return
  }
  wakeLock = lock
  lock.addEventListener('release', () => {
    if (wakeLock === lock) wakeLock = null
  })
}

/** Keep the screen awake while `on`. Resolves when applied; never rejects. */
export async function keepAwake(on: boolean): Promise<void> {
  wakeWanted = on
  try {
    if (isNative) {
      const { KeepAwake } = await loadKeepAwake()
      await (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep())
      return
    }
    if (on) {
      if (!wakeHooked) {
        wakeHooked = true
        // The browser drops the lock whenever the page is hidden; take it again on return.
        document.addEventListener('visibilitychange', () => {
          if (wakeWanted && document.visibilityState === 'visible') void acquireWakeLock().catch(ignore)
        })
      }
      await acquireWakeLock()
    } else if (wakeLock) {
      const lock = wakeLock
      wakeLock = null
      await lock.release()
    }
  } catch {
    /* unsupported, or refused by permissions policy in an iframe */
  }
}

// ---------------------------------------------------------------------------
// Share out
// ---------------------------------------------------------------------------

export interface ShareData {
  title?: string
  text?: string
  url?: string
}

function clean(data: ShareData): ShareData {
  const out: ShareData = {}
  for (const key of ['title', 'text', 'url'] as const) {
    const value = data[key]?.trim()
    if (value) out[key] = value
  }
  return out
}

function shareAsText({ title, text, url }: ShareData): string {
  const parts: string[] = []
  if (title && !text?.startsWith(title)) parts.push(title)
  if (text) parts.push(text)
  if (url && !text?.includes(url)) parts.push(url)
  return parts.join('\n')
}

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    /* try the legacy path */
  }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

function isCancel(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null
  return e?.name === 'AbortError' || /cancel/i.test(e?.message ?? '')
}

/**
 * Share via the system share sheet, falling back to the clipboard.
 * 'failed' also covers the user dismissing the share sheet, so don't show an error for it.
 */
export async function share(data: ShareData): Promise<'shared' | 'copied' | 'failed'> {
  try {
    const payload = clean(data)
    if (!payload.title && !payload.text && !payload.url) return 'failed'
    if (isNative) {
      try {
        const { Share } = await loadShare()
        await Share.share({ ...payload, dialogTitle: payload.title ?? 'Share' })
        return 'shared'
      } catch (err) {
        if (isCancel(err)) return 'failed'
      }
    } else if (typeof navigator.share === 'function') {
      try {
        if (navigator.canShare && !navigator.canShare(payload)) throw new Error('cannot share this')
        await navigator.share(payload)
        return 'shared'
      } catch (err) {
        if (isCancel(err)) return 'failed'
        // NotAllowedError (iframe permissions policy, no user gesture) and friends: copy instead.
      }
    }
    return (await copyToClipboard(shareAsText(payload))) ? 'copied' : 'failed'
  } catch {
    return 'failed'
  }
}

// ---------------------------------------------------------------------------
// Open a link outside the app
// ---------------------------------------------------------------------------

/**
 * Opens a web link in the app that handles it (the Walmart app for walmart.com links, when installed and
 * verified) or the browser, never inside Igloo Eats. Native: the WebView has no multi-window support, so
 * window.open navigates it, and Capacitor hands any navigation to another host to Android as an ACTION_VIEW
 * intent (BridgeWebViewClient.shouldOverrideUrlLoading -> Bridge.launchIntent) while the app stays put.
 * Web: a new tab. Returns false when nothing could be opened (e.g. a sandboxed iframe that blocks pop-ups),
 * so the caller can offer the link another way.
 */
export function openExternal(url: string): boolean {
  let href: string
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
    href = u.href
  } catch {
    return false
  }
  try {
    const win = window.open(href, '_blank')
    if (isNative) return true
    if (!win) return false
    try {
      win.opener = null
    } catch {
      /* already cross-origin */
    }
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Android back button
// ---------------------------------------------------------------------------

const backHandlers: Array<() => boolean> = []
let backListening = false

/**
 * Native only: handle the hardware back button / back gesture. The newest handler runs first;
 * return true if it handled the back (popped a screen). If every handler returns false the app is
 * sent to the background like a normal Android app. On web this is a no-op (use history).
 */
export function onBackButton(handler: () => boolean): () => void {
  if (!isNative) return ignore
  const entry = () => handler()
  backHandlers.push(entry)
  if (!backListening) {
    backListening = true
    void loadApp()
      .then(({ App }) =>
        App.addListener('backButton', () => {
          for (let i = backHandlers.length - 1; i >= 0; i--) {
            try {
              if (backHandlers[i]()) return
            } catch {
              /* a broken handler must not trap the user */
            }
          }
          void App.minimizeApp().catch(() => App.exitApp().catch(ignore))
        }),
      )
      .catch(() => {
        backListening = false
      })
  }
  return () => {
    const i = backHandlers.indexOf(entry)
    if (i !== -1) backHandlers.splice(i, 1)
  }
}

// ---------------------------------------------------------------------------
// Fetch a web page (recipe import)
// ---------------------------------------------------------------------------

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
/** Some sites (YouTube) only put the full page data in their desktop page. */
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FETCH_TIMEOUT_MS = 20_000

export interface FetchOptions {
  corsProxy?: string
  /** Ask for the desktop version of the page. */
  desktop?: boolean
  /** Extra request headers (native only: a browser decides headers such as Referer itself). */
  headers?: Record<string, string>
}

async function webGet(url: string): Promise<{ text: string; url: string }> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      credentials: 'omit',
      headers: { Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' },
      signal: ctrl?.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return { text: await res.text(), url: res.url || url }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function withProxy(proxy: string, url: string): string {
  // "https://proxy.example/?url={url}" or a plain prefix such as "https://corsproxy.io/?url=".
  return proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url)
}

function reason(err: unknown): string {
  if (err instanceof Error) return err.name === 'AbortError' ? 'timed out' : err.message
  return String(err)
}

/**
 * Download a page as text. Native: CapacitorHttp (no CORS) with a mobile browser User-Agent.
 * Web: direct fetch, then `corsProxy + encodeURIComponent(url)` if a proxy is set.
 * Rejects with an Error whose message can be shown to the user.
 */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
  return (await fetchPage(url, opts)).text
}

/** Like fetchText, and also says where redirects ended up (short links: vm.tiktok.com, youtu.be...). */
export async function fetchPage(url: string, opts: FetchOptions = {}): Promise<{ text: string; url: string }> {
  let target: URL
  try {
    target = new URL(url.trim())
  } catch {
    throw new Error(`That doesn't look like a web link: ${url}`)
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') {
    throw new Error(`Only web links (http/https) can be imported: ${url}`)
  }
  const host = target.hostname

  if (isNative) {
    let res: { status: number; data: unknown; url?: string }
    try {
      const { CapacitorHttp } = await loadCore()
      res = await CapacitorHttp.get({
        url: target.href,
        headers: {
          'User-Agent': opts.desktop ? DESKTOP_UA : MOBILE_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': navigator.language || 'en',
          ...opts.headers,
        },
        responseType: 'text',
        connectTimeout: 15_000,
        readTimeout: FETCH_TIMEOUT_MS,
      })
    } catch (err) {
      throw new Error(`Couldn't reach ${host} (${reason(err)}). Check your connection and try again.`)
    }
    if (res.status >= 400) throw new Error(`${host} refused the request (HTTP ${res.status}).`)
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '')
    return { text, url: res.url || target.href }
  }

  let direct: unknown
  try {
    return await webGet(target.href)
  } catch (err) {
    direct = err
  }
  const proxy = opts.corsProxy?.trim()
  if (proxy) {
    try {
      const page = await webGet(withProxy(proxy, target.href))
      return { text: page.text, url: target.href }
    } catch (err) {
      throw new Error(`Couldn't load ${host}, even through the CORS proxy (${reason(err)}).`)
    }
  }
  const msg = reason(direct)
  if (/^HTTP \d+/.test(msg)) throw new Error(`${host} refused the request (${msg}).`)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(`You're offline, so ${host} can't be loaded right now.`)
  }
  throw new Error(
    `Couldn't load ${host} from the browser (many sites block this). Add a CORS proxy in Settings, use the Android app, or paste the recipe text instead.`,
  )
}

/**
 * Download an image (a recipe photo or a video thumbnail) so it can be kept on the device. Native: CapacitorHttp,
 * which hands binary bodies back as base64. Web: plain fetch (often blocked by CORS, so callers keep the URL instead).
 */
export interface BlobOptions {
  maxBytes?: number
  /** Sent as the Referer (native only): image hosts that turn away other sites' pages let their own through. */
  referer?: string
  desktop?: boolean
}

export async function fetchBlob(url: string, opts: BlobOptions | number = {}): Promise<Blob> {
  const o: BlobOptions = typeof opts === 'number' ? { maxBytes: opts } : opts
  const maxBytes = o.maxBytes ?? 8_000_000
  if (isNative) {
    const { CapacitorHttp } = await loadCore()
    const headers: Record<string, string> = {
      'User-Agent': o.desktop ? DESKTOP_UA : MOBILE_UA,
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      'Accept-Language': navigator.language || 'en',
    }
    if (o.referer) headers.Referer = o.referer
    const res = await CapacitorHttp.get({ url, headers, responseType: 'blob', connectTimeout: 15_000, readTimeout: FETCH_TIMEOUT_MS })
    if (res.status >= 400) throw new Error(`HTTP ${res.status}`)
    if (typeof res.data !== 'string') throw new Error('unexpected image data')
    const type = Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.split(';')[0].trim().toLowerCase()
    // A bot check or an error page answered instead of the picture.
    if (type && /^(text|application\/(json|xml|xhtml))/.test(type)) throw new Error(`not an image (${type})`)
    const b64 = res.data.includes(',') && res.data.startsWith('data:') ? res.data.slice(res.data.indexOf(',') + 1) : res.data
    if (b64.length * 0.75 > maxBytes) throw new Error('image too large')
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: type?.startsWith('image/') ? type : sniffImageType(bytes) })
  }
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  if (blob.size > maxBytes) throw new Error('image too large')
  return blob
}

/** The image type from its first bytes, for hosts that send no (or the wrong) Content-Type. */
export function sniffImageType(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, 12))) return 'image/avif'
  return 'image/jpeg'
}

/**
 * A recipe photo, trying the ways image hosts let it through: as if from the recipe's own page (hotlink protection
 * lets the site's own pages through), then with no page at all, then as a desktop browser. `http:` is tried as
 * `https:` first (the app can't load plain http).
 */
export async function fetchImage(url: string, page?: string | null): Promise<Blob> {
  const urls = url.startsWith('http://') ? ['https://' + url.slice(7), url] : [url]
  let referer: string | undefined
  try {
    referer = page ? new URL(page).origin + '/' : new URL(url).origin + '/'
  } catch {
    referer = undefined
  }
  const tries: BlobOptions[] = isNative ? [{ referer }, {}, { desktop: true, referer }] : [{}]
  let last: unknown = new Error('no image')
  for (const u of urls) {
    for (const t of tries) {
      try {
        return await fetchBlob(u, t)
      } catch (err) {
        last = err
        // Too big or not an image won't change with other headers.
        if (err instanceof Error && /too large/.test(err.message)) throw err
      }
    }
  }
  throw last
}

// ---------------------------------------------------------------------------
// Share in (Android share sheet -> Igloo Eats)
// ---------------------------------------------------------------------------

export interface SharedContent {
  /** Page title / subject, when the sending app provides one. */
  title?: string
  /** Shared text with the link (if any) taken out. Absent when the share was only a link. */
  text?: string
  /** The first http(s) link in the share. */
  url?: string
  /** A shared image (screenshot, photo of a cookbook page) as a JPEG data URL, downscaled natively. */
  image?: string
  /**
   * Files shared or opened with Igloo Eats (Android): PDFs, Word and text files, saved pages, emails, app exports,
   * zips, and several photos at once (ACTION_SEND_MULTIPLE). Each is a File with its original name and MIME type
   * (type may be ''), read from the app's cache. Never set together with `image` (one shared photo stays `image`).
   */
  files?: File[]
}

/** What the native side hands over; files are paths in the app's cache (ShareIntentPlugin.java copies them there). */
interface NativeShare {
  title?: string
  text?: string
  image?: string
  files?: { name?: string; type?: string; path?: string; size?: number }[]
}

interface ShareIntentPlugin {
  getSharedText(): Promise<NativeShare>
  addListener(eventName: 'shareReceived', listener: (data: NativeShare) => void): Promise<PluginListenerHandle>
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/i

function trimUrl(url: string): string {
  let out = url.replace(/[.,;:!?'"»”’\]}]+$/, '')
  // Keep a closing parenthesis only when it is balanced (Wikipedia-style links).
  while (out.endsWith(')') && (out.match(/\(/g)?.length ?? 0) < (out.match(/\)/g)?.length ?? 0)) {
    out = out.slice(0, -1).replace(/[.,;:!?'"»”’\]}]+$/, '')
  }
  return out
}

function normalizeShare(
  raw: { title?: unknown; text?: unknown; url?: unknown; image?: unknown; files?: unknown } | null | undefined,
): SharedContent | null {
  if (!raw) return null
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  let title = str(raw.title)
  let text = str(raw.text)
  let url = str(raw.url)
  if (!url && text) {
    const m = URL_IN_TEXT.exec(text)
    if (m) {
      url = trimUrl(m[0])
      text = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim() || undefined
    }
  } else if (url && text?.includes(url)) {
    text = text.replace(url, '').trim() || undefined
  }
  if (title && title === url) title = undefined
  const image = typeof raw.image === 'string' && raw.image.startsWith('data:image/') ? raw.image : undefined
  const files = Array.isArray(raw.files) ? raw.files.filter((f): f is File => typeof File !== 'undefined' && f instanceof File) : []
  if (!title && !text && !url && !image && !files.length) return null
  const out: SharedContent = {}
  if (image) out.image = image
  if (files.length) out.files = files
  if (title) out.title = title
  if (text) out.text = text
  if (url) out.url = url
  return out
}

const shareSubscribers = new Set<(p: SharedContent) => void>()
const shareQueue: SharedContent[] = []
let shareSourcesStarted = false
let lastShare = { key: '', at: 0 }

function flushShares() {
  if (shareSubscribers.size === 0) return // keep them until someone listens
  for (const payload of shareQueue.splice(0)) {
    for (const cb of [...shareSubscribers]) {
      try {
        cb(payload)
      } catch {
        /* subscriber errors stay with the subscriber */
      }
    }
  }
}

function emitShare(raw: Parameters<typeof normalizeShare>[0]) {
  const payload = normalizeShare(raw)
  if (!payload) return
  const key = JSON.stringify({ ...payload, files: payload.files?.map((f) => `${f.name}:${f.size}`) })
  const now = Date.now()
  if (key === lastShare.key && now - lastShare.at < 2000) return
  lastShare = { key, at: now }
  shareQueue.push(payload)
  setTimeout(flushShares, 0)
}

/** A native share; shared files are read from the app's cache into File objects first (no base64 over the bridge). */
function receiveNative(data: NativeShare | null | undefined) {
  if (!data?.files?.length) {
    emitShare(data)
    return
  }
  void readSharedFiles(data.files).then(
    (files) => emitShare({ ...data, files }),
    () => emitShare({ ...data, files: [] }),
  )
}

async function readSharedFiles(list: NonNullable<NativeShare['files']>): Promise<File[]> {
  const { Capacitor } = await loadCore()
  const out: File[] = []
  for (const f of list) {
    if (!f?.path) continue
    try {
      const res = await fetch(Capacitor.convertFileSrc(f.path))
      if (!res.ok) continue
      const blob = await res.blob()
      out.push(new File([blob], f.name || 'Shared file', { type: f.type || blob.type || '' }))
    } catch {
      /* unreadable: skip it, deliver the rest */
    }
  }
  return out
}

/** Web: the installed PWA's share_target opens ./?title=&text=&url=. Read once, then tidy the URL. */
function readShareTargetParams() {
  try {
    const here = new URL(window.location.href)
    const keys = ['title', 'text', 'url'] as const
    if (!keys.some((k) => here.searchParams.has(k))) return
    const raw: Record<string, string | undefined> = {}
    for (const k of keys) {
      raw[k] = here.searchParams.get(k) ?? undefined
      here.searchParams.delete(k)
    }
    try {
      history.replaceState(history.state, '', here.pathname + here.search + here.hash)
    } catch {
      /* sandboxed / opaque origin */
    }
    emitShare(raw)
  } catch {
    /* ignore */
  }
}

function startShareSources() {
  if (shareSourcesStarted) return
  shareSourcesStarted = true
  if (!isNative) {
    readShareTargetParams()
    return
  }
  void (async () => {
    try {
      const { registerPlugin } = await loadCore()
      // Native side: android/app/src/main/java/app/mise/recipes/ShareIntentPlugin.java
      const plugin = registerPlugin<ShareIntentPlugin>('ShareIntent')
      await plugin.addListener('shareReceived', (data) => receiveNative(data)) // warm start
      receiveNative(await plugin.getSharedText()) // cold start
    } catch {
      /* plugin missing (e.g. iOS): nothing to receive */
    }
  })()
}

/**
 * Text and links shared into Igloo Eats from other apps: the Android share sheet in the native app
 * (cold and warm start), or the installed PWA's share target on the web. Shares that arrive
 * before anyone subscribes are queued; delivery is always async. Returns an unsubscribe function.
 */
export function onSharedContent(cb: (p: SharedContent) => void): () => void {
  const subscriber = (p: SharedContent) => cb(p)
  shareSubscribers.add(subscriber)
  try {
    startShareSources()
  } catch {
    /* ignore */
  }
  if (shareQueue.length) setTimeout(flushShares, 0)
  return () => {
    shareSubscribers.delete(subscriber)
  }
}

// ---------------------------------------------------------------------------
// System bars, splash, service worker
// ---------------------------------------------------------------------------

/**
 * Match the system bars to the app theme. `theme` is the app's theme ('dark' = light icons),
 * `color` the background behind the bars. Web: updates <meta name="theme-color">.
 */
export function setStatusBar(theme: 'light' | 'dark', color: string): void {
  try {
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', color))
  } catch {
    /* ignore */
  }
  if (!isNative) return
  void (async () => {
    try {
      // SystemBars (Capacitor core) styles both the status bar and the navigation bar.
      const { SystemBars, SystemBarsStyle } = await loadCore()
      await SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light })
    } catch {
      try {
        const { StatusBar, Style } = await loadStatusBar()
        await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light })
      } catch {
        /* ignore */
      }
    }
    try {
      // Only has an effect before Android 15; newer Android is always edge-to-edge (bars are transparent).
      const { StatusBar } = await loadStatusBar()
      await StatusBar.setBackgroundColor({ color })
    } catch {
      /* ignore */
    }
  })()
}

let splashHidden = false

/** Fade out the native launch splash. Call once the first screen has rendered. No-op on web. */
export function hideSplash(): void {
  if (!isNative || splashHidden) return
  splashHidden = true
  let done = false
  const run = () => {
    if (done) return
    done = true
    void loadSplash()
      .then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 200 }))
      .catch(ignore)
  }
  // Let the first frame paint underneath before fading.
  try {
    requestAnimationFrame(() => requestAnimationFrame(run))
  } catch {
    /* ignore */
  }
  setTimeout(run, 250)
}

if (isNative) {
  // Safety net: the splash is configured not to auto-hide, so never leave it up if startup stalls.
  setTimeout(hideSplash, 8000)
}

/**
 * Register the PWA service worker (offline + installable). Skipped in Capacitor (assets are
 * bundled; a worker would only risk stale files), in dev, in iframes (preview hosts, where it is
 * refused or would cache stale builds), and on insecure origins. Updates apply automatically:
 * when a new version takes over, the page reloads the next time it is hidden.
 */
export function registerServiceWorker(): void {
  if (isNative || import.meta.env.DEV) return
  try {
    if (window.self !== window.top) return
    if (!window.isSecureContext || !('serviceWorker' in navigator)) return
    const sw = navigator.serviceWorker // throws SecurityError in sandboxed iframes
    const hadController = !!sw.controller
    let reloadScheduled = false
    sw.addEventListener('controllerchange', () => {
      if (!hadController || reloadScheduled) return // first install, nothing stale on screen
      reloadScheduled = true
      const reload = () => {
        try {
          window.location.reload()
        } catch {
          /* ignore */
        }
      }
      if (document.visibilityState === 'hidden') reload()
      else
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') reload()
        })
    })
    const register = () => {
      sw.register('./sw.js', { scope: './' })
        .then((reg) => {
          const check = () => {
            if (document.visibilityState === 'visible') void reg.update().catch(ignore)
          }
          setInterval(check, 60 * 60 * 1000)
          document.addEventListener('visibilitychange', check)
        })
        .catch(ignore)
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
  } catch {
    /* service workers unavailable here */
  }
}
