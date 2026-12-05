// Sheets for acting on several recipes at once (the library's select mode): put them all in a cookbook, or plan them
// one per day from a chosen day. Same look as the single-recipe CookbookPickerSheet and AddToPlanSheet.
import { motion } from 'motion/react'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { ID, MealSlot } from '../types'
import { Sheet } from './Sheet'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { CollectionIcon, COLLECTION_COLORS } from './CollectionIcon'
import { SLOTS } from './AddToPlanSheet'
import { addDays, fmtMonthDay, fmtWeekday, fmtWeekdayLong, toKey } from '../lib/dates'
import { buzz } from '../lib/haptics'

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** Puts every selected recipe in the cookbook you tap (or a new one). */
export function BatchCookbookSheet({ open, onClose, ids, onDone }: { open: boolean; onClose: () => void; ids: ID[]; onDone: () => void }) {
  const collections = useData((s) => s.collections)
  const addCollection = useData((s) => s.addCollection)
  const addRecipesToCollection = useData((s) => s.addRecipesToCollection)
  const [name, setName] = useState('')
  const list = Object.values(collections).sort((a, b) => a.order - b.order)

  const put = (collectionId: ID, cookbook: string) => {
    const added = addRecipesToCollection(ids, collectionId)
    buzz('success')
    onClose()
    onDone()
    toast({
      text: added ? `Added ${plural(added, 'recipe')} to ${cookbook}` : `Already in ${cookbook}`,
      icon: 'check',
    })
  }

  const create = () => {
    const n = name.trim()
    if (!n) return
    const id = addCollection(n, COLLECTION_COLORS[list.length % COLLECTION_COLORS.length], 'BookOpen')
    setName('')
    put(id, n)
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Add ${plural(ids.length, 'recipe')} to a cookbook`}>
      <div className="cb-pick">
        {list.map((c) => (
          <motion.button key={c.id} type="button" className="cb-pick-row" onClick={() => put(c.id, c.name)} whileTap={{ scale: 0.98 }}>
            <span className="cb-pick-icon" style={{ background: c.color }}>
              <CollectionIcon name={c.icon} size={18} />
            </span>
            <span className="cb-pick-name">{c.name}</span>
          </motion.button>
        ))}
      </div>
      <form
        className="field"
        style={{ marginTop: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New cookbook" enterKeyHint="done" />
        <button type="submit" className="btn btn-soft" disabled={!name.trim()} aria-label="Create cookbook and add">
          <Plus size={18} />
        </button>
      </form>
    </Sheet>
  )
}

/** Plans the selected recipes one per day, starting on the day you pick, at the meal you pick. */
export function BatchPlanSheet({ open, onClose, ids, onDone }: { open: boolean; onClose: () => void; ids: ID[]; onDone: () => void }) {
  const recipes = useData((s) => s.recipes)
  const addPlanEntry = useData((s) => s.addPlanEntry)
  const removePlanEntry = useData((s) => s.removePlanEntry)
  const days = Array.from({ length: 14 }, (_, i) => addDays(new Date(), i))
  const [day, setDay] = useState(0)
  const [slot, setSlot] = useState<MealSlot>('dinner')
  const chosen = ids.map((id) => recipes[id]).filter(Boolean)

  const plan = () => {
    const added = chosen.map((r, i) => addPlanEntry(toKey(addDays(days[day], i)), slot, r.id))
    buzz('success')
    onClose()
    onDone()
    toast({
      text: `Planned ${plural(added.length, slot, slot === 'lunch' ? 'lunches' : slot + 's')} from ${day === 0 ? 'today' : fmtWeekdayLong(days[day])}`,
      icon: 'calendar',
      action: { label: 'Undo', run: () => added.forEach((id) => removePlanEntry(id)) },
    })
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Plan ${plural(chosen.length, 'recipe')}`}>
      <p className="faint plan-sub" style={{ marginTop: 0 }}>One a day, starting</p>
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
      <div className="plan-slots">
        {SLOTS.map((s) => (
          <button key={s.id} type="button" className={`chip ${slot === s.id ? 'on' : ''}`} onClick={() => { buzz('selection'); setSlot(s.id) }}>
            {s.label}
          </button>
        ))}
      </div>
      <ol className="batch-plan-list">
        {chosen.map((r, i) => {
          const d = addDays(days[day], i)
          return (
            <li key={r.id}>
              <span className="batch-plan-day">
                {i + day === 0 ? 'Today' : fmtWeekday(d)} <b>{fmtMonthDay(d)}</b>
              </span>
              <span className="batch-plan-title">{r.title}</span>
            </li>
          )
        })}
      </ol>
      <button type="button" className="btn btn-primary btn-block" onClick={plan} style={{ marginTop: 18 }}>
        Plan {plural(chosen.length, slot, slot === 'lunch' ? 'lunches' : slot + 's')}
      </button>
    </Sheet>
  )
}
