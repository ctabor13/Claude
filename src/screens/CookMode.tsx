// Cook mode: one step per page, swiped like cards. Dark, big type, hands-busy friendly.
import {
  AnimatePresence, animate, motion, useMotionValue, useTransform,
  type MotionValue, type PanInfo,
} from 'motion/react'
import { useReduceMotion } from '../lib/motionPref'
import { BellRing, Check, ChefHat, ChevronLeft, ChevronRight, CookingPot, ListChecks, Pause, Pencil, Play, Utensils, X } from 'lucide-react'
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import type { Ingredient, Recipe, UnitSystem } from '../types'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { fmtClock, remainingMs, stopAlarm, useTimers, type KitchenTimer } from '../store/timers'
import { OnDemand, Sheet } from '../components/Sheet'
import { Stars } from '../components/Stars'
import { TimerRing, sortTimers, timerFraction, useTick } from '../components/TimerDock'
import { StepText } from './RecipeDetail'
import { formatIngredient, ingredientsInStep } from '../lib/parse'
import { keepAwake, setStatusBar } from '../lib/platform'
import { buzz } from '../lib/haptics'
import { noteSuffix } from '../lib/format'
import { useWide } from '../lib/useWide'
import { ExplainButton, HelpButton, WatchButton } from '../components/HelpDoors'
import { setCookStep, useHelp } from '../lib/help/store'
import { EatSheet } from '../components/nutrition/NutritionDoors'
import { perServing, useNutritionPrefs } from '../lib/nutrition'
import './CookMode.css'

/** Status-bar colour while cook mode is open (matches the violet-black ground). */
const COOK_BG = '#0b0a12'
const pageSpring = { type: 'spring', stiffness: 380, damping: 40, mass: 0.85 } as const
const pop = { type: 'spring', stiffness: 520, damping: 34 } as const

/** Where the user was, per recipe, for this session. */
const memory = new Map<string, { step: number; checked: string[] }>()
/** The swipe hint nudge plays once per session. */
let hinted = false

export function CookMode({ id, servings, system }: { id: string; servings?: number; system?: UnitSystem }) {
  const recipe = useData((s) => s.recipes[id])
  // Keep the last known recipe while the screen animates out (e.g. after a delete elsewhere).
  const last = useRef(recipe)
  if (recipe) last.current = recipe
  const r = recipe ?? last.current
  useCookChrome()
  if (!r) return <div className="cook cook-theme" />
  if (r.steps.length === 0) return <NoSteps r={r} />
  return <Cook r={r} servings={servings} system={system} />
}

/** Screen stays on (if enabled) and the system bars go dark while cook mode is open. */
function useCookChrome() {
  const wantAwake = useData((s) => s.settings.keepAwake)
  useEffect(() => {
    if (!wantAwake) return
    void keepAwake(true)
    return () => void keepAwake(false)
  }, [wantAwake])
  useEffect(() => {
    setStatusBar('dark', COOK_BG)
    return () => {
      const root = document.documentElement
      const dark = root.dataset.theme !== 'light'
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim() || (dark ? '#0b0a12' : '#f4f2fa')
      setStatusBar(dark ? 'dark' : 'light', bg)
    }
  }, [])
}

