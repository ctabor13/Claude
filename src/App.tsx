import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { useData } from './store/data'
import { useNav, type StackItem, type Tab } from './store/nav'
import { TabBar } from './components/TabBar'
import { Toaster } from './components/Toaster'
import { StackScreen, type ScreenKind } from './components/StackScreen'
import { Library } from './screens/Library'
import { RecipeDetail } from './screens/RecipeDetail'
import { Cookbooks, CollectionScreen } from './screens/Cookbooks'
import { Plan } from './screens/Plan'
import { Groceries } from './screens/Groceries'
import { CookMode } from './screens/CookMode'
import { Editor } from './screens/Editor'
import { SettingsScreen } from './screens/Settings'
import { AddSheet } from './screens/AddSheet'
import { TimerDock } from './components/TimerDock'
import { setHapticsEnabled } from './lib/haptics'
import { setStatusBar } from './lib/platform'

const TAB_ORDER: Tab[] = ['recipes', 'cookbooks', 'plan', 'groceries']

const TAB_SCREENS: Record<Tab, () => ReactNode> = {
  recipes: () => <Library />,
  cookbooks: () => <Cookbooks />,
  plan: () => <Plan />,
  groceries: () => <Groceries />,
}

export default function App() {
  const ready = useData((s) => s.ready)
  const theme = useData((s) => s.settings.theme)
  const haptics = useData((s) => s.settings.haptics)
  const tab = useNav((s) => s.tab)
  const stack = useNav((s) => s.stack)

  useTheme(theme)
  useEffect(() => setHapticsEnabled(haptics), [haptics])

  // Keep visited tabs mounted so their scroll position and state survive tab switches.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]))
  useEffect(() => {
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)))
  }, [tab])

  const [prevTab, setPrevTab] = useState(tab)
  const dir = TAB_ORDER.indexOf(tab) >= TAB_ORDER.indexOf(prevTab) ? 1 : -1
  useEffect(() => setPrevTab(tab), [tab])

  if (!ready) return <div className="app" />

  return (
    <MotionConfig reducedMotion="user">
      <div className="app">
        <main className="tabs">
          {TAB_ORDER.filter((t) => visited.has(t)).map((t) => (
            <motion.section
              key={t}
              className="tab-pane"
              initial={false}
              animate={t === tab ? { opacity: 1, x: 0, scale: 1 } : { opacity: 0, x: dir * -24, scale: 0.995 }}
              transition={{ type: 'spring', stiffness: 500, damping: 42 }}
              style={{
                pointerEvents: t === tab ? 'auto' : 'none',
                zIndex: t === tab ? 1 : 0,
              }}
              aria-hidden={t !== tab}
              inert={t !== tab}
            >
              {TAB_SCREENS[t]()}
            </motion.section>
          ))}
        </main>
        <TabBar />
        <TimerDock />
        <AnimatePresence>
          {stack.map((item, i) => (
            <Screen key={item.key} item={item} z={40 + i * 2} />
          ))}
        </AnimatePresence>
        <AddSheet />
        <Toaster />
      </div>
    </MotionConfig>
  )
}

function Screen({ item, z }: { item: StackItem; z: number }) {
  const pop = useNav((s) => s.pop)
  const r = item.route
  let kind: ScreenKind = 'slide'
  let body: ReactNode = null
  let swipe = true
  switch (r.name) {
    case 'recipe':
      kind = r.origin ? 'morph' : 'slide'
      body = <RecipeDetail id={r.id} origin={r.origin} />
      break
    case 'cook':
      kind = 'up'
      swipe = false
      body = <CookMode id={r.id} servings={r.servings} />
      break
    case 'edit':
      kind = 'up'
      swipe = false
      body = <Editor id={r.id} draft={r.draft} />
      break
    case 'collection':
      body = <CollectionScreen id={r.id} />
      break
    case 'settings':
      body = <SettingsScreen />
      break
  }
  return (
    <StackScreen kind={kind} onBack={pop} swipe={swipe} z={z}>
      {body}
    </StackScreen>
  )
}

function useTheme(theme: 'system' | 'light' | 'dark') {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      const bg = dark ? '#0b0a12' : '#f4f2fa'
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
      setStatusBar(dark ? 'dark' : 'light', bg)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])
}
