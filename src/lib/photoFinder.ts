// What the recipe screens need from "Find a photo" without loading it (components/PhotoFinder.tsx is the door, the
// finder itself loads on first use): preloading it, which photos can be framed again, and putting a picked photo on
// a saved recipe with Undo.
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { buzz } from './haptics'
import { deleteImage } from './images'

export interface PickedPhoto {
  /** "img:<id>" (kept on the device, synced like any photo) or, in a browser that couldn't read it, its address */
  image: string
  imageColor?: string
}

export const loadPhotoFinder = () => import('../components/PhotoFinderSheet')

/** Starts loading the finder's code, so it opens without a pause. Safe to call often. */
export function preloadPhotoFinder() {
  void loadPhotoFinder().catch(() => {})
}

/** Whether a photo can be framed again: one kept on the device, or a web address. */
export function canAdjust(image?: string | null): boolean {
  return !!image && (image.startsWith('img:') || /^https?:\/\//.test(image))
}

/** Forgets a stored photo nothing uses any more. */
function forget(image: string | null | undefined) {
  if (!image?.startsWith('img:')) return
  if (Object.values(useData.getState().recipes).some((r) => r.image === image)) return
  void deleteImage(image)
}

/** How long Undo is offered, and so how long the replaced photo is kept. */
const UNDO_MS = 6000

/**
 * Puts a chosen photo on a saved recipe. Undo puts the old one back. The old one is deleted from the device once Undo
 * is no longer offered (unless another recipe uses it); sync then removes it from the account as it does any photo
 * nothing uses.
 */
export function applyRecipePhoto(id: string, p: PickedPhoto) {
  const { recipes, updateRecipe } = useData.getState()
  const r = recipes[id]
  if (!r) return
  const old = { image: r.image ?? null, imageColor: r.imageColor }
  updateRecipe(id, { image: p.image, imageColor: p.imageColor })
  let undone = false
  toast(
    {
      text: old.image ? 'Photo changed' : 'Photo added',
      icon: 'check',
      action: {
        label: 'Undo',
        run: () => {
          undone = true
          buzz('selection')
          useData.getState().updateRecipe(id, old)
          forget(p.image)
        },
      },
    },
    UNDO_MS,
  )
  if (old.image !== p.image) {
    window.setTimeout(() => {
      if (!undone) forget(old.image)
    }, UNDO_MS + 2000)
  }
}