function Cook({ r, servings, system }: { r: Recipe; servings?: number; system?: UnitSystem }) {
  const defaultUnits = useData((s) => s.settings.units)
  // The units picked on the recipe page carry over, like its servings.
  const units = system ?? defaultUnits
  const reduce = useReduceMotion()
  const n = r.steps.length
  const pages = n + 1 // steps + the finale
  const serv = servings || r.servings || 1
  const factor = r.servings ? serv / r.servings : 1

  const [index, setIndex] = useState(() => Math.min(memory.get(r.id)?.step ?? 0, n - 1))
  const [checked, setChecked] = useState<Set<string>>(() => new Set(memory.get(r.id)?.checked ?? []))
  const [drawer, setDrawer] = useState(false)
  const [eat, setEat] = useState(false)
  // "I ate this" at the end, when the recipe has calories and they're shown
  const canEat = useNutritionPrefs().calories && !!perServing(r)
  const [flash, setFlash] = useState<{ side: 'prev' | 'next'; key: number } | null>(null)
  const final = index === n
  // A wide screen (a kitchen display) keeps the ingredients on screen beside the steps, lighting up the ones the
  // current step uses, instead of in a drawer.
  const wide = useWide()
  const usedNow = useMemo(() => {
    const step = r.steps[index]
    if (!wide || !step) return new Set<string>()
    try {
      return new Set(ingredientsInStep(step.text, r.ingredients).map((k: number) => r.ingredients[k]?.id).filter(Boolean) as string[])
    } catch {
      return new Set<string>()
    }
  }, [wide, index, r.steps, r.ingredients])

  // Remember progress for this session; a finished cook starts fresh next time.
  useEffect(() => {
    if (index >= n) memory.delete(r.id)
    else memory.set(r.id, { step: index, checked: [...checked] })
  }, [index, checked, n, r.id])
  // Cooking help's questions know the step you're on.
  useEffect(() => setCookStep(r.id, Math.min(index, n - 1)), [index, n, r.id])

  // Track geometry: one page per viewport width.
  const viewport = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(() => Math.min(window.innerWidth, 560))
  const wRef = useRef(w)
  const indexRef = useRef(index)
  const x = useMotionValue(-index * w)
  const dragged = useRef(false)

  useLayoutEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => {
      const cw = el.clientWidth
      if (!cw || cw === wRef.current) return
      wRef.current = cw
      setW(cw)
      x.jump(-indexRef.current * cw)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [x])

  const goTo = useCallback(
    (i: number, velocity = 0) => {
      const next = Math.max(0, Math.min(pages - 1, i))
      if (next !== indexRef.current) {
        indexRef.current = next
        // the page's own spring starts this frame; React catches up without blocking it
        startTransition(() => setIndex(next))
        buzz(next === pages - 1 ? 'success' : 'selection')
      }
      animate(x, -next * wRef.current, reduce ? { duration: 0.2, ease: [0.22, 1, 0.36, 1] } : { ...pageSpring, velocity })
    },
    [pages, reduce, x],
  )

  // Teach the swipe once: a little nudge that shows the next card's edge.
  useEffect(() => {
    if (hinted || reduce || index !== 0) return
    const t = setTimeout(async () => {
      if (dragged.current || indexRef.current !== 0) return
      hinted = true
      await animate(x, -54, { type: 'spring', stiffness: 260, damping: 18 })
      if (!dragged.current && indexRef.current === 0) animate(x, 0, { type: 'spring', stiffness: 300, damping: 20 })
    }, 750)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const cw = wRef.current
    // Project where a flick would carry the page, so quick swipes count and a flick back cancels.
    const projected = info.offset.x + info.velocity.x * 0.2
    let next = indexRef.current
    if (projected < -cw * 0.22) next += 1
    else if (projected > cw * 0.22) next -= 1
    goTo(next, info.velocity.x)
  }

  // Tap zones: right quarter = next, left quarter = previous.
  const onTap = (e: MouseEvent<HTMLDivElement>) => {
    if (dragged.current) return
    if ((e.target as HTMLElement).closest('button, a, input, textarea, label, [role="button"], [role="radiogroup"]')) return
    const el = viewport.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const rel = (e.clientX - rect.left) / rect.width
    const cur = indexRef.current
    if (rel >= 0.75 && cur < pages - 1) {
      goTo(cur + 1)
      setFlash({ side: 'next', key: Date.now() })
    } else if (rel <= 0.25 && cur > 0) {
      goTo(cur - 1)
      setFlash({ side: 'prev', key: Date.now() })
    }
  }

  // Arrow keys (when cook mode is on top and the drawer is closed).
  const drawerRef = useRef(drawer)
  useEffect(() => {
    drawerRef.current = drawer
  }, [drawer])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (drawerRef.current || useHelp.getState().open || e.altKey || e.metaKey || e.ctrlKey) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, [contenteditable="true"]')) return
      if (useNav.getState().stack.at(-1)?.route.name !== 'cook') return
      // Space and Enter turn the page too, unless a button has the focus (then they press it).
      const onButton = !!t?.closest?.('button, a, [role="button"]')
      if (e.key === 'ArrowRight' || ((e.key === ' ' || e.key === 'Enter') && !onButton)) {
        e.preventDefault()
        goTo(indexRef.current + 1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goTo(indexRef.current - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goTo])

  const toggleIng = (iid: string) => {
    buzz('selection')
    setChecked((s) => {
      const next = new Set(s)
      if (next.has(iid)) next.delete(iid)
      else next.add(iid)
      return next
    })
  }

  const markCooked = () => {
    useData.getState().markCooked(r.id)
    buzz('success')
    memory.delete(r.id)
    toast({ text: 'Nice. Logged as cooked.', icon: 'check' })
    nav.pop()
  }

  const backToRecipe = () => {
    buzz('light')
    const { stack, replaceTop } = useNav.getState()
    const below = stack[stack.length - 2]?.route
    if (below?.name === 'recipe' && below.id === r.id) nav.pop()
    else replaceTop({ name: 'recipe', id: r.id })
  }

  return (
    <div className={wide ? 'cook cook-theme cook-wide' : 'cook cook-theme'}>
      {wide && (
        <aside className="cook-panel" aria-label="Ingredients">
          <div className="cook-panel-head">
            <h2 className="display">Ingredients</h2>
            {checked.size > 0 && (
              <button
                type="button"
                className="btn btn-ghost cook-sheet-reset"
                onClick={() => {
                  buzz('selection')
                  setChecked(new Set())
                }}
              >
                Reset
              </button>
            )}
          </div>
          <div className="cook-panel-scroll scroll-y">
            <IngredientChecklist r={r} serv={serv} factor={factor} system={units} checked={checked} onToggle={toggleIng} highlight={usedNow} />
          </div>
        </aside>
      )}
      <header className="cook-top">
        <div className="cook-top-row">
          <motion.button
            type="button"
            className="icon-btn cook-close"
            aria-label="Close cook mode"
            whileTap={{ scale: 0.88 }}
            onClick={() => {
              buzz('light')
              nav.pop()
            }}
          >
            <X size={24} strokeWidth={2.4} />
          </motion.button>
          <p className="cook-title">{r.title}</p>
          <WatchButton recipe={r} className="help-cook-btn" label={<span>Watch it made</span>} />
          <HelpButton recipeId={r.id} className="help-cook-btn" label={<span>Help</span>} />
          <motion.button
            type="button"
            className="cook-ing-btn"
            whileTap={{ scale: 0.94 }}
            onClick={() => setDrawer(true)}
            disabled={r.ingredients.length === 0}
          >
            <ListChecks size={18} strokeWidth={2.4} />
            Ingredients
            {checked.size > 0 && (
              <span className="cook-ing-count">
                {checked.size}/{r.ingredients.length}
              </span>
            )}
          </motion.button>
        </div>
        <Progress count={n} index={index} x={x} wRef={wRef} onPick={goTo} />
        <CookTimers recipeId={r.id} />
      </header>

      <div className="cook-viewport" ref={viewport} onPointerDownCapture={() => (dragged.current = false)} onClick={onTap}>
        <motion.div
          className="cook-track"
          style={{ x, width: pages * w }}
          drag="x"
          dragDirectionLock
          dragConstraints={{ left: -(pages - 1) * w, right: 0 }}
          dragElastic={0.18}
          dragMomentum={false}
          onDragStart={() => (dragged.current = true)}
          onDragEnd={onDragEnd}
        >
          {r.steps.map((s, i) => (
            <DeckPage
              key={s.id}
              i={i}
              x={x}
              wRef={wRef}
              live={!reduce && Math.abs(i - index) <= 1}
              className="cook-page scroll-y"
              style={{ width: w }}
              aria-hidden={i !== index}
              inert={i !== index}
              aria-label={`Step ${i + 1} of ${n}`}
            >
              <StepPage r={r} i={i} factor={factor} system={units} />
            </DeckPage>
          ))}
          <DeckPage
            i={pages - 1}
            x={x}
            wRef={wRef}
            live={!reduce && Math.abs(pages - 1 - index) <= 1}
            className="cook-page cook-page-final scroll-y"
            style={{ width: w }}
            aria-hidden={!final}
            inert={!final}
          >
            <Finale r={r} active={final} onMark={markCooked} onBack={backToRecipe} onAte={canEat ? () => { buzz('light'); setEat(true) } : undefined} />
          </DeckPage>
        </motion.div>

        <AnimatePresence>
          {flash && (
            <motion.div
              key={flash.key}
              className={`cook-flash ${flash.side}`}
              initial={{ opacity: 0.9 }}
              animate={{ opacity: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
              onAnimationComplete={() => setFlash(null)}
            >
              {flash.side === 'next' ? <ChevronRight size={30} strokeWidth={2.6} /> : <ChevronLeft size={30} strokeWidth={2.6} />}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <motion.nav
        className="cook-bottom"
        aria-label="Steps"
        initial={false}
        animate={final ? { y: 120, opacity: 0 } : { y: 0, opacity: 1 }}
        transition={pop}
        style={{ pointerEvents: final ? 'none' : undefined }}
        inert={final}
      >
        <motion.button
          type="button"
          className="cook-prev"
          aria-label="Previous step"
          whileTap={{ scale: 0.9 }}
          disabled={index === 0}
          onClick={() => goTo(index - 1)}
        >
          <ChevronLeft size={26} strokeWidth={2.6} />
        </motion.button>
        <motion.button type="button" className="btn btn-primary cook-next" whileTap={{ scale: 0.96 }} onClick={() => goTo(index + 1)}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={index === n - 1 ? 'finish' : 'next'}
              className="cook-next-label"
              initial={{ y: 18, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -18, opacity: 0 }}
              transition={pop}
            >
              {index === n - 1 ? (
                <>
                  Finish <Check size={20} strokeWidth={2.8} />
                </>
              ) : (
                <>
                  Next step <ChevronRight size={20} strokeWidth={2.8} />
                </>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </motion.nav>

      <OnDemand open={eat}>
        <EatSheet open={eat} onClose={() => setEat(false)} recipe={r} />
      </OnDemand>

      <IngredientsSheet
        open={drawer}
        onClose={() => setDrawer(false)}
        r={r}
        serv={serv}
        factor={factor}
        system={units}
        checked={checked}
        onToggle={toggleIng}
        onReset={() => {
          buzz('selection')
          setChecked(new Set())
        }}
      />
    </div>
  )
}

/*
  A page of the deck. Pages sit side by side on the track; as one leaves the centre it sinks a little
  (scale) and dims, and the next one rises to meet the finger, so a swipe feels like dealing cards rather
  than scrolling a strip. Only the current page and its neighbours carry the effect (and a compositor
  layer); the rest are plain.
*/
function DeckPage({
  i,
  x,
  wRef,
  live,
  children,
  ...rest
}: {
  i: number
  x: MotionValue<number>
  wRef: { current: number }
  live: boolean
  children: ReactNode
} & Omit<ComponentProps<'section'>, 'children'>) {
  // 0 at the centre, -1 one page to the left, +1 one page to the right
  const d = useTransform(x, (v) => Math.max(-1, Math.min(1, v / (wRef.current || 1) + i)))
  const scale = useTransform(d, (t) => 1 - 0.06 * Math.abs(t))
  const opacity = useTransform(d, (t) => 1 - 0.5 * Math.abs(t))
  // Always the same element type, so a page never remounts as it becomes a neighbour.
  return (
    <motion.section
      {...(rest as ComponentProps<typeof motion.section>)}
      data-deck={live ? '' : undefined}
      style={live ? { ...rest.style, scale, opacity } : { ...rest.style, scale: 1, opacity: 1 }}
    >
      {children}
    </motion.section>
  )
}

/* Progress: one segment per step. Fills follow the track, so dragging visibly fills the next one. */
function Progress({
  count,
  index,
  x,
  wRef,
  onPick,
}: {
  count: number
  index: number
  x: MotionValue<number>
  wRef: { current: number }
  onPick: (i: number) => void
}) {
  return (
    <div className="cook-progress" role="progressbar" aria-valuemin={1} aria-valuemax={count} aria-valuenow={Math.min(index + 1, count)}>
      {Array.from({ length: count }, (_, i) => (
        <Segment key={i} i={i} current={i === index} x={x} wRef={wRef} onPick={onPick} />
      ))}
    </div>
  )
}

function Segment({
  i,
  current,
  x,
  wRef,
  onPick,
}: {
  i: number
  current: boolean
  x: MotionValue<number>
  wRef: { current: number }
  onPick: (i: number) => void
}) {
  const fill = useTransform(x, (v) => Math.max(0, Math.min(1, -v / (wRef.current || 1) + 1 - i)))
  return (
    <button type="button" className={`cook-seg ${current ? 'cur' : ''}`} aria-label={`Go to step ${i + 1}`} onClick={() => onPick(i)}>
      <span className="cook-seg-track">
        <motion.span className="cook-seg-fill" style={{ scaleX: fill }} />
      </span>
    </button>
  )
}

/* One step */
// Memoised: turning a page must not re-render every step on the track.
const StepPage = memo(function StepPage({ r, i, factor, system }: { r: Recipe; i: number; factor: number; system: UnitSystem }) {
  const step = r.steps[i]
  const used = useMemo<Ingredient[]>(() => {
    try {
      return ingredientsInStep(step.text, r.ingredients)
        .map((k: number) => r.ingredients[k])
        .filter((ing: Ingredient | undefined): ing is Ingredient => !!ing)
    } catch {
      return []
    }
  }, [step.text, r.ingredients])
  const showGroup = step.group && (i === 0 || r.steps[i - 1].group !== step.group)

  return (
    <div className="cook-step">
      <div className="cook-step-head">
        <span className="display cook-num">{i + 1}</span>
        <span className="cook-of">of {r.steps.length}</span>
      </div>
      {step.group && <p className={`cook-group ${showGroup ? 'new' : ''}`}>{step.group}</p>}
      <p className="cook-text">
        <StepText text={step.text} recipeId={r.id} large />
      </p>
      <ExplainButton recipeId={r.id} index={i} large />
      {used.length > 0 && (
        <div className="cook-uses">
          <h3>For this step</h3>
          <ul>
            {used.map((ing) => (
              <UsedRow key={ing.id} ing={ing} factor={factor} system={system} />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
})

function UsedRow({ ing, factor, system }: { ing: Ingredient; factor: number; system: UnitSystem }) {
  const f = formatIngredient(ing, { factor, system })
  return (
    <li>
      <span className="cook-use-amt">
        {f.amount}
        {f.unit ? <span className="cook-use-unit"> {f.unit}</span> : null}
      </span>
      <span className="cook-use-name">
        {f.name}
        {f.note ? <span className="cook-faint">{noteSuffix(f.note)}</span> : null}
      </span>
    </li>
  )
}

/* Running timers as big pills under the progress bar. */
function CookTimers({ recipeId }: { recipeId: string }) {
  const timers = useTimers((s) => s.timers)
  const recipes = useData((s) => s.recipes)
  useTick(timers.some((t) => t.endsAt))
  // This recipe's timers first; timers from other recipes still show (the dock is hidden here).
  const list = sortTimers(timers).sort((a, b) => Number(a.recipeId !== recipeId) - Number(b.recipeId !== recipeId))

  return (
    <AnimatePresence initial={false}>
      {list.length > 0 && (
        <motion.div
          key="timers"
          className="cook-timers-wrap"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        >
          <div className={`cook-timers scroll-x ${list.length === 1 ? 'single' : ''}`}>
            <AnimatePresence initial={false} mode="popLayout">
              {list.map((t) => (
                <CookTimer key={t.id} t={t} sub={t.recipeId && t.recipeId !== recipeId ? recipes[t.recipeId]?.title : undefined} />
              ))}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function CookTimer({ t, sub }: { t: KitchenTimer; sub?: string }) {
  const { pause, resume, addTime, dismiss } = useTimers.getState()
  const paused = !t.done && !t.endsAt
  const main = () => {
    buzz('selection')
    if (t.done) {
      stopAlarm()
      dismiss(t.id)
    } else if (paused) resume(t.id)
    else pause(t.id)
  }
  return (
    <motion.div
      layout
      className={`cook-timer ${t.done ? 'done' : ''} ${paused ? 'paused' : ''}`}
      initial={{ opacity: 0, scale: 0.7 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.16 } }}
      transition={pop}
    >
      <button
        type="button"
        className="cook-timer-main"
        onClick={main}
        aria-label={t.done ? `${t.label} done. Dismiss` : paused ? `Resume ${t.label}` : `Pause ${t.label}`}
      >
        <TimerRing fraction={t.done ? 1 : timerFraction(t)} size={48} stroke={4.5}>
          {t.done ? (
            <BellRing size={20} strokeWidth={2.4} />
          ) : paused ? (
            <Play size={17} fill="currentColor" strokeWidth={0} />
          ) : (
            <Pause size={17} fill="currentColor" strokeWidth={0} />
          )}
        </TimerRing>
        <span className="cook-timer-text">
          <b>{t.done ? 'Done!' : fmtClock(remainingMs(t))}</b>
          <small>
            {paused ? 'Paused · ' : ''}
            {t.label}
            {sub ? ` · ${sub}` : ''}
          </small>
        </span>
      </button>
      <motion.button
        type="button"
        className="cook-timer-btn plus"
        whileTap={{ scale: 0.88 }}
        aria-label="Add 1 minute"
        onClick={() => {
          buzz('light')
          addTime(t.id, 60)
        }}
      >
        +1<small>min</small>
      </motion.button>
      <motion.button
        type="button"
        className="cook-timer-btn"
        whileTap={{ scale: 0.88 }}
        aria-label={`Dismiss ${t.label}`}
        onClick={() => {
          buzz('light')
          dismiss(t.id)
        }}
      >
        <X size={20} strokeWidth={2.6} />
      </motion.button>
    </motion.div>
  )
}

/* The last page: a little celebration. */
function Finale({ r, active, onMark, onBack, onAte }: { r: Recipe; active: boolean; onMark: () => void; onBack: () => void; onAte?: () => void }) {
  const reduce = useReduceMotion()
  // A fresh burst every time the page is reached (and for a 5-star rating).
  const [burst, setBurst] = useState(0)
  const [wasActive, setWasActive] = useState(active)
  if (active !== wasActive) {
    setWasActive(active)
    if (active) setBurst((b) => b + 1)
  }

  return (
    <div className="cook-finale">
      <div className="cook-finale-art">
        {active && !reduce && <Confetti key={burst} />}
        <motion.div
          className="cook-finale-badge"
          initial={false}
          animate={active ? { scale: [0.5, 1.14, 1], rotate: [-14, 8, 0] } : { scale: 0.6, rotate: -14 }}
          transition={{ duration: reduce ? 0.01 : 0.7, ease: [0.22, 1, 0.36, 1] }}
        >
          <ChefHat size={46} strokeWidth={2} />
        </motion.div>
      </div>
      <motion.h2
        className="display cook-finale-title"
        initial={false}
        animate={active ? { y: 0, opacity: 1 } : { y: 18, opacity: 0 }}
        transition={{ ...pop, delay: active ? 0.12 : 0 }}
      >
        Bon appétit
      </motion.h2>
      <motion.div
        className="cook-finale-body"
        initial={false}
        animate={active ? { y: 0, opacity: 1 } : { y: 24, opacity: 0 }}
        transition={{ ...pop, delay: active ? 0.2 : 0 }}
      >
        <p className="cook-finale-sub">
          You made <b>{r.title}</b>.
          {r.timesCooked > 0 ? ` That makes ${r.timesCooked + 1} times.` : ''} How did it turn out?
        </p>
        <div className="cook-finale-stars">
          <Stars
            value={r.rating}
            size={34}
            onChange={(v) => {
              useData.getState().setRating(r.id, v)
              if (v === 5) setBurst((b) => b + 1)
            }}
          />
        </div>
        <div className="cook-finale-actions">
          <motion.button type="button" className="btn btn-primary btn-block cook-finale-main" whileTap={{ scale: 0.96 }} onClick={onMark}>
            <Check size={20} strokeWidth={2.8} /> Mark as cooked
          </motion.button>
          {onAte && (
            <motion.button type="button" className="btn btn-block cook-finale-back cook-finale-ate" whileTap={{ scale: 0.96 }} onClick={onAte}>
              <Utensils size={19} strokeWidth={2.4} /> I ate this
            </motion.button>
          )}
          <motion.button type="button" className="btn btn-block cook-finale-back" whileTap={{ scale: 0.96 }} onClick={onBack}>
            Back to recipe
          </motion.button>
        </div>
      </motion.div>
    </div>
  )
}

// Violet and gold from the theme, plus two iridescent tints (violet leaning cyan / rose).
const CONFETTI_COLORS = [
  'var(--accent)',
  'var(--gold, var(--saffron))',
  'var(--cook-glow)',
  'color-mix(in srgb, var(--accent) 45%, #7fd6ff)',
  'var(--ink)',
  'color-mix(in srgb, var(--accent) 45%, #ff9ad6)',
]

function Confetti() {
  const [bits] = useState(() =>
      Array.from({ length: 34 }, (_, i) => {
        const angle = (i / 34) * Math.PI * 2 + Math.random() * 0.4
        const dist = 90 + Math.random() * 90
        return {
          dx: Math.cos(angle) * dist,
          dy: Math.sin(angle) * dist * 0.75 - 30,
          fall: 90 + Math.random() * 80,
          rot: (Math.random() - 0.5) * 720,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          round: i % 3 === 0,
          w: 6 + Math.random() * 5,
          dur: 1.1 + Math.random() * 0.6,
        }
      }),
  )
  return (
    <div className="cook-confetti" aria-hidden="true">
      {bits.map((b, i) => (
        <motion.i
          key={i}
          style={{ background: b.color, width: b.w, height: b.round ? b.w : b.w * 0.45, borderRadius: b.round ? '50%' : 2 }}
          initial={{ x: 0, y: 0, scale: 0, rotate: 0, opacity: 1 }}
          animate={{
            x: [0, b.dx, b.dx * 1.1],
            y: [0, b.dy, b.dy + b.fall],
            scale: [0, 1, 0.9],
            rotate: [0, b.rot * 0.6, b.rot],
            opacity: [1, 1, 0],
          }}
          transition={{ duration: b.dur, times: [0, 0.35, 1], ease: ['easeOut', 'easeIn'], delay: 0.05 }}
        />
      ))}
    </div>
  )
}

/* Ingredients drawer: everything, scaled, with mise-en-place checkboxes. */
function IngredientsSheet({
  open,
  onClose,
  r,
  serv,
  factor,
  system,
  checked,
  onToggle,
  onReset,
}: {
  open: boolean
  onClose: () => void
  r: Recipe
  serv: number
  factor: number
  system: UnitSystem
  checked: Set<string>
  onToggle: (id: string) => void
  onReset: () => void
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Ingredients"
      className="cook-theme cook-sheet"
      action={
        checked.size > 0 ? (
          <button type="button" className="btn btn-ghost cook-sheet-reset" onClick={onReset}>
            Reset
          </button>
        ) : undefined
      }
    >
      <IngredientChecklist r={r} serv={serv} factor={factor} system={system} checked={checked} onToggle={onToggle} />
    </Sheet>
  )
}

/* The checklist itself: in the drawer on a phone, always on screen beside the steps on a wide one, where
   `highlight` marks what the current step uses. */
function IngredientChecklist({
  r,
  serv,
  factor,
  system,
  checked,
  onToggle,
  highlight,
}: {
  r: Recipe
  serv: number
  factor: number
  system: UnitSystem
  checked: Set<string>
  onToggle: (id: string) => void
  highlight?: Set<string>
}) {
  const groups = useMemo(() => {
    const out: [string | null, Ingredient[]][] = []
    for (const ing of r.ingredients) {
      const g = ing.group ?? null
      const lastGroup = out[out.length - 1]
      if (lastGroup && lastGroup[0] === g) lastGroup[1].push(ing)
      else out.push([g, [ing]])
    }
    return out
  }, [r.ingredients])
  const label = r.servingsLabel || 'servings'
  const all = checked.size === r.ingredients.length && r.ingredients.length > 0

  return (
    <>
      <p className="cook-sheet-sub">
        For {serv} {serv === 1 && label.endsWith('s') ? label.slice(0, -1) : label}
        <span className="cook-faint"> · tick things off as you prep</span>
      </p>
      <AnimatePresence initial={false}>
        {all && (
          <motion.p
            className="cook-sheet-ready"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={pop}
          >
            <Check size={16} strokeWidth={3} /> Mise en place done. Let’s cook.
          </motion.p>
        )}
      </AnimatePresence>
      {groups.map(([g, items]) => (
        <div key={g ?? '_'} className="cook-sheet-group">
          {g && <h3>{g}</h3>}
          <ul>
            {items.map((ing) => (
              <SheetRow
                key={ing.id}
                ing={ing}
                factor={factor}
                system={system}
                on={checked.has(ing.id)}
                use={!!highlight?.has(ing.id)}
                onToggle={() => onToggle(ing.id)}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  )
}

function SheetRow({
  ing,
  factor,
  system,
  on,
  use,
  onToggle,
}: {
  ing: Ingredient
  factor: number
  system: UnitSystem
  on: boolean
  use?: boolean
  onToggle: () => void
}) {
  const f = formatIngredient(ing, { factor, system })
  return (
    <li>
      <button type="button" className={`cook-ing ${on ? 'on' : ''} ${use ? 'use' : ''}`} onClick={onToggle} aria-pressed={on}>
        <span className="cook-check">
          <motion.svg viewBox="0 0 24 24" width="16" height="16" initial={false} animate={{ opacity: on ? 1 : 0 }}>
            <motion.path
              d="M5 12.5l4.2 4.2L19 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={false}
              animate={{ pathLength: on ? 1 : 0 }}
              transition={{ duration: 0.22 }}
            />
          </motion.svg>
        </span>
        <span className="cook-ing-amt">
          {f.amount}
          {f.unit ? <span className="cook-use-unit"> {f.unit}</span> : null}
        </span>
        <span className="cook-ing-name">
          {f.name}
          {f.note ? <span className="cook-faint">{noteSuffix(f.note)}</span> : null}
          {ing.optional ? <span className="cook-faint"> (optional)</span> : null}
        </span>
      </button>
    </li>
  )
}

/* A recipe with no method yet. */
function NoSteps({ r }: { r: Recipe }) {
  return (
    <div className="cook cook-theme">
      <header className="cook-top">
        <div className="cook-top-row">
          <button type="button" className="icon-btn cook-close" aria-label="Close cook mode" onClick={() => nav.pop()}>
            <X size={24} strokeWidth={2.4} />
          </button>
          <p className="cook-title">{r.title}</p>
        </div>
      </header>
      <motion.div
        className="empty cook-empty"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...pop, delay: 0.1 }}
      >
        <div className="art">
          <CookingPot size={38} />
        </div>
        <h3>Nothing to cook through yet</h3>
        <p>This recipe has no method steps. Add a few and cook mode will walk you through them one at a time.</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            buzz('light')
            useNav.getState().replaceTop({ name: 'edit', id: r.id })
          }}
        >
          <Pencil size={18} /> Add steps
        </button>
      </motion.div>
    </div>
  )
}
