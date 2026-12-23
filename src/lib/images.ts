// Recipe images: resolves the different `Recipe.image` forms to a displayable URL,
// and stores user photos (downscaled JPEG blobs) separately from recipe JSON.
import { useEffect, useState } from 'react'
import { coverUrl } from '../data/covers'
import { load, remove, save } from './persist'
import { uid } from './id'
import { isPinned, whenPinsReady } from './photoPins'

const objectUrls = new Map<string, string>()

export function resolveImageSync(image?: string | null): string | undefined {
  if (!image) return undefined
  if (image.startsWith('cover:')) return coverUrl(image.slice(6))
  if (image.startsWith('img:')) return objectUrls.get(image)
  // The app is served over https, where plain-http pictures are blocked.
  if (image.startsWith('http://')) return 'https://' + image.slice(7)
  return image
}

async function resolveStored(image: string): Promise<string | undefined> {
  const hit = objectUrls.get(image)
  if (hit) return hit
  const v = await load<Blob | string>('image:' + image.slice(4))
  if (!v) return undefined
  const url = typeof v === 'string' ? v : URL.createObjectURL(v)
  objectUrls.set(image, url)
  return url
}

/**
 * A photo's address for showing. `thumb` asks for the small copy (THUMB_SIDE) of a photo kept on the device: cards,
 * rows and lists use it, so a screen full of recipes doesn't hold dozens of full-size photos in the phone's graphics
 * memory. The small copy is made once (when the photo is kept, or the first time it's shown) and kept beside it.
 */
export function useImageUrl(image?: string | null, opts: { thumb?: boolean } = {}): string | undefined {
  const thumb = !!opts.thumb && !!image?.startsWith('img:')
  const [url, setUrl] = useState(() => (thumb ? thumbUrls.get(image!) : resolveImageSync(image)))
  useEffect(() => {
    let live = true
    if (thumb) {
      const hit = thumbUrls.get(image!)
      setUrl(hit)
      if (!hit) void resolveThumb(image!).then((u) => live && setUrl(u))
      return () => {
        live = false
      }
    }
    const sync = resolveImageSync(image)
    setUrl(sync)
    if (!sync && image?.startsWith('img:')) {
      void resolveStored(image).then((u) => live && setUrl(u))
    }
    return () => {
      live = false
    }
  }, [image, thumb])
  return url
}

/** The longest side of the small copy of a kept photo (cards are at most ~250 px wide at 2.6x). */
export const THUMB_SIDE = 640
const thumbUrls = new Map<string, string>()
let thumbQueue: Promise<unknown> = Promise.resolve()

/** The small copy's address, making it the first time (one at a time, so a screenful doesn't decode all at once). */
async function resolveThumb(image: string): Promise<string | undefined> {
  const hit = thumbUrls.get(image)
  if (hit) return hit
  const id = image.slice(4)
  const stored = await load<Blob | string>('image:' + id + ':t').catch(() => undefined)
  if (stored) {
    const url = typeof stored === 'string' ? stored : URL.createObjectURL(stored)
    thumbUrls.set(image, url)
    return url
  }
  const job = thumbQueue.then(async () => {
    const again = thumbUrls.get(image)
    if (again) return again
    const full = await load<Blob | string>('image:' + id).catch(() => undefined)
    if (!full) return undefined
    try {
      const blob = typeof full === 'string' ? await (await fetch(full)).blob() : full
      const small = await shrinkBlob(blob, THUMB_SIDE)
      if (!small) {
        // Already small: the photo itself is the small copy.
        const url = await resolveStored(image)
        if (url) thumbUrls.set(image, url)
        return url
      }
      await save('image:' + id + ':t', small).catch(() => {})
      const url = URL.createObjectURL(small)
      thumbUrls.set(image, url)
      return url
    } catch {
      return resolveStored(image)
    }
  })
  thumbQueue = job.catch(() => {})
  return job
}

/** A JPEG no longer than `side` on its longest side; null when the picture is that small already. */
async function shrinkBlob(blob: Blob, side: number): Promise<Blob | null> {
  const bitmap = await loadBitmap(blob)
  const long = Math.max(bitmap.width, bitmap.height)
  if (long <= side * 1.15) {
    if ('close' in bitmap) bitmap.close()
    return null
  }
  const k = side / long
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * k)
  canvas.height = Math.round(bitmap.height * k)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  if ('close' in bitmap) bitmap.close()
  return new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', 0.84))
}

/** Downscale a picked/fetched image and store it; returns the "img:<id>" reference and its dominant colour. */
export async function storeImage(file: Blob, maxSide = 1400): Promise<{ ref: string; color: string }> {
  const bitmap = await loadBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, w, h)
  const color = averageColor(ctx, w, h)
  const blob: Blob = await new Promise((res) =>
    canvas.toBlob((b) => res(b ?? file), 'image/jpeg', 0.84),
  )
  const id = uid()
  // Blobs need IndexedDB; other backends get a data URL.
  let value: Blob | string = blob
  try {
    value = blob
    await save('image:' + id, value)
  } catch {
    value = canvas.toDataURL('image/jpeg', 0.8)
    await save('image:' + id, value)
  }
  const ref = 'img:' + id
  objectUrls.set(ref, URL.createObjectURL(blob))
  // The small copy for cards, made now while the picture is decoded anyway.
  try {
    if (Math.max(w, h) > THUMB_SIDE * 1.15) {
      const k = THUMB_SIDE / Math.max(w, h)
      const small = document.createElement('canvas')
      small.width = Math.round(w * k)
      small.height = Math.round(h * k)
      const sctx = small.getContext('2d')!
      sctx.imageSmoothingQuality = 'high'
      sctx.drawImage(canvas, 0, 0, small.width, small.height)
      const t: Blob | null = await new Promise((res) => small.toBlob((b) => res(b), 'image/jpeg', 0.84))
      if (t) {
        await save('image:' + id + ':t', t)
        thumbUrls.set(ref, URL.createObjectURL(t))
      }
    }
  } catch {
    /* made the first time it's shown instead */
  }
  return { ref, color }
}

export async function deleteImage(image?: string | null) {
  if (!image?.startsWith('img:')) return
  // Another account's recipes on this device may use the same photo (lib/photoPins): then it stays.
  await whenPinsReady()
  if (isPinned(image)) return
  const u = objectUrls.get(image)
  if (u) URL.revokeObjectURL(u)
  objectUrls.delete(image)
  const t = thumbUrls.get(image)
  if (t && t !== u) URL.revokeObjectURL(t)
  thumbUrls.delete(image)
  await remove('image:' + image.slice(4))
  await remove('image:' + image.slice(4) + ':t')
}

async function loadBitmap(file: Blob): Promise<HTMLImageElement | ImageBitmap> {
  try {
    return await createImageBitmap(file)
  } catch {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  }
}

function averageColor(ctx: CanvasRenderingContext2D, w: number, h: number): string {
  try {
    const d = ctx.getImageData(0, 0, w, h).data
    let r = 0, g = 0, b = 0, n = 0
    const step = Math.max(4, Math.floor(d.length / 4 / 2000)) * 4
    for (let i = 0; i < d.length; i += step) {
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++
    }
    const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0')
    return `#${hex(r)}${hex(g)}${hex(b)}`
  } catch {
    return '#c9b8a6'
  }
}
