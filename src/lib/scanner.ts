// The Google ML Kit document scanner (Google Play services, Android only): finds the page edges, flattens and cleans up
// each page, and scans several pages in one go. It needs no camera permission: the camera UI is Google's.
//
// Its code and models are a Play services module downloaded on demand. prepareScanner() checks for it and starts the
// download when it's missing; useScanner holds the state (with download progress) for the screen to show.
//
// Scanned pages come back as JPEG files in the app's cache. They are read into Blobs for the screen, and their paths
// are remembered so on-device text recognition can read the same files.
import { create } from 'zustand'
import { platformName } from './platform'
import { devStub } from './nativeStub'
import { rememberPath } from './ocr'

export type ScannerStatus =
  | { s: 'idle' }
  | { s: 'checking' }
  | { s: 'ready' }
  /** the Play services module is downloading; progress 0..1 when known */
  | { s: 'installing'; progress: number | null }
  | { s: 'failed' }
  | { s: 'unsupported' }

export const useScanner = create<{ status: ScannerStatus }>()(() => ({ status: { s: 'idle' } }))
const setStatus = (status: ScannerStatus) => useScanner.setState({ status })

/** True where the document scanner can run (the Android app). */
export function scannerSupported(): boolean {
  return platformName === 'android' || !!devStub()?.scan
}

// GoogleDocumentScannerModuleInstallState
const CANCELED = 3
const COMPLETED = 4
const FAILED = 5

let preparing: Promise<boolean> | null = null

/** Makes sure the scanner module is installed (downloading it if needed). Resolves to whether it is ready. */
export function prepareScanner(): Promise<boolean> {
  if (useScanner.getState().status.s === 'ready') return Promise.resolve(true)
  return (preparing ??= prepare().finally(() => {
    preparing = null
  }))
}

async function prepare(): Promise<boolean> {
  const stub = devStub()
  if (stub?.scan) return stub.scannerReady === false ? stubInstall(stub.installSteps ?? [40, 100], stub.installStepMs ?? 700) : ready()
  if (platformName !== 'android') {
    setStatus({ s: 'unsupported' })
    return false
  }
  setStatus({ s: 'checking' })
  let plugin: typeof import('@capacitor-mlkit/document-scanner')
  try {
    plugin = await import('@capacitor-mlkit/document-scanner')
  } catch {
    setStatus({ s: 'failed' })
    return false
  }
  const { DocumentScanner } = plugin
  try {
    const { available } = await DocumentScanner.isGoogleDocumentScannerModuleAvailable()
    if (available) return ready()
  } catch {
    // Play services couldn't say (an old version): try installing, which fails if it can't.
  }

  setStatus({ s: 'installing', progress: null })
  return new Promise<boolean>((resolve) => {
    let settled = false
    let remove: (() => void) | null = null
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      remove?.()
      if (ok) ready()
      else setStatus({ s: 'failed' })
      resolve(ok)
    }
    void (async () => {
      try {
        const handle = await DocumentScanner.addListener('googleDocumentScannerModuleInstallProgress', (e) => {
          if (e.state === COMPLETED) done(true)
          else if (e.state === FAILED || e.state === CANCELED) done(false)
          else if (!settled) setStatus({ s: 'installing', progress: typeof e.progress === 'number' ? Math.max(0, Math.min(1, e.progress / 100)) : null })
        })
        remove = () => void handle.remove()
        if (settled) remove()
        await DocumentScanner.installGoogleDocumentScannerModule()
      } catch (e) {
        done(/already installed/i.test(e instanceof Error ? e.message : String(e)))
      }
    })()
  })
}

function ready() {
  setStatus({ s: 'ready' })
  return true
}

function stubInstall(steps: (number | 'fail')[], ms: number): Promise<boolean> {
  setStatus({ s: 'installing', progress: null })
  return new Promise((resolve) => {
    let i = 0
    const tick = () => {
      const step = steps[i++]
      if (step === 'fail') {
        setStatus({ s: 'failed' })
        resolve(false)
      } else if (step === undefined || step >= 100) {
        resolve(ready())
      } else {
        setStatus({ s: 'installing', progress: step / 100 })
        setTimeout(tick, ms)
      }
    }
    setTimeout(tick, ms)
  })
}

/** The person backed out of the scanner. */
export class ScanCancelled extends Error {}

/**
 * Opens the scanner for up to `pageLimit` pages (it can also import from the gallery). Resolves to the pages in the
 * order they were scanned. Rejects with ScanCancelled when the person backs out, or an Error when it can't run.
 */
export async function scanPages(pageLimit: number): Promise<Blob[]> {
  const stub = devStub()
  if (stub?.scan) {
    const pages = await stub.scan({ pageLimit })
    pages.forEach((p, i) => rememberPath(p, `stub://page-${i}`))
    return pages
  }
  const { DocumentScanner } = await import('@capacitor-mlkit/document-scanner')
  let uris: string[]
  try {
    const result = await DocumentScanner.scanDocument({
      galleryImportAllowed: true,
      pageLimit: Math.max(1, Math.min(pageLimit, 20)),
      resultFormats: 'JPEG',
      scannerMode: 'FULL',
    })
    uris = result.scannedImages ?? []
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (/cancel|result code: 0\b/i.test(msg)) throw new ScanCancelled(msg)
    throw e
  }
  return pagesFromUris(uris)
}

/** Reads scanned page files into Blobs, remembering their paths. Also used for a scan that finished while the app was away. */
export async function pagesFromUris(uris: string[]): Promise<Blob[]> {
  const { Capacitor } = await import('@capacitor/core')
  const out: Blob[] = []
  for (const uri of uris) {
    try {
      const res = await fetch(Capacitor.convertFileSrc(uri))
      if (!res.ok) continue
      const blob = await res.blob()
      const page = blob.type ? blob : new Blob([blob], { type: 'image/jpeg' })
      rememberPath(page, uri)
      out.push(page)
    } catch {
      /* a page that can't be read is left out */
    }
  }
  return out
}
