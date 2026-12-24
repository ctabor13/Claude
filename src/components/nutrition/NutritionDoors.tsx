// The doors into nutrition and cost, small because they ship with the recipe page, cook mode, the plan and the
// library; the breakdown sheet (NutritionSheet.tsx, with the food table and the matcher) loads the first time it opens.
//   <NutritionCard>   on the recipe page under the servings: calories big, a macro ring, cost, "I ate this"
//   <NutritionSheet>  the lazy breakdown: every ingredient's share, fixing a match, typing values, prices, AI
//   <EatSheet>        "I ate this": how many servings, which meal; logs through lib/nutrition/log
//   <PlanDayKcal>     a day's total on the meal plan
//   <CardKcal>        the kcal chip on a recipe card (Settings > Nutrition, off by default)
import { AnimatePresence, motion } from 'motion/react'
import { Check, CircleAlert, Flame, Minus, Plus, Sparkles, Utensils } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import type { MealSlot, Nutrition, PlanEntry, Recipe } from '../../types'
import { useData } from '../../store/data'
import { toast } from '../../store/toast'
import { buzz } from '../../lib/haptics'
import { Sheet } from '../Sheet'
import {
  loadCompute, madeCount, needsLook, perServing, useKcalFor, useNutrition, useNutritionPrefs,
} from '../../lib/nutrition'
import { aServing, kcal, grams, macroSplit, money, servingWord, servingsLabel } from '../../lib/nutrition/format'
import { dayTotals, logServing, mealAt, useEaten, useEatenToday } from '../../lib/nutrition/log'
import { servingCheck, unknownCount, type ServingCheck } from '../../lib/nutrition/yield'
import { settleServings } from '../../lib/nutrition/settle'
import './Nutrition.css'

// ---------------------------------------------------------------------------
// The ring
// ---------------------------------------------------------------------------

/** Calories in the middle; protein, carbs and fat around it by their share of the calories. */
export function MacroRing({ per, size = 92, stroke = 8, pending }: { per: Nutrition | null; size?: number; stroke?: number; pending?: boolean }) {
  const split = per ? macroSplit(per) : null
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const gap = split && split.protein + split.carbs + split.fat > 0 ? Math.min(6, c * 0.012) : 0
  let at = 0
  const arcs = split
    ? (['protein', 'carbs', 'fat'] as const)
        .map((k) => {
          const len = split[k] * c
          const arc = { k, len: Math.max(0, len - gap), off: at }
          at += len
          return arc
        })
        .filter((a) => a.len > 0.5)
    : []
  return (
    <span className={`nc-ring ${pending ? 'pending' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} className="nc-ring-track" strokeWidth={stroke} fill="none" />
        {arcs.map((a) => (
          <circle
            key={a.k}
            cx={size / 2}
            cy={size / 2}
            r={r}
            className={`nc-ring-arc ${a.k}`}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${a.len} ${c - a.len}`}
            strokeDashoffset={-a.off}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ))}
      </svg>
      <span className="nc-ring-mid">
        <b className="display">{per?.calories != null ? kcal(per.calories) : '–'}</b>
        <small>kcal</small>
      </span>
    </span>
  )
}

