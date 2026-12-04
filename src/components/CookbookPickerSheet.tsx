import { motion } from 'motion/react'
import { Check, Plus } from 'lucide-react'
import { useState } from 'react'
import type { Recipe } from '../types'
import { Sheet } from './Sheet'
import { useData } from '../store/data'
import { CollectionIcon, COLLECTION_COLORS } from './CollectionIcon'
import { buzz } from '../lib/haptics'

/** Toggle which cookbooks a recipe belongs to; create one inline. */
export function CookbookPickerSheet({ open, onClose, recipe }: { open: boolean; onClose: () => void; recipe: Recipe }) {
  const collections = useData((s) => s.collections)
  const setRecipeCollections = useData((s) => s.setRecipeCollections)
  const addCollection = useData((s) => s.addCollection)
  const [name, setName] = useState('')
  const list = Object.values(collections).sort((a, b) => a.order - b.order)

  const toggle = (id: string) => {
    buzz('selection')
    const has = recipe.collectionIds.includes(id)
    setRecipeCollections(recipe.id, has ? recipe.collectionIds.filter((c) => c !== id) : [...recipe.collectionIds, id])
  }

  const create = () => {
    const n = name.trim()
    if (!n) return
    const id = addCollection(n, COLLECTION_COLORS[list.length % COLLECTION_COLORS.length], 'BookOpen')
    setRecipeCollections(recipe.id, [...recipe.collectionIds, id])
    setName('')
    buzz('success')
  }

  return (
    <Sheet open={open} onClose={onClose} title="Save to cookbook">
      <div className="cb-pick">
        {list.map((c) => {
          const on = recipe.collectionIds.includes(c.id)
          return (
            <motion.button key={c.id} type="button" className={`cb-pick-row ${on ? 'on' : ''}`} onClick={() => toggle(c.id)} whileTap={{ scale: 0.98 }}>
              <span className="cb-pick-icon" style={{ background: c.color }}>
                <CollectionIcon name={c.icon} size={18} />
              </span>
              <span className="cb-pick-name">{c.name}</span>
              <span className="cb-pick-check">
                {on && (
                  <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 20 }} style={{ display: 'grid' }}>
                    <Check size={16} strokeWidth={3} />
                  </motion.span>
                )}
              </span>
            </motion.button>
          )
        })}
      </div>
      <form
        className="field"
        style={{ marginTop: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <Plus size={18} />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New cookbook" enterKeyHint="done" />
        {name.trim() && (
          <button type="submit" className="btn btn-ghost" style={{ minHeight: 36, padding: '0 6px', color: 'var(--accent)' }}>
            Create
          </button>
        )}
      </form>
    </Sheet>
  )
}
