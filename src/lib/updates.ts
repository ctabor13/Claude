// In-app updates for the Android app. Every CI build publishes IglooEats.apk (plus a Mise.apk copy for builds from
// before the rename, whose updater looks for that name) and version.json on the rolling
// "latest-apk" GitHub release (.github/workflows/android.yml). The app compares version.json's versionCode with
// its own build number, and AppUpdatePlugin.java downloads the new APK and opens Android's installer, which
// updates the app in place (same signing key) and keeps all data.
import { create } from 'zustand'
import type { PluginListenerHandle } from '@capacitor/core'
import { fetchText, isNative } from './platform'

const RELEASE = 'https://github.com/ctabor13/Claude/releases/download/latest-apk/'
const RECHECK_MS = 6 * 60 * 60 * 1000
const DISMISSED_KEY = 'mise.update.dismissed'

export interface ReleaseInfo {
  versionCode: number
  versionName: string
  notes: string[]
  date?: string
  size?: number
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'current' // up to date
  | 'available'
  | 'permission' // Android needs "Install unknown apps" allowed for Igloo Eats
  | 'downloading'
  | 'installing' // the system installer is open
  | 'error'

interface UpdateState {
  status: UpdateStatus
  installed: { code: number; name: string } | null
  latest: ReleaseInfo | null
  /** 0..1 while downloading */
  progress: number
  received: number
  error: string | null
  sheetOpen: boolean
  lastChecked: number
}

export const useUpdate = create<UpdateState>()(() => ({
  status: 'idle',
  installed: null,
  latest: null,
  progress: 0,
  received: 0,
  error: null,
  sheetOpen: false,
  lastChecked: 0,
}))

const set = useUpdate.setState

interface AppUpdatePlugin {
  canInstall(): Promise<{ value: boolean }>
  openInstallSettings(): Promise<void>
  download(opts: { url: string }): Promise<{ path: string; size: number }>
  install(opts: { path: string }): Promise<void>
  addListener(event: 'progress', cb: (d: { received: number; total: number }) => void): Promise<PluginListenerHandle>
}

let plugin: AppUpdatePlugin | null = null
/**
 * The native plugin, in a box. Capacitor's plugin objects answer every property name with a native call, `then`
 * included, so one must never be the value of a promise: `await` would call the plugin's "then" and wait forever.
 */
async function native(): Promise<{ plugin: AppUpdatePlugin }> {
  if (!plugin) {
    const { registerPlugin } = await import('@capacitor/core')
    plugin = registerPlugin<AppUpdatePlugin>('AppUpdate')
  }
  return { plugin }
}

/** The installed build (versionCode = CI run number). Null outside the Android app. */
export async function installedVersion(): Promise<{ code: number; name: string } | null> {
  if (!isNative) return null
  try {
    const { App } = await import('@capacitor/app')
    const info = await App.getInfo()
    return { code: Number(info.build) || 0, name: info.version }
  } catch {
    return null
  }
}

/** Validates version.json. */
export function parseRelease(json: string): ReleaseInfo | null {
  try {
    const o = JSON.parse(json) as Partial<ReleaseInfo>
    if (typeof o.versionCode !== 'number' || !Number.isFinite(o.versionCode) || typeof o.versionName !== 'string') return null
    return {
      versionCode: o.versionCode,
      versionName: o.versionName,
      notes: Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === 'string' && !!n.trim()).slice(0, 12) : [],
      date: typeof o.date === 'string' ? o.date : undefined,
      size: typeof o.size === 'number' ? o.size : undefined,
    }
  } catch {
    return null
  }
}

/** True when `latest` is newer than what is installed. */
export function isNewer(latest: ReleaseInfo | null, installed: { code: number } | null): boolean {
  return !!latest && !!installed && latest.versionCode > installed.code
}

/**
 * Asks GitHub for the newest build. Resolves to the release when it is newer than this app, else null.
 * `quiet` keeps a failed background check from showing as an error.
 */
