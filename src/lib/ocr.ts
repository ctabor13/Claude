// On-device text recognition (ML Kit, Latin script) for reading recipe photos without AI. Android only.
// Loaded on demand by imageImport.ts; the plugin's JavaScript is imported only when a page is actually read.
//
// ML Kit reads an image from a file on the device, not from bytes, so every page needs a local path:
//  - pages from the document scanner already have one (the scanner saves them to the app's cache; scanner.ts
//    remembers it with rememberPath);
//  - other images (picked from the gallery, shared in, rendered from a PDF) are written to the cache first, through a
//    small native helper, `ShareIntent.writeTempImage({ data }) -> { path }`, when the app has it. Without it they
//    can't be read on the device (OcrNoFileError) and only AI can read them.
import { ImageReadError } from './imageImport'
import { isNative } from './platform'
import { devStub } from './nativeStub'
import type { OcrResult } from './ocrLayout'

const paths = new WeakMap<Blob, string>()

/** Remembers where an image lives on the device (a file:// or content:// URI), for text recognition. */
export function rememberPath(image: Blob, path: string) {
  paths.set(image, path)
}

/** The image has no file on the device and none could be written. */
export class OcrNoFileError extends Error {}

/** True where pages can be read on the device. */
export function deviceOcrAvailable(): boolean {
  return isNative || !!devStub()?.ocr
}

type CapGlobal = { PluginHeaders?: { name: string; methods?: { name: string }[] }[] }

/** Whether the native app has the helper that saves an image to its cache. */
export function canWriteTempImages(): boolean {
  if (devStub()?.ocr) return true
  try {
    const headers = (globalThis as { Capacitor?: CapGlobal }).Capacitor?.PluginHeaders ?? []
    return headers.some((p) => p.name === 'ShareIntent' && p.methods?.some((m) => m.name === 'writeTempImage'))
  } catch {
    return false
  }
}

/** Whether this image can be read on the device as it is (it has a file, or one can be written). */
export function hasDeviceFile(image: Blob): boolean {
  return paths.has(image) || canWriteTempImages()
}

interface TempWriter {
  writeTempImage(opts: { data: string; type: string }): Promise<{ path: string }>
}

async function writeTemp(image: Blob): Promise<string | null> {
  if (!isNative || !canWriteTempImages()) return null
  try {
    const { registerPlugin } = await import('@capacitor/core')
    const plugin = registerPlugin<TempWriter>('ShareIntent')
    const jpeg = await downscale(image, 2400)
    const { path } = await plugin.writeTempImage({ data: await base64(jpeg), type: jpeg.type || 'image/jpeg' })
    if (!path) return null
    paths.set(image, path)
    return path
  } catch {
    return null
  }
}

/** Reads the text on one image. Rejects with OcrNoFileError when the image can't be handed to the recognizer. */
export async function recognize(image: Blob, index: number): Promise<OcrResult> {
  const stub = devStub()
  if (stub?.ocr) return stub.ocr(image, index)
  const path = paths.get(image) ?? (await writeTemp(image))
  if (!path) throw new OcrNoFileError('no file')
  const { TextRecognition, Script } = await import('@capacitor-mlkit/text-recognition')
  // The recognizer comes from Google Play services: the first time, its model may still be downloading, and ML Kit
  // answers "waiting for the module to be downloaded". Wait for it (about a minute at most), then say so clearly.
  for (let attempt = 0; ; attempt++) {
    try {
      return await TextRecognition.processImage({ path, script: Script.Latin })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!/download|waiting|unavailable|not (yet )?available/i.test(msg)) throw e
      if (attempt >= 20) {
        throw new ImageReadError('Your phone is still getting its text reader ready (first time only). Try again in a minute.', 'failed')
      }
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
}

/** A smaller JPEG (text stays sharp at 2400px), so less goes over the native bridge. */
async function downscale(blob: Blob, maxSide: number): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(blob)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && blob.type === 'image/jpeg') return blob
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? blob), 'image/jpeg', 0.9))
  } catch {
    return blob
  }
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
