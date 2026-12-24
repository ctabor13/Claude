// The nutrition breakdown (lazy, through NutritionDoors): per serving and for the servings on the stepper, every
// ingredient's share and cost, and the line editor: match it to another food, type its values in, set its price,
// leave it out. "Estimate with AI" fills in what the table can't match, with the user's Anthropic key.
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft, Ban, Check, ChevronRight, CircleAlert, LoaderCircle, RotateCcw, Search, Sparkles, Tag, Undo2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Nutrition, Recipe } from '../../types'
import { useData } from '../../store/data'
import { nav } from '../../store/nav'
import { toast } from '../../store/toast'
import { buzz } from '../../lib/haptics'
import { Sheet } from '../Sheet'
import {
  computeNow, madeCount, rememberFood, setFix, setFixes, setPrice, useNutritionPrefs, type Prefs,
} from '../../lib/nutrition'
import {
  PRICE_UNITS, foodDb, gramsPerPriceUnit, namePriceKey, perGram, priceFor, searchFoods, toNutrition, totals, workLines,
  type Food, type LineOut,
} from '../../lib/nutrition/compute'
import { amountOf } from '../../lib/nutrition/grams'
import { aServing, grams, kcal, macroSplit, money, servingWord, servingsLabel } from '../../lib/nutrition/format'
import { formatIngredient } from '../../lib/parse'
import { MacroRing, type NutritionSheetProps } from './NutritionDoors'

export default function NutritionSheet({ open, onClose, recipeId, servings }: NutritionSheetProps) {
  const r = useData((s) => s.recipes[recipeId])
  const [editing, setEditing] = useState<string | null>(null)
  // a fresh result is cached on the recipe as the sheet opens (it may have been worked out by an older app)
  useEffect(() => {
    if (open) void computeNow(recipeId)
  }, [open, recipeId])
  // closing goes back to the list for next time
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (!open) setEditing(null)
  }
  const lines = useLines(r)
  const line = editing ? lines.find((l) => l.id === editing) : undefined
  const back = useRef<string | null>(null)
  const edit = (id: string | null) => {
    buzz('light')
    if (id) back.current = id
    setEditing(id)
  }
  // the editor opens at its top; going back lands on the line just edited
  const onShown = useCallback(
    (el: HTMLDivElement | null) => {
      const sc = el?.closest<HTMLElement>('.sheet-body')
      if (!el || !sc) return
      if (editing) sc.scrollTop = 0
      else if (back.current) {
        const row = el.querySelector<HTMLElement>(`[data-line="${CSS.escape(back.current)}"]`)
        back.current = null
        if (row) sc.scrollTop += row.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight / 3
      }
    },
    [editing],
  )
  const title = line ? (
    <span className="ns-title-back">
      <button type="button" className="icon-btn ns-back" aria-label="Back to the breakdown" onClick={() => edit(null)}>
        <ArrowLeft size={20} strokeWidth={2.4} />
      </button>
      <span className="ns-title-text">{capital(line.ing.name || line.ing.raw)}</span>
    </span>
  ) : (
    'Nutrition'
  )
  return (
    <Sheet open={open && !!r} onClose={onClose} title={title} size="full" className="ns-sheet">
      {r && (
        <AnimatePresence mode="wait" initial={false}>
          {line ? (
            <motion.div key="edit" ref={onShown} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.18 }}>
              <LineEditor recipe={r} line={line} onDone={() => edit(null)} />
            </motion.div>
          ) : (
            <motion.div key="list" ref={onShown} initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.18 }}>
              <Breakdown recipe={r} lines={lines} servings={servings} onEdit={(id) => edit(id)} />
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </Sheet>
  )
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Every line worked out, with its food and match (the cached result only keeps the numbers). */
function useLines(r: Recipe | undefined): LineOut[] {
  const prefs = useNutritionPrefs()
  return useMemo(() => (r ? workLines(r, prefs, foodDb()) : []), [r, prefs])
}

type Group = 'look' | 'counted' | 'out'
function groupOf(l: LineOut): Group {
  if (l.s === 'miss' || l.s === 'guess' || (l.s === 'size' && !l.n)) return 'look'
  if (l.s === 'none' || l.s === 'skip' || (l.why && !l.g)) return 'out'
  return 'counted'
}

// ---------------------------------------------------------------------------
// The breakdown
// ---------------------------------------------------------------------------

