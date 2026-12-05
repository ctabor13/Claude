// The recipe browser: a full-screen web browser inside the Android app with a floating "Import recipe" button on
// every page. Tapping it scans the page the user is looking at and lands on the Import Review screen.
//
//   openRecipeBrowser(url)   open a page in it (Android); elsewhere it opens outside the app (platform.openExternal)
//   browserAvailable()       true where the in-app browser exists (the Android app)
//   closeRecipeBrowser()     close it if it is open (e.g. a link was shared in from another app meanwhile)
//
// Pieces: the native side is android/app/src/main/java/app/mise/recipes/RecipeBrowserPlugin.java (+ RecipeBrowserDialog);
// the page overlay is lib/browserOverlay.js (injected by the native side after every page load); the import itself
// runs in lib/browserImport.ts. Only this small file is in the main bundle: the overlay script and the import
// controller load the first time the browser opens.
import type { PluginListenerHandle } from '@capacitor/core'
import { openExternal, platformName } from './platform'
import { motionSetting, withMotion } from './motionPref'

/** A message from the page overlay (or the native browser itself). */
export type BrowserMessage =
  | {
      type: 'scan'
      url: string
      title?: string
      html: string
      text?: string
      favicon?: string
      image?: string
    }
  | { type: 'ai' | 'cancel' | 'dismiss' | 'finished' }
  /** a new page started loading in the browser */
  | { type: 'page'; url: string }

export interface RecipeBrowserPlugin {
  /** Opens (or, if open, navigates) the browser. `script` is the overlay, run after every page load. */
  open(options: { url: string; script: string }): Promise<void>
  /** Hands a message to the overlay: window.__iglooImport.receive(message). */
  post(options: { message: Record<string, unknown> }): Promise<void>
  /** Closes the browser. 'imported' fades it out; anything else slides it away. */
  close(options?: { reason?: string }): Promise<void>
  addListener(event: 'message', cb: (m: BrowserMessage) => void): Promise<PluginListenerHandle>
  addListener(event: 'closed', cb: (d: { reason: string }) => void): Promise<PluginListenerHandle>
}

/** The in-app browser exists in the Android app only. */
export function browserAvailable(): boolean {
  return platformName === 'android'
}

/**
 * The native plugin, in a box. Capacitor's plugin objects answer every property name with a native call, `then`
 * included, so one must never be the value of a promise: awaiting it would call the plugin's "then" and wait forever
 * (the "Find it on Google does nothing" bug).
 */
type Boxed = { p: RecipeBrowserPlugin }
let plugin: Promise<Boxed> | null = null
let open = false

function loadPlugin(): Promise<Boxed> {
  return (plugin ??= (async (): Promise<Boxed> => {
    const [{ registerPlugin }, controller] = await Promise.all([import('@capacitor/core'), import('./browserImport')])
    const p = registerPlugin<RecipeBrowserPlugin>('RecipeBrowser')
    await controller.attach(p, {
      onClosed: () => {
        open = false
      },
    })
    return { p }
  })().catch((e: unknown) => {
    plugin = null
    throw e
  }))
}

function webUrl(url: string): string | null {
  try {
    const u = new URL(url.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

/**
 * Opens `url` (http or https) in the recipe browser. Its "Import recipe" button reads the page as shown, and a
 * recipe found there opens on the Import Review screen ("Add to your recipes"), from wherever the browser was opened.
 *
 * Android app: the in-app browser (async; it falls back to openExternal if the native side is missing, e.g. an
 * APK older than the JS). Web, PWA, preview iframe: platform.openExternal (a new tab; the user can share the page
 * back to Igloo Eats). Call it straight from a tap handler: on the web the new tab must open within the gesture.
 *
 * Returns false only when nothing could be opened (not a web link, or a blocked pop-up on the web).
 */
export function openRecipeBrowser(url: string): boolean {
  const href = webUrl(url)
  if (!href) return false
  if (!browserAvailable()) return openExternal(href)
  open = true
  void (async () => {
    const [{ p }, { OVERLAY_SCRIPT }] = await Promise.all([loadPlugin(), import('./browserScript')])
    // The Animations setting, read at each open: "Always on" plays the scan even if the phone asks for less motion.
    await p.open({ url: href, script: withMotion(OVERLAY_SCRIPT, motionSetting()) })
  })().catch(() => {
    open = false
    openExternal(href)
  })
  return true
}

/** Closes the recipe browser if it is open. */
export function closeRecipeBrowser(): void {
  if (!open || !plugin) return
  open = false
  void plugin.then(({ p }) => p.close({ reason: 'app' })).catch(() => {})
}

/** Starts loading the browser's code, so a tap opens it without a pause. Safe to call often. */
export function preloadRecipeBrowser(): void {
  if (!browserAvailable()) return
  void import('./browserScript').catch(() => {})
  void import('./browserImport').catch(() => {})
}
