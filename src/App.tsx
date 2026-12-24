import { AnimatePresence, MotionConfig, motion, useMotionValueEvent, useTransform } from 'motion/react'
import { useMotionClass } from './lib/motionPref'
import { memo, startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
import { Inbox } from './screens/Inbox'
import { ChatScreen } from './screens/Chat'
import { SharedRecipe } from './screens/SharedRecipe'
import { SharedCookbookRoute } from './screens/SharedCookbookEntry'
import { HouseholdRecipeRoute, ProfileRoute, ShowcaseRoute } from './screens/ProfileEntry'
import { DiscoverRoute } from './screens/DiscoverEntry'
import { ImportRoute } from './screens/ImportEntry'
import { ScanRoute } from './screens/ScanEntry'
import { FileImportRoute } from './screens/FileImportEntry'
import { initSocial } from './lib/cloud/social'
import { initLinks } from './lib/cloud/links'
import { initAccountKeys } from './lib/cloud/keys'
import { initPush } from './lib/cloud/push'
import { initHousehold } from './lib/cloud/household'
import { AddSheet } from './screens/AddSheet'
import { UpdateSheet } from './components/UpdateSheet'
import { TimerDock } from './components/TimerDock'
import { HelpHost } from './components/HelpDoors'
import { OrganizeHost } from './components/OrganizeDoors'
import { AccountsHost } from './components/Accounts'
import { HouseholdHost } from './components/Household'
import { setHapticsEnabled } from './lib/haptics'
import { setStatusBar } from './lib/platform'
import { coverLayer, layerShift, onIdle, registerLayer } from './lib/motion'

const TAB_ORDER: Tab[] = ['recipes', 'cookbooks', 'plan', 'groceries']

// Created once: App re-renders on every push, pop and tab change, and constant elements let React skip
// the (large) tab trees entirely. Each screen subscribes to the stores it needs.
const TAB_SCREENS: Record<Tab, ReactNode> = {
  recipes: <Library />,
  cookbooks: <Cookbooks />,
  plan: <Plan />,
  groceries: <Groceries />,
}
const TAB_BAR = <TabBar />
const TIMER_DOCK = <TimerDock />
const ADD_SHEET = <AddSheet />
const UPDATE_SHEET = <UpdateSheet />
const TOASTER = <Toaster />
// Cooking help (watch it made, techniques, ask): nothing until first used, then a lazy layer above the screens
const HELP = <HelpHost />
// Organize for me: the review sheet (lazy, from its first use) and the cookbook picker a "Filed in" toast opens
const ORGANIZE = <OrganizeHost />
// The accounts on this device: the switcher, "Who's cooking?", adding an account, the curtain over a switch
const ACCOUNTS = <AccountsHost />
// Households: starting one, inviting, answering an invitation, looking after it, leaving
const HOUSEHOLD = <HouseholdHost />

export default function App() {
  const ready = useData((s) => s.ready)
  const theme = useData((s) => s.settings.theme)
  const haptics = useData((s) => s.settings.haptics)
  const motionPref = useData((s) => s.settings.motion)
  const tab = useNav((s) => s.tab)
  const stack = useNav((s) => s.stack)

  useTheme(theme)
  useMotionClass(motionPref)
  useEffect(() => setHapticsEnabled(haptics), [haptics])
  // Sharing, comments and messages follow whoever is signed in (nothing loads when nobody is).
  useEffect(() => initSocial(), [])
  // Links sent from the web version: the phone imports them, the web hears when they're done.
  useEffect(() => initLinks(), [])
  // The Anthropic and YouTube keys stay with the account: a device signed in to it fills them in (the Echo can't paste).
  useEffect(() => initAccountKeys(), [])
  // Android notifications for messages, recipes and comments: taps open them; the phone registers while signed in.
  useEffect(() => initPush(), [])
  // A household's shared plan and list follow the person showing: their household, invitations, the others' recipes.
  useEffect(() => initHousehold(), [])

  // Keep visited tabs mounted so their scroll position and state survive tab switches. The others are
  // mounted quietly in idle time after start-up, so the first visit to a tab is as instant as the rest.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]))
  useEffect(() => {
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)))
  }, [tab])
  usePrewarmTabs(ready, visited, setVisited)
  // Once a day, a quiet copy of the recipes and cookbooks (Settings > Your data > Earlier copies).
  useEffect(() => {
    if (!ready) return
    return onIdle(() => {
      void import('./lib/safety').then((m) => m.dailySnapshot(useData.getState()))
    }, 6000)
  }, [ready])

  const [prevTab, setPrevTab] = useState(tab)
  const dir = TAB_ORDER.indexOf(tab) >= TAB_ORDER.indexOf(prevTab) ? 1 : -1
  useEffect(() => setPrevTab(tab), [tab])

  // The tab root slides a little to the left while a screen is pushed over it (parallax).
  const rootShift = layerShift(0)
  const rootTransform = useTransform(() => `translate3d(${rootShift.get()}px, 0, 0)`)
  // While it is displaced it is covered (scrim + screen above): its glass bars drop their blur, which
  // would otherwise be recomputed on every frame of the slide.
  const rootRef = useRef<HTMLDivElement>(null)
  useMotionValueEvent(rootShift, 'change', (v) => rootRef.current?.toggleAttribute('data-shifted', v !== 0))
  // The tab root is the layer under the first screen (lib/motion registerLayer: covered layers aren't drawn).
  useLayoutEffect(() => {
    registerLayer(0, rootRef.current)
    return () => registerLayer(0, null)
  }, [ready])
  // Nothing on top any more (the stack cleared at once): the tab root is always drawn.
  useEffect(() => {
    if (!stack.length) coverLayer(0, false)
  }, [stack.length])

  if (!ready) return <div className="app" />

  return (
    <MotionConfig reducedMotion={motionPref === 'full' ? 'never' : 'user'}>
      <div className="app">
        <motion.div ref={rootRef} className="root-layer" style={{ transform: rootTransform }}>
          <main className="tabs">
            {TAB_ORDER.filter((t) => visited.has(t)).map((t) => (
              <motion.section
                key={t}
                className="tab-pane"
                initial={false}
                animate={t === tab ? { opacity: 1, x: 0 } : { opacity: 0, x: dir * -14 }}
                transition={t === tab ? { opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] }, x: TAB_SPRING } : { opacity: { duration: 0.12 }, x: TAB_SPRING }}
                style={{
                  pointerEvents: t === tab ? 'auto' : 'none',
                  zIndex: t === tab ? 1 : 0,
                }}
                aria-hidden={t !== tab}
                inert={t !== tab}
              >
                {TAB_SCREENS[t]}
              </motion.section>
            ))}
          </main>
          {TAB_BAR}
        </motion.div>
        {TIMER_DOCK}
        <AnimatePresence>
          {stack.map((item, i) => (
            <Screen key={item.key} item={item} z={40 + i * 2} depth={i + 1} />
          ))}
        </AnimatePresence>
        {ADD_SHEET}
        {UPDATE_SHEET}
        {TOASTER}
        {HELP}
        {ORGANIZE}
        {ACCOUNTS}
        {HOUSEHOLD}
      </div>
    </MotionConfig>
  )
}

