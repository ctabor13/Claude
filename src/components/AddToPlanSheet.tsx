import { motion } from 'motion/react'
import { useState } from 'react'
import type { MealSlot, Recipe } from '../types'
import { Sheet } from './Sheet'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { addDays, fmtMonthDay, fmtWeekday, fmtWeekdayLong, relativeDay, toKey } from '../lib/dates'
import { buzz } from '../lib/haptics'

export const SLOTS: { id: MealSlot; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snack' },
]

function defaultSlot(r: Recipe): MealSlot {
  if (r.course === 'breakfast') return 'breakfast'
  if (r.course === 'lunch') return 'lunch'
  if (r.course === 'snack' || r.course === 'dessert' || r.course === 'drink') return 'snack'
  return 'dinner'
}

/** Pick a day and meal for a recipe. `onAdded` runs once it is planned (before the sheet has gone). */
export function AddToPlanSheet({ open, onClose, recipe, servings, onAdded }: { open: boolean; onClose: () => void; recipe: Recipe; servings?: number; onAdded?: (entryId: string) => void }) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(new Date(), i))
  const [day, setDay] = useState(0)
  const [slot, setSlot] = useState<MealSlot>(() => defaultSlot(recipe))
  const addPlanEntry = useData((s) => s.addPlanEntry)
  const updatePlanEntry = useData((s) => s.updatePlanEntry)
  const removePlanEntry = useData((s) => s.removePlanEntry)

  const add = () => {
    const d = days[day]
    const id = addPlanEntry(toKey(d), slot, recipe.id)
    if (servings && servings !== recipe.servings) updatePlanEntry(id, { servings })
    buzz('success')
    onAdded?.(id)
    onClose()
    const rel = relativeDay(toKey(d))
    const when = rel ? rel.toLowerCase() : fmtWeekdayLong(d)
    toast({ text: `Planned for ${when}, ${slot}`, icon: 'calendar', action: { label: 'Undo', run: () => void removePlanEntry(id) } }, 5000)
  }

  return (
    <Sheet open={open} onClose={onClose} title="Add to plan">
      <div className="plan-days scroll-x">
        {days.map((d, i) => (
          <motion.button
            key={i}
            type="button"
            className={`plan-day ${i === day ? 'on' : ''}`}
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              buzz('selection')
              setDay(i)
            }}
          >
            <span>{i === 0 ? 'Today' : fmtWeekday(d)}</span>
            <b>{d.getDate()}</b>
          </motion.button>
        ))}
      </div>
      <p className="faint plan-sub">{fmtWeekdayLong(days[day])}, {fmtMonthDay(days[day])}</p>
      <div className="plan-slots">
        {SLOTS.map((s) => (
          <button key={s.id} type="button" className={`chip ${slot === s.id ? 'on' : ''}`} onClick={() => { buzz('selection'); setSlot(s.id) }}>
            {s.label}
          </button>
        ))}
      </div>
      <button type="button" className="btn btn-primary btn-block" onClick={add} style={{ marginTop: 20 }}>
        Add to {slot}
      </button>
    </Sheet>
  )
}