export async function checkForUpdate({ quiet = false } = {}): Promise<ReleaseInfo | null> {
  if (!isNative) return null
  const busy = useUpdate.getState().status
  if (busy === 'downloading' || busy === 'installing') return useUpdate.getState().latest
  if (!quiet) set({ status: 'checking', error: null })
  try {
    const [installed, text] = await Promise.all([installedVersion(), fetchText(RELEASE + 'version.json')])
    const latest = parseRelease(text)
    if (!latest) throw new Error('The update information could not be read.')
    const newer = isNewer(latest, installed)
    set({ installed, latest, status: newer ? 'available' : 'current', lastChecked: Date.now(), error: null })
    return newer ? latest : null
  } catch (e) {
    if (quiet) set({ status: 'idle', lastChecked: Date.now() })
    else set({ status: 'error', error: e instanceof Error ? e.message : 'Could not check for updates.' })
    return null
  }
}

/** Downloads the new build and opens the system installer (after the one-time permission, if needed). */
export async function startUpdate(): Promise<void> {
  if (!isNative) return
  const { plugin: p } = await native()
  try {
    if (!(await p.canInstall()).value) {
      set({ status: 'permission', error: null })
      return
    }
  } catch {
    /* older plugin answer: try anyway, the installer will say if it is not allowed */
  }
  set({ status: 'downloading', progress: 0, received: 0, error: null })
  const sub = await p.addListener('progress', ({ received, total }) =>
    set({ received, progress: total > 0 ? Math.min(1, received / total) : 0 }),
  )
  try {
    const { path } = await p.download({ url: RELEASE + 'IglooEats.apk' })
    set({ status: 'installing', progress: 1 })
    await p.install({ path })
  } catch (e) {
    set({ status: 'error', error: friendly(e) })
  } finally {
    void sub.remove()
  }
}

/** Opens Android's "Install unknown apps" setting for Igloo Eats; the update continues when the user comes back. */
export async function allowInstalls(): Promise<void> {
  if (!isNative) return
  awaitingPermission = true
  await (await native()).plugin.openInstallSettings()
}

let awaitingPermission = false

function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/HTTP 404/.test(msg)) return 'The update was just being replaced by an even newer one. Try again in a minute.'
  if (/Unable to resolve host|UnknownHost|timeout|timed out|connect/i.test(msg)) return 'No connection right now. Try again when you are online.'
  return msg || 'The update could not be installed.'
}

export function openUpdateSheet() {
  set({ sheetOpen: true })
}

export function closeUpdateSheet() {
  const { status } = useUpdate.getState()
  set({ sheetOpen: false, ...(status === 'error' || status === 'permission' ? { status: 'available' as const, error: null } : {}) })
}

/** "Later": don't announce this build again (it stays in Settings). */
export function dismissUpdate() {
  const code = useUpdate.getState().latest?.versionCode
  if (code) {
    try {
      localStorage.setItem(DISMISSED_KEY, String(code))
    } catch {
      /* private mode */
    }
  }
  closeUpdateSheet()
}

function dismissedCode(): number {
  try {
    return Number(localStorage.getItem(DISMISSED_KEY)) || 0
  } catch {
    return 0
  }
}

/**
 * Starts background checks in the Android app: a few seconds after launch, and again when the app comes back to
 * the front after a while. `announce` is called once per new build (unless the user said "Later" to it).
 */
export function initUpdates(announce: (latest: ReleaseInfo) => void) {
  if (!isNative) return
  let announced = 0
  const run = async () => {
    const latest = await checkForUpdate({ quiet: true })
    if (latest && latest.versionCode !== announced && latest.versionCode !== dismissedCode()) {
      announced = latest.versionCode
      announce(latest)
    }
  }
  setTimeout(() => void run(), 4000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    // Back from Android's settings with installs now allowed: carry on with the update.
    if (awaitingPermission && useUpdate.getState().status === 'permission') {
      awaitingPermission = false
      void (async () => {
        const ok = await (await native()).plugin.canInstall().then((r) => r.value).catch(() => false)
        if (ok) void startUpdate()
      })()
      return
    }
    const { status, lastChecked } = useUpdate.getState()
    // Back from the installer without updating (a finished update restarts the app instead).
    if (status === 'installing') {
      set({ status: 'available' })
      return
    }
    if (status !== 'downloading' && Date.now() - lastChecked > RECHECK_MS) void run()
  })
}
