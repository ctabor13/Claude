// A test seam for the Android-only plugins (document scanner, text recognition) in the browser dev server: screenshots
// and manual testing set `window.__iglooNativeStub` before the app loads. Only read in dev builds
// (`import.meta.env.DEV`), so production bundles drop it.
import type { OcrResult } from './ocrLayout'

export interface NativeStub {
  /** Pretends the document scanner is there: resolves to the scanned pages, or rejects (e.g. 'cancelled'). */
  scan?: (opts: { pageLimit: number }) => Promise<Blob[]>
  /** false: the scanner's Google Play module still has to be downloaded (see installSteps). Default true. */
  scannerReady?: boolean
  /** Install progress (percent) emitted one by one, `installStepMs` apart; 'fail' ends the install with an error. */
  installSteps?: (number | 'fail')[]
  installStepMs?: number
  /** Pretends on-device text recognition is there. */
  ocr?: (image: Blob, index: number) => Promise<OcrResult>
}

export function devStub(): NativeStub | null {
  if (!import.meta.env.DEV) return null
  return (globalThis as { __iglooNativeStub?: NativeStub }).__iglooNativeStub ?? null
}