function MacroRow({ label, g, of, tone }: { label: string; g: number | undefined; of: number; tone: 'protein' | 'carbs' | 'fat' }) {
  return (
    <div className={`nc-macro ${tone}`}>
      <span className="nc-macro-dot" />
      <span className="nc-macro-label">{label}</span>
      <b>{grams(g)} g</b>
      <span className="nc-macro-bar">
        <span style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, of))})` }} />
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The card on the recipe page
// ---------------------------------------------------------------------------

/**
 * Calories per serving with a macro ring, the cost per serving, and what the servings on the stepper add up to.
 * A tap opens the breakdown; "I ate this" logs servings.
 */
export function NutritionCard({ recipe: r, servings, onOpen, onAte }: { recipe: Recipe; servings: number; onOpen: () => void; onAte: () => void }) {
  const { calc, fresh, prefs } = useNutrition(r)
  if (!prefs.calories && !prefs.cost) return null
  if (!r.ingredients.length && !r.nutrition?.calories) return null
  const p = perServing(r)
  const pending = !fresh && !p
  const look = needsLook(calc)
  const per = p?.per ?? null
  const split = per ? macroSplit(per) : null
  const costEach = prefs.cost ? (p?.cost ?? null) : null
  // How many this batch (the stepper's servings) makes: the recipe's count, or the cook's own ("I made 36").
  const pieces = (servings * madeCount(r)) / (r.servings > 0 ? r.servings : 1)
  const total = per?.calories != null ? per.calories * pieces : null
  // Only on a fresh result: right after the servings change, the cached one is still per the old count.
  const check = prefs.calories && fresh && p?.from === 'ingredients' ? servingCheck(r, per?.calories) : null
  // A recipe that never said how many it makes is worked out (its page, its words, or a typical piece), not asked.
  const unknown = !!check && unknownCount(r)
  // When nothing could be worked out, it asks after all.
  const [gaveUp, setGaveUp] = useState<string | null>(null)
  const settling = unknown && gaveUp !== r.id
  useEffect(() => {
    if (!unknown || per?.calories == null) return
    let live = true
    void settleServings(r, per.calories).then((done) => {
      if (live && !done) setGaveUp(r.id)
    })
    return () => {
      live = false
    }
    // Once per recipe (settleServings remembers); the numbers it reads are the ones showing now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unknown, r.id])
  return (
    <div className={`nc glass-panel ${prefs.calories ? '' : 'cost-only'}`} onPointerDown={() => void loadCompute().catch(() => {})}>
      {/* A count that can't be right comes first: the numbers under it are only as good as the answer. */}
      <AnimatePresence initial={false}>
        {check && !settling && <ServingsAsk key="ask" recipe={r} check={check} />}
      </AnimatePresence>
      {settling && <p className="nc-settling">Working out how many it makes…</p>}
      <div className="nc-top">
      <button type="button" className="nc-open press" onClick={() => { buzz('light'); onOpen() }} aria-label="Nutrition and cost per serving: open the breakdown">
        {prefs.calories && (
          <span className="nc-main">
            <MacroRing per={per} pending={pending} />
            <span className="nc-macros">
              <span className="nc-kicker">
                Per {servingWord(r, 1)}
                {r.madeYield ? <span className="nc-src"> · as you made it</span> : r.servingsGuessed && !check ? <span className="nc-src"> · estimated count</span> : null}
                {p?.from === 'recipe' && <span className="nc-src"> · from the recipe</span>}
                {pending && <span className="nc-src"> · working it out</span>}
              </span>
              <MacroRow label="Protein" g={per?.protein} of={split?.protein ?? 0} tone="protein" />
              <MacroRow label="Carbs" g={per?.carbs} of={split?.carbs ?? 0} tone="carbs" />
              <MacroRow label="Fat" g={per?.fat} of={split?.fat ?? 0} tone="fat" />
            </span>
          </span>
        )}
        <span className="nc-foot">
          {costEach != null && (
            <span className="nc-cost">
              <b>About {money(costEach)}</b> {aServing(r)} <span className="nc-est">estimate</span>
            </span>
          )}
          <span className="nc-foot-row">
            <span className="nc-batch">
              {servingsLabel(r.madeYield ? Math.max(1, Math.round(pieces)) : Math.round(pieces * 4) / 4)} {servingWord(r, pieces)}
              {prefs.calories && total != null ? `: ${kcal(total)} kcal` : ''}
              {costEach != null ? ` · ${money(costEach * pieces)}` : ''}
            </span>
            {look.miss > 0 && (
              <span className="nc-warn">
                <CircleAlert size={13} strokeWidth={2.6} /> {look.miss} not counted
              </span>
            )}
            {!look.miss && look.guess > 0 && <span className="nc-check">{look.guess} to check</span>}
          </span>
        </span>
      </button>
      {prefs.calories && per?.calories != null && (
        <button type="button" className="nc-ate" onClick={() => { buzz('light'); onAte() }}>
          <Utensils size={16} strokeWidth={2.4} /> I ate this
        </button>
      )}
      </div>
      {per?.calories != null && !check && <MadeRow recipe={r} servings={servings} />}
    </div>
  )
}

/**
 * "How many did you make?": the recipe says 24 cookies, the cook made 36 smaller ones. Changes only the numbers per
 * cookie (the same batch, cut into more or fewer pieces); the ingredients, the servings and the stepper stay as they
 * are. Kept on the recipe as madeYield, the count for a batch as written, so doubling the batch doubles it too.
 */
function MadeRow({ recipe: r, servings }: { recipe: Recipe; servings: number }) {
  const base = r.servings > 0 ? r.servings : 1
  const here = Math.max(1, Math.round((servings * madeCount(r)) / base))
  const [text, setText] = useState<string | null>(null)
  const custom = !!r.madeYield
  const estimated = !!r.servingsGuessed && !r.madeYield
  const set = (n: number) => {
    const count = Math.max(1, Math.min(999, Math.round(n)))
    const y = Math.round(((count * base) / servings) * 1000) / 1000
    // The recipe never said and the app estimated: the cook's count is the recipe's count from now on.
    if (estimated) useData.getState().updateRecipe(r.id, { servings: Math.max(1, Math.round(y)), servingsGuessed: false })
    else useData.getState().updateRecipe(r.id, { madeYield: Math.abs(y - base) < 0.001 ? null : y })
  }
  const step = (d: number) => {
    buzz('selection')
    setText(null)
    set(here + d)
  }
  const commit = () => {
    if (text == null) return
    const n = Number(text)
    if (n >= 1) set(n)
    setText(null)
  }
  const one = servingWord(r, 1)
  return (
    <div className={`nc-made ${custom ? 'on' : ''}`}>
      <span className="nc-made-text">
        <b>How many did you make?</b>
        <small>
          {custom
            ? `The recipe says ${servingsLabel(servings)}. Only the numbers per ${one} change.`
            : estimated
              ? `The recipe doesn’t say, so this is an estimate from a typical ${one}. Made a different number? Set it here.`
              : `Made more or fewer? Only the numbers per ${one} change, not the recipe.`}
        </small>
        {custom && (
          <button
            type="button"
            className="nc-made-reset"
            onClick={() => {
              buzz('selection')
              setText(null)
              useData.getState().updateRecipe(r.id, { madeYield: null })
            }}
          >
            Back to the recipe’s {servingsLabel(servings)}
          </button>
        )}
      </span>
      <div className="stepper nc-made-step">
        <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label={`Made one fewer`} onClick={() => step(-1)} disabled={here <= 1}>
          <Minus size={18} strokeWidth={2.6} />
        </motion.button>
        <input
          className="nc-made-input"
          inputMode="numeric"
          aria-label={`How many ${servingWord(r, 2)} you made`}
          value={text ?? String(here)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label={`Made one more`} onClick={() => step(1)}>
          <Plus size={18} strokeWidth={2.6} />
        </motion.button>
      </div>
    </div>
  )
}

/**
 * "Does it really make 4?": a batch of candy imported as 4 servings comes to thousands of calories each. Offers what
 * it probably makes (the recipe's own words first), any other number, or "That's right".
 */
function ServingsAsk({ recipe: r, check }: { recipe: Recipe; check: ServingCheck }) {
  const [other, setOther] = useState(false)
  const [typed, setTyped] = useState('')
  const set = (n: number, label: string | undefined) => {
    const before = { servings: r.servings, servingsLabel: r.servingsLabel, servingsGuessed: r.servingsGuessed }
    const nextLabel = label && label !== 'servings' ? label : r.servingsLabel && r.servingsLabel !== 'servings' && !label ? r.servingsLabel : undefined
    useData.getState().updateRecipe(r.id, { servings: n, servingsLabel: nextLabel, servingsGuessed: false })
    buzz('success')
    toast({
      text: `Makes ${n} ${servingWord({ servingsLabel: nextLabel }, n)}`,
      icon: 'check',
      action: { label: 'Undo', run: () => useData.getState().updateRecipe(r.id, before) },
    })
  }
  const word = servingWord(r, r.servings)
  const pieceWord = check.suggestions[0]?.label ?? 'servings'
  return (
    <motion.div
      className="nc-ask"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
    >
      <div className="nc-ask-in">
        <p>
          <b>How many {pieceWord} does it make?</b>{' '}
          {r.servingsGuessed
            ? `The recipe didn’t say, so the app guessed ${r.servings} ${word}.`
            : `It’s set to ${r.servings} ${word}.`}{' '}
          The whole batch is {kcal(check.total)} kcal, so that’s {kcal(check.total / r.servings)} kcal each. Pick how many it really makes:
        </p>
        <div className="nc-ask-row">
          {check.suggestions.map((s) => (
            <button key={s.n + s.label} type="button" className="chip nc-ask-chip" onClick={() => set(s.n, s.label)}>
              {s.n} {s.label}
              {s.fromText && <span className="nc-src"> · the recipe says</span>}
            </button>
          ))}
          {!other && (
            <button type="button" className="chip nc-ask-chip ghost" onClick={() => setOther(true)}>
              Other…
            </button>
          )}
        </div>
        {other && (
          <form
            className="nc-ask-other"
            onSubmit={(e) => {
              e.preventDefault()
              const n = Math.round(Number(typed))
              if (n >= 1 && n <= 500) set(n, pieceWord)
            }}
          >
            <input
              className="field-input"
              inputMode="numeric"
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="How many?"
              aria-label="How many it makes"
            />
            <button type="submit" className="btn btn-soft" disabled={!(Number(typed) >= 1)}>
              Set
            </button>
          </form>
        )}
        <button
          type="button"
          className="nc-ask-keep"
          onClick={() => {
            buzz('selection')
            useData.getState().updateRecipe(r.id, { servingsGuessed: false })
          }}
        >
          {r.servings} is right
        </button>
      </div>
    </motion.div>
  )
}

// ---------------------------------------------------------------------------
// The breakdown sheet (lazy)
// ---------------------------------------------------------------------------

export interface NutritionSheetProps {
  open: boolean
  onClose: () => void
  recipeId: string
  /** the servings on the recipe page's stepper */
  servings: number
}

let Breakdown = makeLazy()
function makeLazy() {
  return lazy<ComponentType<NutritionSheetProps>>(() =>
    import('./NutritionSheet').catch(() => {
      // A web build offline, or replaced by a new release: say so, and fetch again next time.
      Breakdown = makeLazy()
      return { default: Unavailable }
    }),
  )
}

function Unavailable({ open, onClose }: NutritionSheetProps) {
  useEffect(() => {
    if (!open) return
    toast({ text: 'The breakdown couldn’t load. Check your connection.', icon: 'info' })
    onClose()
  }, [open, onClose])
  return null
}

/** Built the first time it opens, then kept so it can animate closed. */
export function NutritionSheet(props: NutritionSheetProps) {
  const [seen, setSeen] = useState(props.open)
  if (props.open && !seen) setSeen(true)
  const [Screen] = useState(() => Breakdown)
  if (!seen) return null
  return (
    <Suspense fallback={null}>
      <Screen {...props} />
    </Suspense>
  )
}

// ---------------------------------------------------------------------------
// "I ate this"
// ---------------------------------------------------------------------------

const MEALS: [MealSlot, string][] = [
  ['breakfast', 'Breakfast'],
  ['lunch', 'Lunch'],
  ['dinner', 'Dinner'],
  ['snack', 'Snack'],
]

/** How many servings, which meal; then one entry in the log (and every connected tracker bridge), with Undo. */
export function EatSheet({ open, onClose, recipe }: { open: boolean; onClose: () => void; recipe: Recipe }) {
  return (
    <Sheet open={open} onClose={onClose} title="I ate this">
      <EatBody recipe={recipe} onDone={onClose} />
    </Sheet>
  )
}

function EatBody({ recipe, onDone }: { recipe: Recipe; onDone: () => void }) {
  const prefs = useNutritionPrefs()
  const p = perServing(recipe)
  const [servings, setServings] = useState(1)
  const [meal, setMeal] = useState<MealSlot>(() => mealAt(Date.now()))
  const today = useEatenToday()
  const per = p?.per.calories ?? 0
  const after = today.total.calories! + per * servings
  const pct = Math.min(1, after / prefs.goal)
  const step = (d: number) => {
    buzz('selection')
    setServings((s) => Math.max(0.5, Math.min(20, Math.round((s + d) * 2) / 2)))
  }
  const log = async () => {
    const res = await logServing({ recipe, servings, meal })
    if (!res) {
      buzz('error')
      toast({ text: 'This recipe has no calories to log yet.', icon: 'info' })
      return
    }
    buzz('success')
    onDone()
    const now = dayTotals(useEaten.getState().entries, res.entry.day).total.calories ?? 0
    toast(
      { text: `Logged ${servingsLabel(servings)} ${servingWord(recipe, servings)} · ${kcal(per * servings)} kcal. Today ${kcal(now)} of ${kcal(prefs.goal)}`, icon: 'check', action: { label: 'Undo', run: res.undo } },
      5000,
    )
  }
  if (!p) return <p className="eat-empty muted">This recipe has no calories yet: add its ingredients first.</p>
  return (
    <div className="eat">
      <p className="eat-title">
        <b>{recipe.title}</b>
        <span className="muted">
          {kcal(per)} kcal {aServing(recipe)}
          {p.from === 'recipe' ? ', from the recipe' : ''}
        </span>
      </p>
      <div className="eat-row">
        <span className="eat-label">How much?</span>
        <div className="stepper">
          <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="Less" onClick={() => step(-0.5)}>
            <Minus size={18} strokeWidth={2.6} />
          </motion.button>
          <div className="stepper-val eat-servings">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={servings} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 34 }}>
                {servingsLabel(servings)}
              </motion.span>
            </AnimatePresence>
          </div>
          <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="More" onClick={() => step(0.5)}>
            <Plus size={18} strokeWidth={2.6} />
          </motion.button>
        </div>
      </div>
      <div className="seg eat-meals" role="radiogroup" aria-label="Meal">
        {MEALS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={meal === k}
            className={meal === k ? 'on' : ''}
            onClick={() => {
              buzz('selection')
              setMeal(k)
            }}
          >
            {meal === k && <motion.span layoutId="eat-meal-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="eat-day">
        <div className="eat-day-head">
          <span>Today with this</span>
          <b>
            {kcal(after)} <small>of {kcal(prefs.goal)} kcal</small>
          </b>
        </div>
        <span className="eat-day-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${pct})` }} className={after > prefs.goal ? 'over' : ''} />
        </span>
      </div>
      <motion.button type="button" className="btn btn-primary btn-block eat-go" whileTap={{ scale: 0.97 }} onClick={() => void log()}>
        <Check size={19} strokeWidth={2.8} /> Log {servingsLabel(servings)} {servingWord(recipe, servings)} · {kcal(per * servings)} kcal
      </motion.button>
      <p className="eat-note faint">
        <Sparkles size={13} /> Kept on this device for your account. A calorie tracker can pick these up once it is connected.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The plan and the library
