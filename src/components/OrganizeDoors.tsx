// The doors into "Organize for me", kept small because they ship with the Cookbooks and Recipes tabs. The review
// sheet itself (OrganizeSheet.tsx, with the engine's batch code and Claude) loads on first use.
//   <OrganizeHost>    mounted once by App: the review sheet once asked for, and the one-recipe cookbook picker that a
//                     "Filed in Weeknight" toast's Change opens
//   <OrganizeBanner>  "23 recipes aren't in a cookbook yet. Sort them for me", while any recipe is in none
//   <OrganizeButton>  "Organize for me", beside Index / Arrange on the Cookbooks tab
//   <TickCount>       a number that counts up when filed recipes land in its cookbook
import { animate } from 'motion/react'
import { Sparkles, WandSparkles } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { nav } from '../store/nav'
import { closeOrganize, openOrganize, preloadOrganize, useOrganize, useUnfiledCount, type OrganizeFrom } from '../lib/organize/store'
import { reduceMotionNow } from '../lib/motionPref'
import { buzz } from '../lib/haptics'
import { CookbookPickerSheet } from './CookbookPickerSheet'
import { OnDemand } from './Sheet'
import './OrganizeDoors.css'

let Layer = makeLazy()
function makeLazy() {
  return lazy(
    (): Promise<{ default: ComponentType }> =>
      import('./OrganizeSheet').catch(() => {
        Layer = makeLazy()
        return { default: Unavailable }
      }),
  )
}

function Unavailable() {
  useEffect(() => {
    toast({ text: 'Organizing couldn’t load. Check your connection.', icon: 'info' })
    closeOrganize()
    useOrganize.setState({ used: false })
  }, [])
  return null
}

/** Mounted once (App). */
export function OrganizeHost() {
  const used = useOrganize((s) => s.used)
  const change = useOrganize((s) => s.change)
  const recipe = useData((s) => (change ? s.recipes[change] : undefined))
  // Keep the last recipe while the picker slides away.
  const last = useRef(recipe)
  if (recipe) last.current = recipe
  // (Closed with every cookbook unticked, the picker files it back into its best guess.)
  const close = () => useOrganize.setState({ change: null })
  return (
    <>
      {used && (
        <Suspense fallback={null}>
          <Layer />
        </Suspense>
      )}
      <OnDemand open={!!change}>
        {last.current && (
          <CookbookPickerSheet
            open={!!change && !!recipe}
            onClose={close}
            recipe={last.current}
            onOpenRecipe={() => {
              const id = change
              close()
              if (id) nav.openRecipe(id)
            }}
          />
        )}
      </OnDemand>
    </>
  )
}

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** Shown while any recipe is in no cookbook: a gentle nudge that opens the review for them. */
export function OrganizeBanner({ from }: { from: OrganizeFrom }) {
  const n = useUnfiledCount()
  if (!n) return null
  return (
    <div className="screen-pad orgb-wrap">
      <div className="orgb glass-panel" role="status">
        <span className="orgb-icon" aria-hidden>
          <Sparkles size={18} strokeWidth={2.3} />
        </span>
        <p className="orgb-text">
          <b>{plural(n, 'recipe')}</b> {n === 1 ? 'isn’t' : 'aren’t'} in a cookbook yet.
        </p>
        <button
          type="button"
          className="btn btn-primary orgb-go"
          onPointerDown={() => void preloadOrganize()}
          onClick={() => {
            buzz('light')
            openOrganize({ from })
          }}
        >
          Sort them for me
        </button>
      </div>
    </div>
  )
}

/** "Organize for me" in a section title. */
export function OrganizeButton({ from = 'cookbooks' }: { from?: OrganizeFrom }) {
  return (
    <button
      type="button"
      className="link orgb-link"
      onPointerDown={() => void preloadOrganize()}
      onClick={() => {
        buzz('light')
        openOrganize({ from })
      }}
    >
      <WandSparkles size={15} strokeWidth={2.4} /> Organize for me
    </button>
  )
}

/**
 * A count that ticks up to its new value when recipes are filed into it (at the moment their flight lands, see
 * useOrganize.landAt); any other change shows at once, as does everything with reduced motion.
 */
export function TickCount({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [shown] = useState(value)
  const prev = useRef(value)
  useLayoutEffect(() => {
    const el = ref.current
    const from = prev.current
    prev.current = value
    if (!el || from === value) return
    const wait = useOrganize.getState().landAt - Date.now()
    if (value < from || wait < -400 || reduceMotionNow()) {
      el.textContent = String(value)
      return
    }
    el.textContent = String(from)
    const run = animate(from, value, {
      delay: Math.max(0, wait) / 1000,
      duration: Math.min(0.9, 0.35 + (value - from) * 0.04),
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => {
        el.textContent = String(Math.round(v))
      },
    })
    return () => run.stop()
  }, [value])
  return <span ref={ref}>{shown}</span>
}
