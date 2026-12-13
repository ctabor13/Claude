// A cookbook someone sent, as a volume: the same glass slab as on your shelf, in its colour, with a few of its recipes
// in its window. Used by the chat card, the inbox, a profile's "Between you" and the cookbook's own page.
import type { CSSProperties } from 'react'
import { VolumeFace } from '../Volume'
import { safeCover } from '../../lib/cloud/social'
import './CookbookShare.css'

/** The volume of a cookbook that travelled: `covers` are its pictures (shares' thumbnails or a card's covers). */
export function CookbookVolume({ book, covers, count, label = 'Cookbook', className = '', style, sheen }: {
  book: { id: string; name: string; color: string | null; icon: string | null }
  covers: (string | null | undefined)[]
  count: number
  label?: string
  className?: string
  style?: CSSProperties
  sheen?: number
}) {
  const recipes = covers
    .map(safeCover)
    .filter((c): c is string => !!c)
    .slice(0, 3)
    .map((image, i) => ({ id: `c${i}`, image, imageColor: undefined }))
  return (
    <div className={`cbx cbx-vol ${className}`} style={style}>
      <VolumeFace
        book={{ id: 'shared:' + book.id, name: book.name, color: book.color ?? '#9d7fff', icon: book.icon ?? 'BookOpen' }}
        recipes={recipes}
        count={count}
        label={label}
        sheen={sheen}
        sheenX="-12%"
      />
    </div>
  )
}
