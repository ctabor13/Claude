// The bar that takes the tab bar's place while recipes are being selected in the library: how many, select all,
// done, and what to do with them (delete with one undo, add to a cookbook, plan one per day, add to the list).
import { AnimatePresence, motion } from 'motion/react'
import { BookPlus, CalendarPlus, CheckCheck, ShoppingBasket, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ID } from '../types'
import { useData } from '../store/data'
import { useSelection } from '../store/selection'
import { toast } from '../store/toast'
import { BatchCookbookSheet, BatchPlanSheet } from './BatchSheets'
import { onBackButton } from '../lib/platform'
import { buzz } from '../lib/haptics'
import { useReduceMotion } from '../lib/motionPref'
import './SelectionBar.css'

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** `all`: the recipes "Select all" picks (what the list is showing right now). */
export function SelectionBar({ all }: { all: ID[] }) {
  const active = useSelection((s) => s.active)
  const ids = useSelection((s) => s.ids)
  const clear = useSelection((s) => s.clear)
  const setAll = useSelection((s) => s.setAll)
  const [sheet, setSheet] = useState<null | 'cookbook' | 'plan'>(null)
  const reduce = useReduceMotion()

  // Android back ends select mode before it does anything else; so does leaving the screen.
  useEffect(() => {
    if (!active) return
    document.documentElement.classList.add('selecting')
    const off = onBackButton(() => {
      useSelection.getState().clear()
      return true
    })
    return () => {
      off()
      document.documentElement.classList.remove('selecting')
    }
  }, [active])
  useEffect(() => () => useSelection.getState().clear(), [])

  // Recipes deleted elsewhere (another device) drop out of the selection.
  const recipes = useData((s) => s.recipes)
  const live = ids.filter((id) => recipes[id])
  const n = live.length
  const everything = n > 0 && all.length > 0 && all.every((id) => live.includes(id))

  const remove = () => {
    if (!n) return
    const undo = useData.getState().deleteRecipes(live)
    buzz('warning')
    clear()
    toast({ text: `Deleted ${plural(n, 'recipe')}`, icon: 'trash', action: { label: 'Undo', run: undo } }, 6000)
  }

  const toList = () => {
    if (!n) return
    const touched = useData.getState().addRecipesToGroceries(live)
    buzz('success')
    clear()
    toast({ text: touched ? `Added ${plural(n, 'recipe')} to your list` : 'Those recipes have no ingredients yet', icon: 'cart' })
  }

  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 38 }

  return (
    <>
      <AnimatePresence>
        {active && (
          <motion.div
            className="selbar"
            role="toolbar"
            aria-label="Selected recipes"
            initial={{ y: 120, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 120, opacity: 0 }}
            transition={spring}
          >
            <div className="selbar-top">
              <button type="button" className="selbar-x" aria-label="Done selecting" onClick={() => { buzz('selection'); clear() }}>
                <X size={20} strokeWidth={2.4} />
              </button>
              <div className="selbar-count" aria-live="polite">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.b key={n} initial={{ y: reduce ? 0 : 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: reduce ? 0 : -10, opacity: 0 }} transition={{ duration: 0.16 }}>
                    {n}
                  </motion.b>
                </AnimatePresence>
                <span>{n === 1 ? 'recipe selected' : 'recipes selected'}</span>
              </div>
              <button
                type="button"
                className="selbar-all"
                onClick={() => {
                  buzz('selection')
                  if (everything) useSelection.setState({ ids: [] })
                  else setAll(all)
                }}
              >
                <CheckCheck size={17} strokeWidth={2.4} />
                {everything ? 'None' : 'All'}
              </button>
            </div>
            <div className="selbar-actions">
              <Action icon={<BookPlus size={20} />} label="Cookbook" disabled={!n} onClick={() => setSheet('cookbook')} />
              <Action icon={<CalendarPlus size={20} />} label="Plan" disabled={!n} onClick={() => setSheet('plan')} />
              <Action icon={<ShoppingBasket size={20} />} label="List" disabled={!n} onClick={toList} />
              <Action icon={<Trash2 size={20} />} label="Delete" danger disabled={!n} onClick={remove} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <BatchCookbookSheet open={sheet === 'cookbook'} onClose={() => setSheet(null)} ids={live} onDone={clear} />
      <BatchPlanSheet open={sheet === 'plan'} onClose={() => setSheet(null)} ids={live} onDone={clear} />
    </>
  )
}

function Action({ icon, label, onClick, disabled, danger }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <motion.button
      type="button"
      className={`selbar-act${danger ? ' danger' : ''}`}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.92 }}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <span className="selbar-act-icon">{icon}</span>
      <span>{label}</span>
    </motion.button>
  )
}
