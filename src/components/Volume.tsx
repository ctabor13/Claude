// A cookbook as a volume: a glass slab in its colour with a lit spine, a holographic strip of its recipes and an
// etched icon. The shelf (screens/Cookbooks.tsx) floats them; a cookbook a friend sent (screens/SharedCookbook.tsx,
// the chat and inbox cards, the send sheet) shows as the same volume. Styles: .vol in screens/Cookbooks.css.
import { motion, type MotionValue } from 'motion/react'
import { Heart, LibraryBig } from 'lucide-react'
import { useMemo, type CSSProperties } from 'react'
import type { Collection, Recipe } from '../types'
import { RecipeImage } from './RecipeImage'
import { CollectionIcon } from './CollectionIcon'
import { TickCount } from './OrganizeDoors'
import '../screens/Cookbooks.css'

export interface Book {
  id: string
  name: string
  /** the volume's colour (hex): tints its glass, spine and glow */
  color: string
  icon?: string
  smart?: boolean
  collection?: Collection
}

// Fixed hexes (not theme vars) because they also tint glass via color-mix: heart pink and the brand violet.
export const FAVORITES: Book = { id: 'favorites', name: 'Favourites', color: '#ff8fc8', icon: 'Heart', smart: true }
export const ALL: Book = { id: 'all', name: 'All recipes', color: '#9d7fff', icon: 'BookOpen', smart: true }

export function bookOf(c: Collection): Book {
  return { id: c.id, name: c.name, color: c.color, icon: c.icon, collection: c }
}

/** Readable icon colour on a solid hex chip: dark ink on light colours (gold, mustard), white otherwise. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const lum = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return lum > 0.3 ? '#16121f' : '#fff'
}

/** CSS custom property carrying a volume's colour into its subtree. */
export const tint = (color: string) => ({ '--c': color }) as CSSProperties

export function BookIcon({ book, size = 20, strokeWidth = 2 }: { book: Pick<Book, 'id' | 'icon'>; size?: number; strokeWidth?: number }) {
  if (book.id === 'all') return <LibraryBig size={size} strokeWidth={strokeWidth} />
  if (book.id === 'favorites') return <Heart size={size} strokeWidth={strokeWidth} fill="currentColor" />
  return <CollectionIcon name={book.icon} size={size} strokeWidth={strokeWidth} />
}

/** What a volume shows of a recipe: its picture (a recipe of mine, or a recipe someone sent as a share). */
export type VolumeRecipe = Pick<Recipe, 'id' | 'image' | 'imageColor'>

export function VolumeFace({ book, recipes, label, sheen, sheenX, count }: {
  book: Pick<Book, 'id' | 'name' | 'color' | 'icon'>
  recipes: VolumeRecipe[]
  label: string
  /** 0..1, how much holographic sheen (the focused volume gets it); 'scroll' when the shelf's CSS animates it */
  sheen?: MotionValue<number> | number | 'scroll'
  sheenX?: MotionValue<string> | string
  /** how many recipes it says it holds, when not all of them are in `recipes` (a cookbook still arriving) */
  count?: number
}) {
  const picks = useMemo(() => recipes.filter((r) => r.image).slice(0, 3), [recipes])
  const n = picks.length
  const total = count ?? recipes.length
  return (
    <div className="vol" style={tint(book.color)}>
      <span className="vol-spine" />
      <div className="vol-window">
        {n > 0 ? (
          <div className={`vol-strip n${n}`}>
            {picks.map((r) => (
              <div key={r.id} className="vol-thumb">
                <RecipeImage image={r.image} color={r.imageColor} />
              </div>
            ))}
          </div>
        ) : (
          <div className="vol-window-empty">
            <BookIcon book={book} size={30} strokeWidth={1.5} />
          </div>
        )}
        <span className="vol-scan" />
      </div>
      <span className="vol-icon">
        <BookIcon book={book} size={15} strokeWidth={2.4} />
      </span>
      <div className="vol-meta">
        <span className="vol-no">{label}</span>
        <b className="vol-name">{book.name}</b>
        <span className="vol-count">
          <TickCount value={total} /> {total === 1 ? 'recipe' : 'recipes'}
        </span>
      </div>
      {sheen === 'scroll' ? (
        <span className="vol-sheen" />
      ) : sheen !== undefined ? (
        <motion.span className="vol-sheen" style={{ opacity: sheen, x: sheenX ?? '0%' }} />
      ) : null}
    </div>
  )
}