// ---------------------------------------------------------------------------

/** A day's calories on the meal plan: one serving of each planned recipe. */
export function PlanDayKcal({ entries, recipes }: { entries: PlanEntry[]; recipes: Record<string, Recipe> }) {
  const prefs = useNutritionPrefs()
  const planned = entries.map((e) => (e.recipeId ? recipes[e.recipeId] : undefined)).filter((r): r is Recipe => !!r)
  const known = useKcalFor(planned, prefs.calories)
  if (!prefs.calories || !planned.length) return null
  let sum = 0
  let missing = 0
  for (const r of planned) {
    const k = known.get(r.id)
    if (k == null) missing++
    else sum += k
  }
  if (!sum) return null
  const over = sum > prefs.goal
  return (
    <span
      className={`plan-kcal ${over ? 'over' : ''}`}
      title={`About ${kcal(sum)} kcal: one serving of each planned meal${missing ? `, ${missing} without calories yet` : ''}. Goal ${kcal(prefs.goal)} kcal.`}
    >
      <Flame size={12} strokeWidth={2.6} />
      {kcal(sum)}
      {missing ? '+' : ''} kcal
    </span>
  )
}

/** The kcal chip on a recipe card, when Settings > Nutrition turns it on. */
export function CardKcal({ recipe }: { recipe: Recipe }) {
  const on = useData((s) => s.settings.nutrition?.cardKcal === true && s.settings.nutrition?.calories !== false)
  const known = useKcalFor([recipe], on)
  const k = known.get(recipe.id)
  if (!on || k == null) return null
  return (
    <span className="rcard-kcal">
      <Flame size={11} strokeWidth={2.6} />
      {kcal(k)} kcal
    </span>
  )
}