const TAB_SPRING = { type: 'spring', stiffness: 520, damping: 46 } as const

/** Mounts the tabs not yet visited, one per idle period, a moment after start-up. */
function usePrewarmTabs(ready: boolean, visited: Set<Tab>, setVisited: (fn: (v: Set<Tab>) => Set<Tab>) => void) {
  const next = TAB_ORDER.find((t) => !visited.has(t))
  useEffect(() => {
    if (!ready || !next) return
    let cancel = () => {}
    // Leave the first second to the launch animation and the user's first taps.
    const t = window.setTimeout(() => {
      cancel = onIdle(() => startTransition(() => setVisited((v) => (v.has(next) ? v : new Set(v).add(next)))), 2500)
    }, visited.size === 1 ? 1200 : 250)
    return () => {
      window.clearTimeout(t)
      cancel()
    }
  }, [ready, next, visited.size, setVisited])
}

// Memoised: pushing a screen must not re-render the screens already open underneath.
const Screen = memo(function Screen({ item, z, depth }: { item: StackItem; z: number; depth: number }) {
  const pop = useNav((s) => s.pop)
  const r = item.route
  let kind: ScreenKind = 'slide'
  let body: ReactNode = null
  let swipe = true
  switch (r.name) {
    case 'recipe':
      kind = r.origin ? 'morph' : 'slide'
      body = <RecipeDetail id={r.id} origin={r.origin} servings={r.servings} />
      break
    case 'cook':
      kind = 'up'
      swipe = false
      body = <CookMode id={r.id} servings={r.servings} system={r.system} />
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
    case 'inbox':
      body = <Inbox tab={r.tab} />
      break
    case 'chat':
      body = <ChatScreen uid={r.uid} />
      break
    case 'shared':
      body = <SharedRecipe id={r.id} />
      break
    case 'cookbookShare':
      body = <SharedCookbookRoute id={r.id} />
      break
    case 'profile':
      body = <ProfileRoute uid={r.uid} />
      break
    case 'showcase':
      // opened from a card on a profile: its photo flies in
      kind = r.origin ? 'morph' : 'slide'
      body = <ShowcaseRoute uid={r.uid} id={r.id} origin={r.origin} />
      break
    case 'householdRecipe':
      // a planned meal of another household member's: its photo flies in from the plan
      kind = r.origin ? 'morph' : 'slide'
      body = <HouseholdRecipeRoute hid={r.hid} id={r.id} origin={r.origin} />
      break
    case 'discover':
      body = <DiscoverRoute query={r.query} open={r.open} />
      break
    case 'import':
      // Links rise as a task; a recipe from the recipe browser materialises in place as the browser fades away.
      kind = r.from === 'browser' ? 'morph' : 'up'
      swipe = false
      body = <ImportRoute url={r.url} draft={r.draft} text={r.text} favicon={r.favicon} from={r.from} />
      break
    case 'scan':
      body = <ScanRoute pages={r.pages} />
      break
    case 'fileImport':
      body = <FileImportRoute inbox={r.inbox} />
      break
  }
  return (
    <StackScreen kind={kind} onBack={pop} swipe={swipe} z={z} depth={depth}>
      {body}
    </StackScreen>
  )
})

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
