// Recipe photos in the cloud, without Firebase Storage (which needs the paid plan): each photo is one Firestore
// document, users/{uid}/images/{imgId} = { data: <base64 JPEG>, type, w, h, updatedAt, syncedAt }, downscaled to
// about 1000px on the long side so it stays well under Firestore's 1 MiB document limit.
// On the device photos stay where lib/images.ts keeps them: "image:<id>" in persist (a Blob, or a data URL when
// IndexedDB is unavailable).
import { load, save, storageKind } from '../persist'
import { deleteImage } from '../images'
import { CloudError } from './errors'

export const PHOTO_MAX_SIDE = 1000
/** base64 characters; ~675 KB of JPEG, leaving room for the other fields under 1 MiB */
export const PHOTO_MAX_CHARS = 900_000

export interface CloudPhoto {
  data: string
  type: string
  w: number
  h: number
}

/** How the sync engine reads and writes photos on the device. */
export interface PhotoIO {
  read(id: string): Promise<Blob | string | undefined>
  write(id: string, photo: CloudPhoto): Promise<void>
  remove(id: string): Promise<void>
}

export const devicePhotos: PhotoIO = {
  read: (id) => load<Blob | string>('image:' + id),
  async write(id, photo) {
    // Same forms lib/images.ts stores: a Blob where IndexedDB works, else a data URL.
    const value = (await storageKind()) === 'idb' ? base64ToBlob(photo.data, photo.type) : `data:${photo.type};base64,${photo.data}`
    await save('image:' + id, value)
  },
  remove: (id) => deleteImage('img:' + id),
}

export function base64ToBlob(b64: string, type = 'image/jpeg'): Blob {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type })
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function fromStored(v: Blob | string): Blob {
  if (typeof v !== 'string') return v
  const m = /^data:([^;,]*);base64,(.*)$/s.exec(v)
  if (!m) throw new CloudError('That photo can’t be read.', 'invalid-argument')
  return base64ToBlob(m[2], m[1] || 'image/jpeg')
}

/** Tries a few sizes and qualities until the JPEG fits. Null where there is no canvas (tests, workers). */
async function downscale(blob: Blob): Promise<CloudPhoto | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
  const bmp = await createImageBitmap(blob)
  try {
    const steps: [number, number][] = [[PHOTO_MAX_SIDE, 0.82], [PHOTO_MAX_SIDE, 0.7], [820, 0.66], [640, 0.6]]
    for (const [side, quality] of steps) {
      const scale = Math.min(1, side / Math.max(bmp.width, bmp.height))
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bmp, 0, 0, w, h)
      const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality))
      if (!out) return null
      const data = await blobToBase64(out)
      if (data.length <= PHOTO_MAX_CHARS) return { data, type: 'image/jpeg', w, h }
    }
    return null
  } finally {
    bmp.close?.()
  }
}

/** A stored photo, ready to be a Firestore document. Throws a CloudError if it can't be made small enough. */
export async function encodePhoto(stored: Blob | string): Promise<CloudPhoto> {
  const blob = fromStored(stored)
  try {
    const small = await downscale(blob)
    if (small) return small
  } catch {
    /* not decodable here: send the stored bytes if they fit */
  }
  const data = await blobToBase64(blob)
  if (data.length > PHOTO_MAX_CHARS) throw new CloudError('That photo is too big to sync.', 'invalid-argument')
  return { data, type: blob.type || 'image/jpeg', w: 0, h: 0 }
}
