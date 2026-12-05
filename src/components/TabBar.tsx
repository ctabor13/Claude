import { motion } from 'motion/react'
import { BookMarked, CalendarDays, ChefHat, Plus, ShoppingBasket } from 'lucide-react'
import { useNav, type Tab } from '../store/nav'
import { useData } from '../store/data'
import { useState } from 'react'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'

const TABS: { id: Tab; label: string; Icon: typeof ChefHat }[] = [
  { id: 'recipes', label: 'Recipes', Icon: ChefHat },
  { id: 'cookbooks', label: 'Cookbooks', Icon: BookMarked },
  { id: 'plan', label: 'Plan', Icon: CalendarDays },
  { id: 'groceries', label: 'List', Icon: ShoppingBasket },
]

/** Icons pop when chosen, never at launch: the first tap arms it. */
let tapped = false

export function TabBar() {
  const tab = useNav((s) => s.tab)
  const setTab = useNav((s) => s.setTab)
  const setAddOpen = useNav((s) => s.setAddOpen)

  const btn = (t: (typeof TABS)[number]) => {
    const on = tab === t.id
    return (
      <button
        key={t.id}
        type="button"
        className={`tab ${on ? 'on' : ''} ${on && tapped ? 'pop' : ''}`}
        data-tab={t.id}
        aria-current={on ? 'page' : undefined}
        onClick={() => {
          tapped = true
          if (!on) buzz('selection')
          setTab(t.id)
          if (on) document.querySelector<HTMLElement>(`[data-tab-scroll="${t.id}"]`)?.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      >
        <span className="tab-icon">
          {on && <motion.span layoutId="tab-pill" className="tab-pill" transition={spring.pill} />}
          {/* keyed so the pop animation restarts on the newly chosen icon */}
          <t.Icon key={on ? 'on' : 'off'} size={21} strokeWidth={on ? 2.3 : 1.9} />
          {t.id === 'groceries' && <ListBadge />}
        </span>
        <span className="tab-label">{t.label}</span>
      </button>
    )
  }

  return (
    <>
      <div className="tabbar-fade" aria-hidden="true" />
      <nav className="tabbar" aria-label="Main">
        {btn(TABS[0])}
        {btn(TABS[1])}
        <motion.button
          type="button"
          className="tab-add"
          aria-label="Add a recipe"
          whileTap={{ scale: 0.86, rotate: 90 }}
          transition={{ type: 'spring', stiffness: 500, damping: 20 }}
          onClick={() => {
            buzz('medium')
            setAddOpen(true)
          }}
        >
          <Plus size={28} strokeWidth={2.6} />
        </motion.button>
        {btn(TABS[2])}
        {btn(TABS[3])}
      </nav>
    </>
  )
}

/**
 * The shopping-list count. Its own subscriber, so ticking an item re-renders only this badge, not the
 * tab bar (whose sliding pill would otherwise re-measure the layout on every tick). Pops on change.
 */
function ListBadge() {
  const n = useData((s) => s.groceries.filter((g) => !g.checked).length)
  const [first] = useState(n)
  if (n <= 0) return null
  return (
    <span key={n} className={`tab-badge ${n !== first ? 'pop' : ''}`}>
      {n > 99 ? '99+' : n}
    </span>
  )
}
