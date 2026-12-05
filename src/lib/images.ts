// Recipe images: resolves the different `Recipe.image` forms to a displayable URL,
// and stores user photos (downscaled JPEG blobs) separately from recipe JSON.
import { useEffect, useState } from 'react'
import { coverUrl } from '../data/covers'
import { load, remove, save } from './persist'
import { uid } from './id'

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

export function useImageUrl(image?: string | null): string | undefined {
  const [url, setUrl] = useState(() => resolveImageSync(image))
  useEffect(() => {
    let live = true
    const sync = resolveImageSync(image)
    setUrl(sync)
    if (!sync && image?.startsWith('img:')) {
      void resolveStored(image).then((u) => live && setUrl(u))
    }
    return () => {
      live = false
    }
  }, [image])
  return url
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
  return { ref, color }
}

export async function deleteImage(image?: string | null) {
  if (!image?.startsWith('img:')) return
  const u = objectUrls.get(image)
  if (u) URL.revokeObjectURL(u)
  objectUrls.delete(image)
  await remove('image:' + image.slice(4))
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