function Breakdown({ recipe: r, lines, servings, onEdit }: { recipe: Recipe; lines: LineOut[]; servings: number; onEdit: (id: string) => void }) {
  const prefs = useNutritionPrefs()
  const aiKey = useData((s) => s.settings.aiKey)
  // Per piece as made: the cook's own count ("I made 36") when given, else the recipe's servings.
  const yieldN = madeCount(r)
  // How many the stepper's batch comes to
  const pieces = (servings * yieldN) / (r.servings > 0 ? r.servings : 1)
  const per: Nutrition = toNutrition(totals(lines).map((x) => x / yieldN) as Parameters<typeof toNutrition>[0])
  const priced = lines.filter((l) => l.c != null)
  const cost = priced.length ? priced.reduce((a, l) => a + (l.c ?? 0), 0) : null
  const groups: Record<Group, LineOut[]> = { look: [], counted: [], out: [] }
  for (const l of lines) groups[groupOf(l)].push(l)
  const counted = groups.counted.length
  const toEstimate = lines.filter((l) => l.s === 'miss' || (l.s === 'size' && !l.n))
  const [busy, setBusy] = useState(false)
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const estimate = async () => {
    if (busy || !aiKey) return
    buzz('medium')
    setBusy(true)
    stop.current = new AbortController()
    try {
      const { estimateLines } = await import('../../lib/nutrition/ai')
      const fixes = await estimateLines({
        apiKey: aiKey,
        title: r.title,
        servings: r.servings,
        lines: toEstimate.map((l) => ({ ing: l.ing, key: l.key })),
        signal: stop.current.signal,
      })
      await setFixes(r.id, fixes)
      buzz('success')
      const n = Object.keys(fixes).length
      toast({ text: `Claude estimated ${n === 1 ? 'one ingredient' : `${n} ingredients`}. They're marked as estimates.`, icon: 'sparkles' }, 4000)
    } catch (e) {
      buzz('error')
      toast({ text: e instanceof Error && e.message ? e.message : 'Couldn’t estimate those. Try again.', icon: 'info' }, 5000)
    } finally {
      setBusy(false)
    }
  }

  const split = macroSplit(per)
  const pctGoal = per.calories ? Math.round((per.calories / prefs.goal) * 100) : 0
  return (
    <div className="ns">
      {prefs.calories && (
        <section className="ns-hero glass-panel">
          <MacroRing per={per} size={118} stroke={10} />
          <div className="ns-hero-side">
            <span className="kicker">Per {servingWord(r, 1)}</span>
            {(['protein', 'carbs', 'fat'] as const).map((k) => (
              <div key={k} className={`ns-macro ${k}`}>
                <span className="nc-macro-dot" />
                <span className="ns-macro-name">{k === 'protein' ? 'Protein' : k === 'carbs' ? 'Carbs' : 'Fat'}</span>
                <b>{grams(per[k])} g</b>
                <span className="ns-macro-pct">{Math.round(split[k] * 100)}%</span>
              </div>
            ))}
          </div>
          <div className="ns-minor">
            <span>
              Fiber <b>{grams(per.fiber)} g</b>
            </span>
            <span>
              Sugar <b>{grams(per.sugar)} g</b>
            </span>
            <span>
              Sodium <b>{kcal(per.sodium)} mg</b>
            </span>
          </div>
          <div className="ns-goal">
            <span className="ns-goal-bar" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.min(1, pctGoal / 100)})` }} />
            </span>
            <span className="faint">
              {pctGoal}% of your {kcal(prefs.goal)} kcal day · {servingsLabel(Math.round(pieces * 4) / 4)} {servingWord(r, pieces)}: {kcal((per.calories ?? 0) * pieces)} kcal
            </span>
          </div>
        </section>
      )}

      {prefs.cost && cost != null && (
        <section className="ns-cost glass-panel">
          <span className="ns-cost-icon">
            <Tag size={18} />
          </span>
          <span className="ns-cost-text">
            <b>
              About {money(cost / yieldN)} {aServing(r)}
            </b>
            <span className="faint">
              {servings !== r.servings && `${money((cost / yieldN) * pieces)} for ${servingsLabel(Math.round(pieces * 4) / 4)} · `}
              {money(cost)} for the whole recipe ({servingsLabel(yieldN)} {servingWord(r, yieldN)})
            </span>
          </span>
          <span className="nc-est">estimate</span>
        </section>
      )}

      {groups.look.length > 0 && (
        <div className="ns-callout">
          <CircleAlert size={18} />
          <div>
            <b>
              {groups.look.length === 1 ? 'One ingredient needs' : `${groups.look.length} ingredients need`} a look
            </b>
            <p>
              Tap {groups.look.length === 1 ? 'it' : 'one'} to match it to a food or type its values in.
              {!aiKey && toEstimate.length > 0 ? ' With an Anthropic key in Settings > Import, Claude can estimate them.' : ''}
            </p>
            {aiKey && toEstimate.length > 0 && (
              <button type="button" className="btn btn-soft ns-ai" disabled={busy} onClick={() => void estimate()}>
                {busy ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
                {busy ? 'Estimating…' : `Estimate ${toEstimate.length === 1 ? 'it' : `${toEstimate.length}`} with AI`}
              </button>
            )}
          </div>
        </div>
      )}

      <LineGroup title="Needs a look" lines={groups.look} onEdit={onEdit} prefs={prefs} />
      <LineGroup title={`Counted · ${counted} of ${lines.length}`} lines={groups.counted} onEdit={onEdit} prefs={prefs} />
      <LineGroup title="Not counted" lines={groups.out} onEdit={onEdit} prefs={prefs} />

      <p className="ns-credit faint">
        For the whole recipe as written, divided by {servingsLabel(yieldN)} {servingWord(r, yieldN)}
        {r.madeYield ? `, the number you made (the recipe says ${r.servings})` : ''}. Values from USDA FoodData Central (SR Legacy, public domain) for
        about 440 everyday ingredients; prices are typical US grocery prices. Both are estimates.
        {r.nutrition?.calories ? ` The recipe itself says ${kcal(r.nutrition.calories)} kcal a serving.` : ''}
      </p>
      <button
        type="button"
        className="btn btn-ghost btn-block ns-edit-recipe"
        onClick={() => {
          buzz('light')
          nav.push({ name: 'edit', id: r.id })
        }}
      >
        Edit the ingredients or servings
      </button>
    </div>
  )
}

const BADGES: Partial<Record<LineOut['s'], [string, string]>> = {
  guess: ['Best guess', 'warn'],
  miss: ['Not matched', 'bad'],
  est: ['AI estimate', 'ai'],
  own: ['Your values', 'own'],
  none: ['No amount', ''],
  skip: ['Left out', ''],
}

function LineGroup({ title, lines, onEdit, prefs }: { title: string; lines: LineOut[]; onEdit: (id: string) => void; prefs: Prefs }) {
  if (!lines.length) return null
  return (
    <section className="ns-group">
      <h3 className="ns-group-title">{title}</h3>
      <ul className="ns-lines">
        {lines.map((l) => (
          <li key={l.id} data-line={l.id}>
            <LineRow line={l} onEdit={() => onEdit(l.id)} prefs={prefs} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function LineRow({ line: l, onEdit, prefs }: { line: LineOut; onEdit: () => void; prefs: Prefs }) {
  const badge = l.s === 'size' ? (l.n ? ['Amount guessed', 'warn'] : ['Amount unclear', 'bad']) : BADGES[l.s]
  const mine = l.food && prefs.prices[l.food.id]
  return (
    <button type="button" className={`ns-line press ${l.s}`} onClick={onEdit}>
      <span className="ns-line-text">
        <span className="ns-line-name">{l.ing.raw || l.ing.name}</span>
        <span className="ns-line-sub">
          {l.food ? l.food.name : l.s === 'miss' ? 'Not in the food table yet' : l.s === 'own' || l.s === 'est' ? 'Values for this line' : ''}
          {l.g ? ` · ${grams(l.g)} g` : ''}
          {l.why ? ` · ${l.why}` : ''}
          {badge && <span className={`ns-badge ${badge[1]}`}>{badge[0]}</span>}
          {mine && <span className="ns-badge own">Your price</span>}
        </span>
      </span>
      <span className="ns-line-nums">
        {prefs.calories && <b>{l.n ? kcal(l.n[0]) : '–'}</b>}
        {prefs.cost && l.c != null && <span className="faint">{money(l.c)}</span>}
      </span>
      <ChevronRight size={17} className="ns-line-go" />
    </button>
  )
}

// ---------------------------------------------------------------------------
// One line: fix the match, type values, price, leave it out
// ---------------------------------------------------------------------------

const VALUE_FIELDS: [string, string][] = [
  ['kcal', 'Calories'],
  ['g', 'Protein'],
  ['g', 'Carbs'],
  ['g', 'Fat'],
  ['g', 'Fiber'],
  ['g', 'Sugar'],
  ['mg', 'Sodium'],
]

function LineEditor({ recipe: r, line: l, onDone }: { recipe: Recipe; line: LineOut; onDone: () => void }) {
  const prefs = useNutritionPrefs()
  const fix = l.fix
  const amount = useMemo(() => {
    const f = formatIngredient(l.ing)
    return [f.amount, f.unit].filter(Boolean).join(' ') || 'the amount on the line'
  }, [l.ing])
  const done = (text: string) => {
    buzz('success')
    toast({ text, icon: 'check' }, 2200)
    onDone()
  }

  return (
    <div className="ne">
      <div className="ne-now glass-panel">
        <span className="ne-raw">{l.ing.raw || l.ing.name}</span>
        <span className="ne-counts">
          {l.n && l.n[0] > 0 ? (
            <>
              Counted as <b>{l.food?.name ?? (l.s === 'est' ? 'an AI estimate' : 'your values')}</b>
              {l.g ? `, ${grams(l.g)} g` : ''}: <b>{kcal(l.n[0])} kcal</b>, {grams(l.n[1])} g protein, {grams(l.n[2])} g carbs, {grams(l.n[3])} g fat
            </>
          ) : l.s === 'none' ? (
            'No amount on this line, so it adds nothing.'
          ) : l.s === 'skip' ? (
            'Left out of the totals.'
          ) : l.s === 'miss' ? (
            'Not matched to a food yet, so it isn’t counted.'
          ) : (
            'Not counted.'
          )}
        </span>
        {l.food?.est && <span className="ne-est faint">This food’s values are our estimate from typical labels.</span>}
      </div>

      {prefs.cost && l.food && <PriceForm line={l} prefs={prefs} />}

      <FoodPicker line={l} recipeId={r.id} onPicked={(f) => done(`Counted as ${f.name}`)} />

      <ValuesForm line={l} amount={amount} folded={!!l.food && l.s !== 'size'} onSave={(n) => {
        void setFix(r.id, l.ing, { k: 'own', n, q: amountOf(l.ing), u: l.ing.unit ?? null })
        done('Saved your values')
      }} />

      {prefs.cost && !l.food && <PriceForm line={l} prefs={prefs} />}

      <div className="ne-actions">
        {fix?.k === 'skip' ? (
          <button type="button" className="btn btn-soft" onClick={() => { void setFix(r.id, l.ing, null); done('Counted again') }}>
            <Undo2 size={17} /> Count it again
          </button>
        ) : (
          <button type="button" className="btn btn-soft" onClick={() => { void setFix(r.id, l.ing, { k: 'skip' }); done('Left out') }}>
            <Ban size={17} /> Don’t count it
          </button>
        )}
        {(fix || prefs.foods[l.key]) && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void setFix(r.id, l.ing, null)
              if (prefs.foods[l.key]) rememberFood(l.key, null)
              done('Back to the automatic match')
            }}
          >
            <RotateCcw size={17} /> Back to automatic
          </button>
        )}
      </div>
    </div>
  )
}

function Block({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="ne-block">
      <h3 className="ne-title">{title}</h3>
      {sub && <p className="ne-sub faint">{sub}</p>}
      {children}
    </section>
  )
}

function FoodPicker({ line: l, recipeId, onPicked }: { line: LineOut; recipeId: string; onPicked: (f: Food) => void }) {
  const [q, setQ] = useState(() => l.key || l.ing.name)
  const [remember, setRemember] = useState(true)
  const hits = useMemo(() => searchFoods(q, 8), [q])
  const pick = (f: Food) => {
    void setFix(recipeId, l.ing, { k: 'food', food: f.id })
    if (remember && l.key) rememberFood(l.key, f.id)
    onPicked(f)
  }
  return (
    <Block title="What is it?" sub="Pick the food it is: it counts by the line’s amount.">
      <label className="field ne-search">
        <Search size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search foods: “butter”, “chicken thigh”" enterKeyHint="search" aria-label="Search foods" />
      </label>
      <ul className="ne-hits">
        {hits.map((h) => (
          <li key={h.food.id}>
            <button type="button" className={`ne-hit press ${l.food?.id === h.food.id ? 'on' : ''}`} onClick={() => pick(h.food)}>
              <span className="ne-hit-name">{h.food.name}</span>
              <span className="ne-hit-sub faint">
                {kcal(h.food.v[0])} kcal per 100 g{h.food.est ? ' · estimate' : ''}
              </span>
              {l.food?.id === h.food.id && <Check size={17} className="ne-hit-on" />}
            </button>
          </li>
        ))}
        {!hits.length && <li className="ne-none faint">No food by that name. Try one word, or type its values below.</li>}
      </ul>
      {l.key && (
        <label className="ne-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          <span>Use this for “{l.ing.name}” in all my recipes</span>
        </label>
      )}
    </Block>
  )
}

function ValuesForm({ line: l, amount, folded, onSave }: { line: LineOut; amount: string; folded: boolean; onSave: (n: [number, number, number, number, number, number, number]) => void }) {
  const [open, setOpen] = useState(!folded)
  if (!open)
    return (
      <button type="button" className="btn btn-soft ne-unfold" onClick={() => { buzz('light'); setOpen(true) }}>
        Type its values in instead
      </button>
    )
  return <ValuesFields line={l} amount={amount} onSave={onSave} />
}

function ValuesFields({ line: l, amount, onSave }: { line: LineOut; amount: string; onSave: (n: [number, number, number, number, number, number, number]) => void }) {
  const start = l.fix && (l.fix.k === 'own' || l.fix.k === 'ai') ? l.fix.n : l.n
  const [vals, setVals] = useState<string[]>(() => (start ? start.map((x) => (x ? String(Math.round(x * 10) / 10) : '')) : ['', '', '', '', '', '', '']))
  const nums = vals.map((v) => {
    const n = parseFloat(v.replace(',', '.'))
    return Number.isFinite(n) && n >= 0 ? n : 0
  }) as [number, number, number, number, number, number, number]
  const ok = nums[0] > 0
  return (
    <Block title="Or type what it adds" sub={<>For {amount}, the whole line (from the package label, for example).</>}>
      <div className="ne-values">
        {VALUE_FIELDS.map(([unit, label], i) => (
          <label key={label} className="ne-value">
            <span>{label}</span>
            <span className="ne-value-in">
              <input
                inputMode="decimal"
                value={vals[i]}
                onChange={(e) => setVals((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
                aria-label={`${label} in ${unit}`}
                placeholder="0"
              />
              <small>{unit}</small>
            </span>
          </label>
        ))}
      </div>
      <button type="button" className="btn btn-primary btn-block" disabled={!ok} onClick={() => onSave(nums)}>
        Save these values
      </button>
    </Block>
  )
}

function PriceForm({ line: l, prefs }: { line: LineOut; prefs: Prefs }) {
  const food = l.food
  const q = amountOf(l.ing)
  const lineUnit = l.ing.unit ?? 'each'
  // a matched food: its price per pound, piece, can...; an unmatched one: what this line's unit costs
  const key = food ? food.id : namePriceKey(l.key)
  const current = food ? priceFor(food, prefs) : { price: prefs.prices[key], mine: !!prefs.prices[key] }
  const [usd, setUsd] = useState(() => (current.price ? String(current.price[0]) : ''))
  const units: string[] = food ? PRICE_UNITS.filter((u) => gramsPerPriceUnit(u, food) != null) : [lineUnit]
  const [per, setPer] = useState<string>(() => (current.price?.[1] && units.includes(current.price[1]) ? current.price[1] : units[0]))
  const value = parseFloat(usd.replace(',', '.').replace('$', ''))
  const valid = Number.isFinite(value) && value >= 0
  const preview = valid && food && l.g != null ? (perGram([value, per], food) ?? 0) * (l.g || 0) : valid && q != null ? value * q : null
  if (food == null && q == null) return null
  return (
    <Block
      title="Price"
      sub={
        current.price
          ? `${current.mine ? 'Your price' : 'Typical US price'}: ${money(current.price[0])} per ${current.price[1]}${l.c != null ? `, so this line is about ${money(l.c)}` : ''}.`
          : 'What does it cost? It’s remembered for next time.'
      }
    >
      <div className="ne-price">
        <label className="field ne-price-in">
          <span className="ne-dollar">$</span>
          <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} aria-label="Price in US dollars" placeholder="0.00" />
        </label>
        <span className="ne-per">per</span>
        <select className="ne-unit" value={per} onChange={(e) => setPer(e.target.value)} aria-label="Price per">
          {units.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      {preview != null && valid && <p className="ne-sub faint">This line: about {money(preview)}</p>}
      <div className="ne-price-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!valid}
          onClick={() => {
            setPrice(key, [Math.round(value * 100) / 100, per])
            buzz('success')
            toast({ text: 'Price saved for next time', icon: 'check' }, 2200)
          }}
        >
          Save my price
        </button>
        {current.mine && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setPrice(key, null)
              setUsd(food?.p ? String(food.p[0]) : '')
              if (food?.p) setPer(food.p[1])
              buzz('light')
            }}
          >
            Use the typical price
          </button>
        )}
      </div>
    </Block>
  )
}

