// The doors into "Find a photo", kept small because they ship with the recipe and editor screens: the finder itself
// (PhotoFinderSheet.tsx + PhotoCropper.tsx + lib/photoSearch) loads the first time it opens.
//   <PhotoFinder>       the lazy gallery (mode 'find') or the cropper on the recipe's own photo (mode 'adjust')
//   <FindPhotoButton>   the glass pill over an empty hero
//   <PhotoActions>      "Find a photo on the web" and "Adjust" under the editor's cover
// lib/photoFinder.ts has the rest: applyRecipePhoto (with Undo), canAdjust, preloadPhotoFinder.
import { Crop, Search } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { canAdjust, loadPhotoFinder, preloadPhotoFinder, type PickedPhoto } from '../lib/photoFinder'
import './PhotoFinder.css'

export interface PhotoFinderProps {
  open: boolean
  /** 'find': the gallery of photos from the web; 'adjust': frame the recipe's current photo again */
  mode: 'find' | 'adjust'
  /** what to search for, and the photo it has now */
  recipe: { title: string; cuisine?: string | null; sourceUrl?: string | null; image?: string | null }
  /** where the chosen photo settles: the recipe's hero, the editor's cover */
  target: () => HTMLElement | null
  /** a photo was chosen (and stored): put it on the recipe */
  onPick: (p: PickedPhoto) => void
  onClose: () => void
}

let Finder = makeLazy()
function makeLazy() {
  return lazy<ComponentType<PhotoFinderProps>>(() =>
    loadPhotoFinder().catch(() => {
      // A web build offline, or replaced by a new release: say so, and fetch again next time.
      Finder = makeLazy()
      return { default: Unavailable }
    }),
  )
}

function Unavailable({ open, onClose }: PhotoFinderProps) {
  useEffect(() => {
    if (!open) return
    toast({ text: 'Photo search couldn’t load. Check your connection.', icon: 'info' })
    onClose()
  }, [open, onClose])
  return null
}

/** Built the first time it opens, then kept (so it can animate closed, and keeps its results for next time). */
export function PhotoFinder(props: PhotoFinderProps) {
  const [seen, setSeen] = useState(props.open)
  if (props.open && !seen) setSeen(true)
  const [Screen] = useState(() => Finder)
  if (!seen) return null
  return (
    <Suspense fallback={null}>
      <Screen {...props} />
    </Suspense>
  )
}

/** The pill over a hero without a photo. */
export function FindPhotoButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="pfx-find"
      onPointerDown={preloadPhotoFinder}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <Search size={18} strokeWidth={2.5} />
      Find a photo
    </button>
  )
}

/** Under the editor's cover: find one on the web, or frame the current one again. */
export function PhotoActions({ image, onFind, onAdjust }: { image?: string | null; onFind: () => void; onAdjust: () => void }) {
  return (
    <div className="pfx-actions">
      <button
        type="button"
        className="pfx-chip"
        onPointerDown={preloadPhotoFinder}
        onClick={() => {
          buzz('light')
          onFind()
        }}
      >
        <Search size={16} strokeWidth={2.5} />
        {image ? 'Find another on the web' : 'Find a photo on the web'}
      </button>
      {canAdjust(image) && (
        <button
          type="button"
          className="pfx-chip"
          onPointerDown={preloadPhotoFinder}
          onClick={() => {
            buzz('light')
            onAdjust()
          }}
        >
          <Crop size={16} strokeWidth={2.5} />
          Adjust
        </button>
      )}
    </div>
  )
}
