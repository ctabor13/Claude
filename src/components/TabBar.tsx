import { motion } from 'motion/react'
import { BookMarked, CalendarDays, ChefHat, Plus, ShoppingBasket } from 'lucide-react'
import { useNav, type Tab } from '../store/nav'
import { useData } from '../store/data'
import { buzz } from '../lib/haptics'

const TABS: { id: Tab; label: string; Icon: typeof ChefHat }[] = [
  { id: 'recipes', label: 'Recipes', Icon: ChefHat },
  { id: 'cookbooks', label: 'Cookbooks', Icon: BookMarked },
  { id: 'plan', label: 'Plan', Icon: CalendarDays },
  { id: 'groceries', label: 'List', Icon: ShoppingBasket },
]

export function TabBar() {
  const tab = useNav((s) => s.tab)
  const setTab = useNav((s) => s.setTab)
  const setAddOpen = useNav((s) => s.setAddOpen)
  const listCount = useData((s) => s.groceries.filter((g) => !g.checked).length)

  const btn = (t: (typeof TABS)[number]) => {
    const on = tab === t.id
    return (
      <button
        key={t.id}
        type="button"
        className={`tab ${on ? 'on' : ''}`}
        aria-current={on ? 'page' : undefined}
        onClick={() => {
          if (!on) buzz('selection')
          setTab(t.id)
          if (on) document.querySelector<HTMLElement>(`[data-tab-scroll="${t.id}"]`)?.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      >
        <span className="tab-icon">
          {on && <motion.span layoutId="tab-pill" className="tab-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
          <t.Icon size={21} strokeWidth={on ? 2.3 : 1.9} />
          {t.id === 'groceries' && listCount > 0 && (
            <motion.span key={listCount} className="tab-badge" initial={{ scale: 0.4 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 15 }}>
              {listCount > 99 ? '99+' : listCount}
            </motion.span>
          )}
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
