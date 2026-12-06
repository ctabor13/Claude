// Getting a chosen picture onto the device, and keeping it as the recipe's photo.
//
// Cropping draws the picture onto a canvas, and a canvas can only be read back (to save it) when the picture's bytes
// were allowed to reach the page. In the app, fetchBlob downloads through native HTTP (no CORS), so every picture can
// be cropped. In a browser, fetch() works only where the server allows cross-origin reads (Wikimedia, Openverse's
// copies, some CDNs) or through the CORS proxy from Settings; otherwise the picture is still shown (an <img> needs no
// permission) and can be used as it is, by its address, like an imported recipe's photo on the web.
import { fetchImage } from '../platform'
import { withTimeout } from '../discover/search'
import { storeImage } from '../images'
import { OUTPUT_MAX_SIDE, outputSize, type Box, type Size } from './crop'

export interface LoadedPhoto {
  /** what to show: an object URL of the downloaded bytes, or the picture's own address when they couldn't be read */
  src: string
  /** its pixels can be read (cropping and saving on the device work) */
  readable: boolean
  /** the address it came from */
  url: string
  size: Size
  /** decoded, ready to draw */
  img: HTMLImageElement
  blob?: Blob
  /** frees the object URL */
  release(): void
}

export interface LoadOptions {
  native: boolean
  /** Settings' CORS proxy (web) */
  corsProxy?: string
  timeoutMs?: number
}

function withProxy(proxy: string, url: string): string {
  return proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : proxy + encodeURIComponent(url)
}

async function decode(src: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.decoding = 'async'
  // like the gallery's thumbnails: sites that refuse other sites' pages often serve a request that names none
  img.referrerPolicy = 'no-referrer'
  img.src = src
  await img.decode()
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty image')
  return img
}

async function fromBlob(blob: Blob, url: string): Promise<LoadedPhoto> {
  // A page instead of the picture (hotlink protection, a login wall): try the next address. Other types are tried.
  if (/^text\/|json|xml(?!.*svg)/i.test(blob.type)) throw new Error('not an image')
  const src = URL.createObjectURL(blob)
  try {
    const img = await decode(src)
    const small = await shrink(img)
    if (small) {
      URL.revokeObjectURL(src)
      return { src: small.src, readable: true, url, size: small.size, img: small.img, blob: small.blob, release: () => URL.revokeObjectURL(small.src) }
    }
    return { src, readable: true, url, size: { w: img.naturalWidth, h: img.naturalHeight }, img, blob, release: () => URL.revokeObjectURL(src) }
  } catch (e) {
    URL.revokeObjectURL(src)
    throw e
  }
}

/**
 * The longest side a picture is worked with. Web photos can be huge (a 6000 px camera original, a 1000 x 5000 recipe
 * pin): decoded whole they take a phone's graphics memory, and the stage can then show nothing or only part of them.
 * The kept photo is OUTPUT_MAX_SIDE (1600) at most, so this leaves room to zoom in and crop.
 */
export const WORK_MAX_SIDE = 2000

/** A smaller copy of a picture bigger than WORK_MAX_SIDE; null when it's already small enough (or can't be redrawn). */
async function shrink(img: HTMLImageElement): Promise<{ src: string; img: HTMLImageElement; blob: Blob; size: Size } | null> {
  const long = Math.max(img.naturalWidth, img.naturalHeight)
  if (long <= WORK_MAX_SIDE) return null
  try {
    const k = WORK_MAX_SIDE / long
    const w = Math.max(1, Math.round(img.naturalWidth * k))
    const h = Math.max(1, Math.round(img.naturalHeight * k))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await toBlob(canvas, 0.92)
    const src = URL.createObjectURL(blob)
    const small = await decode(src)
    return { src, img: small, blob, size: { w: small.naturalWidth, h: small.naturalHeight } }
  } catch {
    return null
  }
}

async function webBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: 'omit', mode: 'cors' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.blob()
}

/**
 * Downloads the first of `urls` that works (the full picture, then its fallbacks) so it can be cropped. In a browser,
 * when none can be read, shows the first that loads as it is (readable: false). Rejects when none loads at all.
 */
export async function loadPhoto(urls: string[], opts: LoadOptions): Promise<LoadedPhoto> {
  const list = [...new Set(urls.filter(Boolean))]
  const ms = opts.timeoutMs ?? 20_000
  for (const url of list) {
    try {
      const local = url.startsWith('blob:') || url.startsWith('data:')
      // Native: the ways image hosts allow (as their own page, with no page, as a desktop browser).
      const blob = await withTimeout(local ? webBlob(url) : opts.native ? fetchImage(url) : webBlob(url), ms)
      return await fromBlob(blob, url)
    } catch {
      /* next way */
    }
    const proxy = opts.corsProxy?.trim()
    if (!opts.native && proxy && /^https?:/.test(url)) {
      try {
        return await fromBlob(await withTimeout(webBlob(withProxy(proxy, url)), ms), url)
      } catch {
        /* next address */
      }
    }
  }
  if (!opts.native) {
    for (const url of list) {
      try {
        const img = await withTimeout(decode(url), ms)
        return { src: url, readable: false, url, size: { w: img.naturalWidth, h: img.naturalHeight }, img, release: () => {} }
      } catch {
        /* next address */
      }
    }
  }
  throw new Error('That photo couldn’t be loaded.')
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality))
}

/**
 * Draws the part of the picture inside the frame at up to OUTPUT_MAX_SIDE pixels and keeps it the way every recipe
 * photo is kept (lib/images storeImage: a JPEG on the device, "img:<id>", synced as one photo document).
 */
export async function storeCrop(img: CanvasImageSource, rect: Box): Promise<{ ref: string; color: string }> {
  const out = outputSize(rect)
  const canvas = document.createElement('canvas')
  canvas.width = out.w
  canvas.height = out.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, out.w, out.h)
  const blob = await toBlob(canvas, 0.94)
  return storeImage(blob, OUTPUT_MAX_SIDE)
}

/** A downloaded picture kept whole, the same way. */
export async function storeWhole(blob: Blob): Promise<{ ref: string; color: string }> {
  return storeImage(blob, OUTPUT_MAX_SIDE)
}
