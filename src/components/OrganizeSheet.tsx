// "Organize your recipes": the review behind "Organize for me". Every recipe in no cookbook (or the ones picked in
// select mode) with the cookbooks suggested for it pre-selected, grouped by cookbook, with new cookbooks proposed for
// recipes nothing fits. One button files them all, in one change with one Undo, and their photos fly to the shelf.
// A full-height sheet on a phone; a panel docked on the right on a wide screen, beside the shelf it fills.
// Loaded on first use (OrganizeDoors.tsx); Claude's part loads only with a key (lib/organize/claude.ts).
import { AnimatePresence, motion } from 'motion/react'
import { Check, CircleAlert, Plus, Smartphone, Sparkles, WandSparkles, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Collection, ID, Recipe } from '../types'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { Sheet, overlayRoot } from './Sheet'
import { RecipeImage } from './RecipeImage'
import { CollectionIcon } from './CollectionIcon'
import { closeOrganize, isFiled, unfiledIds, useOrganize } from '../lib/organize/store'
import { organize } from '../lib/organize/run'
import type { Idea, Plan } from '../lib/organize/offline'
import { landFiled, type Flight } from '../lib/organize/finish'
import { takeSnapshot } from '../lib/safety'
import { bestGuess } from '../lib/organize/score'
import { useBackHandler } from '../lib/back'
import { useWide } from '../lib/useWide'
import { useReduceMotion } from '../lib/motionPref'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import './OrganizeSheet.css'

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const NEW = 'new:'

export default function OrganizeLayer() {
  const open = useOrganize((s) => s.open)
  const wide = useWide()
  if (wide) return <Dock open={open} />
  return (
    <Sheet open={open} onClose={closeOrganize} size="full" className="org-sheet" title="Organize your recipes">
      <Review />
    </Sheet>
  )
}

/** Wide: a panel on the right; the screen beside it makes room (html.organize-docked) and stays in view. */
function Dock({ open }: { open: boolean }) {
  const reduce = useReduceMotion()
  useBackHandler(open, closeOrganize)
  useEffect(() => {
    if (!open) return
    const root = document.documentElement
    root.classList.add('organize-docked')
    // Leaving the screen it organizes (another tab, a pushed screen) closes it.
    const off = useNav.subscribe((s, prev) => {
      if (s.tab !== prev.tab || s.stack.length > prev.stack.length) closeOrganize()
    })
    return () => {
      off()
      root.classList.remove('organize-docked')
    }
  }, [open])
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.aside
          key="dock"
          className="org-dock"
          role="dialog"
          aria-label="Organize your recipes"
          initial={reduce ? { opacity: 0 } : { x: '104%' }}
          animate={reduce ? { opacity: 1 } : { x: 0 }}
          exit={reduce ? { opacity: 0 } : { x: '104%', transition: { ...spring.sheet, restDelta: 2 } }}
          transition={reduce ? { duration: 0.16 } : spring.sheet}
        >
          <header className="org-dock-head">
            <div className="org-dock-title">
              <span className="kicker">Organize for me</span>
              <h2 className="display">Organize your recipes</h2>
            </div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={() => (buzz('light'), closeOrganize())}>
              <X size={22} strokeWidth={2.4} />
            </button>
          </header>
          <div className="org-dock-body scroll-y">
            <Review />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>,
    overlayRoot(),
  )
}

// ---------------------------------------------------------------------------------------------------------------
// The review
// ---------------------------------------------------------------------------------------------------------------

interface Run {
  /** counts runs, so a late timer knows whether its run is still the one going */
  n: number
  busy: boolean
  done: number
  total: number
  claude: boolean
}

function Review() {
  const scope = useOrganize((s) => s.ids)
  const recipes = useData((s) => s.recipes)
  const collections = useData((s) => s.collections)
  const apiKey = useData((s) => s.settings.aiKey?.trim() ?? '')
  const cols = useMemo(() => Object.values(collections).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt), [collections])

  // Who is in the review, fixed as it opens: every recipe in no cookbook, or the ones picked in select mode.
  const [base] = useState<ID[]>(() => scope ?? unfiledIds(recipes, collections))
  const unfiledScope = !scope
  const [extra, setExtra] = useState<ID[]>(() => (unfiledScope && base.length === 0 ? filedIds() : []))
  const also = extra.length > 0
  const targets = useMemo(() => [...base, ...extra], [base, extra])
  /** recipes that were filed already when they joined the review: they only ever gain cookbooks */
  const wasFiled = useMemo(() => new Set(targets.filter((id) => recipes[id] && isFiled(recipes[id], collections))), [targets]) // eslint-disable-line react-hooks/exhaustive-deps

  const [plans, setPlans] = useState<Record<ID, Plan>>({})
  const [ideas, setIdeas] = useState<Idea[]>([])
  const [ideaOn, setIdeaOn] = useState<Record<string, boolean>>({})
  const [sel, setSel] = useState<Record<ID, string[]>>({})
  const [run, setRun] = useState<Run>({ n: 0, busy: false, done: 0, total: 0, claude: false })
  const [note, setNote] = useState<string | null>(null)
  const [source, setSource] = useState<'claude' | 'device' | null>(null)
  const [onlyGuesses, setOnlyGuesses] = useState(false)
  const [picker, setPicker] = useState<ID | null>(null)
  const ctrl = useRef<AbortController | null>(null)
  /** the run whose wait has gone on long enough to show the shimmer */
  const [slow, setSlow] = useState(-1)

  const merge = useCallback((out: Awaited<ReturnType<typeof organize>>, filedAlready: Set<ID>) => {
    // A recipe that is already in a cookbook takes only sure suggestions (and never a new cookbook).
    const plans: Record<ID, Plan> = {}
    for (const [id, p] of Object.entries(out.plans)) {
      if (!filedAlready.has(id)) plans[id] = p
      else if (!p.guess) plans[id] = { ...p, picks: p.picks.filter((x) => !x.id.startsWith(NEW) || out.ideas.some((i) => i.from === 'claude' && `${NEW}${i.key}` === x.id)) }
      else plans[id] = { ...p, picks: [], alternatives: p.alternatives.filter((x) => !x.id.startsWith(NEW)) }
    }
    setPlans((cur) => ({ ...cur, ...plans }))
    setSel((cur) => {
      const next = { ...cur }
      for (const [id, p] of Object.entries(plans)) if (!next[id]) next[id] = p.picks.map((x) => x.id)
      return next
    })
    const used = new Set(Object.values(plans).flatMap((p) => p.picks.map((x) => x.id)))
    setIdeas((cur) => {
      const next = [...cur]
      for (const i of out.ideas) {
        if (!used.has(`${NEW}${i.key}`)) continue
        const at = next.findIndex((x) => x.key === i.key)
        if (at >= 0) next[at] = { ...next[at], recipeIds: [...new Set([...next[at].recipeIds, ...i.recipeIds])] }
        else next.push(i)
      }
      return next
    })
    setIdeaOn((cur) => {
      const next = { ...cur }
      for (const i of out.ideas) if (next[i.key] === undefined) next[i.key] = true
      return next
    })
    setSource((s) => (s === 'claude' || out.source === 'claude' ? 'claude' : 'device'))
    setNote(out.note)
  }, [])

  const start = useCallback(
    (todo: ID[], claude: boolean) => {
      ctrl.current?.abort()
      const c = new AbortController()
      ctrl.current = c
      setRun((r) => ({ n: r.n + 1, busy: true, done: 0, total: todo.length, claude }))
      const data = useData.getState()
      const filedAlready = new Set(todo.filter((id) => data.recipes[id] && isFiled(data.recipes[id], data.collections)))
      organize({
        ids: todo,
        recipes: data.recipes,
        collections: data.collections,
        apiKey: claude ? apiKey : undefined,
        signal: c.signal,
        onProgress: (done, total) => {
          if (!c.signal.aborted) setRun((r) => ({ ...r, done, total }))
        },
      })
        .then((out) => {
          if (c.signal.aborted) return
          merge(out, filedAlready)
          setRun((r) => ({ ...r, busy: false }))
        })
        .catch(() => {
          if (c.signal.aborted) return
          // Never leave the review empty-handed: the phone's own suggestions.
          void organize({ ids: todo, recipes: data.recipes, collections: data.collections }).then((out) => {
            merge(out, filedAlready)
            setRun((r) => ({ ...r, busy: false }))
          })
        })
    },
    [apiKey, merge],
  )

  // Suggestions for every recipe in the review that has none yet (on opening, and when "also" brings more in).
  useEffect(() => {
    const todo = targets.filter((id) => !plans[id] && useData.getState().recipes[id])
    if (todo.length) start(todo, !!apiKey)
  }, [targets]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ctrl.current?.abort(), [])
  // The shimmer only for a wait you'd notice (the phone's suggestions are instant).
  useEffect(() => {
    if (!run.busy) return
    const n = run.n
    const t = setTimeout(() => setSlow(n), 140)
    return () => clearTimeout(t)
  }, [run.busy, run.n])

  const sortHere = () => {
    buzz('light')
    const todo = targets.filter((id) => !plans[id])
    start(todo, false)
  }

  // ---- what is chosen
  const ideaByKey = useMemo(() => new Map(ideas.map((i) => [i.key, i])), [ideas])
  const effective = useCallback(
    (id: ID) => (sel[id] ?? []).filter((t) => (t.startsWith(NEW) ? ideaOn[t.slice(NEW.length)] && ideaByKey.has(t.slice(NEW.length)) : !!collections[t])),
    [sel, ideaOn, ideaByKey, collections],
  )
  const rows = useMemo(() => targets.filter((id) => plans[id] && recipes[id]), [targets, plans, recipes])
  const needs = useMemo(() => rows.filter((id) => !isFiled(recipes[id], collections) && effective(id).length === 0), [rows, recipes, collections, effective])
  const changes = useMemo(() => {
    const out: Record<ID, string[]> = {}
    for (const id of rows) {
      const add = effective(id).filter((t) => t.startsWith(NEW) || !recipes[id].collectionIds.includes(t))
      if (add.length) out[id] = add
    }
    return out
  }, [rows, effective, recipes])
  const fileCount = Object.keys(changes).length
  const bookCount = new Set(Object.values(changes).flat()).size
  const newCount = new Set(Object.values(changes).flat().filter((t) => t.startsWith(NEW))).size
  const guesses = rows.filter((id) => plans[id].guess && !wasFiled.has(id))
  const quiet = rows.filter((id) => wasFiled.has(id) && !plans[id].picks.length).length

  // Groups: by each recipe's first suggestion. Existing cookbooks biggest first, then the new ones.
  const groups = useMemo(() => {
    const by = new Map<string, ID[]>()
    for (const id of rows) {
      const g = plans[id].picks[0]?.id
      if (!g) continue
      if (onlyGuesses && !(plans[id].guess && !wasFiled.has(id))) continue
      by.set(g, [...(by.get(g) ?? []), id])
    }
    const order = (k: string) => (k.startsWith(NEW) ? 1 : 0)
    return [...by.entries()].sort((a, b) => order(a[0]) - order(b[0]) || b[1].length - a[1].length)
  }, [rows, plans, onlyGuesses, wasFiled])

  // ---- changing the choice
  const toggle = useCallback((id: ID, target: string) => {
    buzz('selection')
    setSel((cur) => {
      const list = cur[id] ?? []
      return { ...cur, [id]: list.includes(target) ? list.filter((t) => t !== target) : [...list, target] }
    })
  }, [])
  const add = useCallback((id: ID, target: string) => {
    buzz('selection')
    setSel((cur) => ({ ...cur, [id]: [...new Set([...(cur[id] ?? []), target])] }))
    setPicker(null)
  }, [])
  const setGroup = (key: string, ids: ID[], on: boolean) => {
    buzz('selection')
    setSel((cur) => {
      const next = { ...cur }
      for (const id of ids) {
        const list = next[id] ?? []
        next[id] = on ? [...new Set([...list, key])] : list.filter((t) => t !== key)
      }
      return next
    })
  }
  const setIdea = (key: string, on: boolean) => {
    buzz('selection')
    setIdeaOn((cur) => ({ ...cur, [key]: on }))
  }

  /** Every recipe still without a cookbook goes into its best guess. */
  const fillGuesses = () => {
    buzz('medium')
    const turnOn: string[] = []
    const { recipes: rs, collections: cs } = useData.getState()
    setSel((cur) => {
      const next = { ...cur }
      for (const id of needs) {
        const p = plans[id]
        const options = [...p.picks, ...p.alternatives].map((x) => x.id)
        const existing = options.find((t) => !t.startsWith(NEW) && cs[t])
        const onIdea = options.find((t) => t.startsWith(NEW) && ideaOn[t.slice(NEW.length)])
        let pick = existing ?? onIdea
        if (!pick) pick = bestGuess(rs[id], rs, cs)?.collectionId
        if (!pick) {
          const idea = options.find((t) => t.startsWith(NEW)) ?? (ideas[0] ? `${NEW}${ideas[0].key}` : undefined)
          if (idea) {
            turnOn.push(idea.slice(NEW.length))
            pick = idea
          }
        }
        if (pick) next[id] = [...new Set([...(next[id] ?? []), pick])]
      }
      return next
    })
    if (turnOn.length) setIdeaOn((cur) => ({ ...cur, ...Object.fromEntries(turnOn.map((k) => [k, true])) }))
  }

  const body = useRef<HTMLDivElement>(null)
  const apply = () => {
    if (!fileCount || needs.length) return
    const create = ideas.filter((i) => ideaOn[i.key]).map((i) => ({ key: i.key, name: i.name, color: i.color, icon: i.icon }))
    // The photos as they are on screen now, before the review closes.
    const thumbs = [...(body.current?.querySelectorAll<HTMLElement>('[data-org-thumb]') ?? [])].filter((el) => changes[el.dataset.orgThumb!])
    // An earlier copy first (Settings > Your data > Earlier copies), as before any change this big.
    void takeSnapshot('organize', useData.getState())
    const { filed, created, undo } = useData.getState().fileRecipes(changes, create)
    if (!filed) return
    const resolve = (t: string) => (t.startsWith(NEW) ? created[t.slice(NEW.length)] : t)
    const flights = thumbs
      .map((el): Flight | null => {
        const target = resolve(changes[el.dataset.orgThumb!][0])
        return target ? { el, target } : null
      })
      .filter((f): f is Flight => !!f)
    const made = Object.keys(created).length
    buzz('success')
    closeOrganize()
    toast(
      {
        text: `Filed ${plural(filed, 'recipe')} into ${plural(bookCount, 'cookbook')}${made ? ` (${made} new)` : ''}`,
        icon: 'check',
        action: { label: 'Undo', run: undo },
      },
      8000,
    )
    landFiled(flights)
  }

  const turnAlso = (on: boolean) => {
    buzz('selection')
    setExtra(on ? filedIds().filter((id) => !base.includes(id)) : [])
    if (!on) setOnlyGuesses(false)
  }

  const thinking = run.busy && slow === run.n
  const empty = !rows.length && !run.busy

  return (
    <div className="org" ref={body}>
      <div className="org-top">
        <div className="org-head">
          <p className="org-sum">
            {rows.length ? (
              <>
                <b>{plural(rows.length - quiet, 'recipe')}</b>
                {guesses.length > 0 && (
                  <>
                    {' · '}
                    <span className="org-sum-guess">{plural(guesses.length, 'best guess', 'best guesses')}</span>
                  </>
                )}
                {quiet > 0 && <span className="faint"> · {quiet} already filed</span>}
              </>
            ) : run.busy ? (
              <b>{plural(run.total, 'recipe')}</b>
            ) : null}
          </p>
          <Source source={source} busy={run.busy} claude={run.claude} />
        </div>
        {!apiKey && !run.busy && (
          <button
            type="button"
            className="org-key"
            onClick={() => {
              buzz('light')
              closeOrganize()
              nav.push({ name: 'settings' })
            }}
          >
            <Sparkles size={14} strokeWidth={2.4} /> Claude can sort these too: add your key in Settings
          </button>
        )}
        {unfiledScope && (
          <button type="button" role="switch" aria-checked={also} className="org-also" onClick={() => turnAlso(!also)}>
            <span className="org-also-text">Also suggest for recipes already in cookbooks</span>
            <span className={`org-switch ${also ? 'on' : ''}`} aria-hidden>
              <motion.span className="org-thumb" layout transition={spring.pill} />
            </span>
          </button>
        )}
        {guesses.length > 0 && rows.length > guesses.length && (
          <div className="org-filter">
            <button type="button" className={`chip ${!onlyGuesses ? 'on' : ''}`} onClick={() => (buzz('selection'), setOnlyGuesses(false))}>
              All {rows.length - quiet}
            </button>
            <button type="button" className={`chip org-chip-guess ${onlyGuesses ? 'on' : ''}`} onClick={() => (buzz('selection'), setOnlyGuesses(true))}>
              Best guesses {guesses.length}
            </button>
          </div>
        )}
        {note && (
          <p className="org-note">
            <CircleAlert size={16} strokeWidth={2.4} /> <span>{note}</span>
          </p>
        )}
      </div>

      {thinking && <Thinking run={run} onDevice={run.claude ? sortHere : undefined} />}

      {empty && (
        <div className="empty org-empty">
          <div className="art">
            <Check size={34} />
          </div>
          <h3>Every recipe is in a cookbook</h3>
          <p>{also ? 'Nothing more to suggest right now.' : 'Turn on “Also suggest” to find more cookbooks for recipes that are filed already.'}</p>
        </div>
      )}

      {(!thinking || rows.length > 0) &&
        groups.map(([key, ids], gi) => {
          const idea = key.startsWith(NEW) ? ideaByKey.get(key.slice(NEW.length)) : undefined
          const col = idea ? undefined : collections[key]
          if (!idea && !col) return null
          return (
            <Group
              key={key}
              index={gi}
              target={key}
              col={col}
              idea={idea}
              ideaOn={idea ? !!ideaOn[idea.key] : true}
              ids={ids}
              sel={sel}
              onGroup={setGroup}
              onIdea={setIdea}
            >
              {ids.map((id, i) => (
                <Row
                  key={id}
                  index={gi * 3 + i}
                  recipe={recipes[id]}
                  plan={plans[id]}
                  selected={sel[id] ?? EMPTY}
                  guess={plans[id].guess && !wasFiled.has(id)}
                  filedIn={wasFiled.has(id) ? recipes[id].collectionIds.map((c) => collections[c]?.name).filter(Boolean) : EMPTY}
                  collections={collections}
                  cols={cols}
                  ideas={ideas}
                  ideaOn={ideaOn}
                  picking={picker === id}
                  needs={needs.includes(id)}
                  onToggle={toggle}
                  onAdd={add}
                  onPicker={setPicker}
                />
              ))}
            </Group>
          )
        })}

      {rows.length > 0 && (
        <div className="org-foot">
          <AnimatePresence mode="popLayout" initial={false}>
            {needs.length > 0 ? (
              <motion.div key="needs" className="org-foot-in" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring.settle}>
                <p className="org-needs">
                  <CircleAlert size={17} strokeWidth={2.4} /> {plural(needs.length, 'recipe')} still {needs.length === 1 ? 'needs' : 'need'} a cookbook
                </p>
                <button type="button" className="btn btn-primary btn-block org-go" onClick={fillGuesses}>
                  <WandSparkles size={18} strokeWidth={2.4} /> Put {needs.length === 1 ? 'it' : 'them'} in my best guesses
                </button>
              </motion.div>
            ) : (
              <motion.div key="file" className="org-foot-in" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring.settle}>
                <button type="button" className="btn btn-primary btn-block org-go holo-ring" disabled={!fileCount || run.busy} onClick={apply}>
                  {fileCount ? `File ${plural(fileCount, 'recipe')}` : 'Nothing to file'}
                </button>
                {fileCount > 0 && (
                  <p className="faint org-foot-sub">
                    into {plural(bookCount, 'cookbook')}
                    {newCount ? `, ${newCount} new` : ''}
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

const EMPTY: string[] = []

/** Every recipe that is in a cookbook, newest first. */
function filedIds(): ID[] {
  const { recipes, collections } = useData.getState()
  return Object.values(recipes)
    .filter((r) => isFiled(r, collections))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => r.id)
}

function Source({ source, busy, claude }: { source: 'claude' | 'device' | null; busy: boolean; claude: boolean }) {
  const viaClaude = busy ? claude : source === 'claude'
  const here = useWide() ? 'On this device' : 'On your phone'
  return (
    <span className={`org-badge ${viaClaude ? 'ai' : ''}`}>
      {viaClaude ? <Sparkles size={14} strokeWidth={2.4} /> : <Smartphone size={14} strokeWidth={2.4} />}
      {viaClaude ? 'By Claude' : here}
    </span>
  )
}

/** While Claude thinks: a shimmer of rows to come, and how far it has got. */
function Thinking({ run, onDevice }: { run: Run; onDevice?: () => void }) {
  const here = useWide() ? 'this device' : 'this phone'
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0
  return (
    <div className="org-thinking" aria-live="polite">
      <div className="org-progress">
        <span className="org-progress-text">
          {run.claude ? (
            <>
              <Sparkles size={15} strokeWidth={2.4} /> Claude is reading your recipes
            </>
          ) : (
            'Sorting your recipes'
          )}
        </span>
        <span className="faint">{run.total > 0 && run.claude ? `${run.done} of ${run.total}` : ''}</span>
      </div>
      <div className="org-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <span className="org-bar-fill" style={{ transform: `scaleX(${Math.max(0.04, pct / 100)})` }} />
      </div>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="org-row org-ghost" style={{ '--i': i } as CSSProperties} aria-hidden>
          <span className="org-thumb-img org-shimmer" />
          <span className="org-ghost-lines">
            <span className="org-shimmer" style={{ width: `${70 - i * 7}%` }} />
            <span className="org-shimmer" style={{ width: `${42 + (i % 2) * 14}%` }} />
          </span>
        </div>
      ))}
      {onDevice && (
        <button type="button" className="org-here" onClick={onDevice}>
          <Smartphone size={15} strokeWidth={2.4} /> Sort on {here} instead
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// A group: one suggested cookbook (or a new one) and its recipes
// ---------------------------------------------------------------------------------------------------------------

function Group({
  index, target, col, idea, ideaOn, ids, sel, onGroup, onIdea, children,
}: {
  index: number
  target: string
  col?: Collection
  idea?: Idea
  ideaOn: boolean
  ids: ID[]
  sel: Record<ID, string[]>
  onGroup: (key: string, ids: ID[], on: boolean) => void
  onIdea: (key: string, on: boolean) => void
  children: ReactNode
}) {
  const color = col?.color ?? idea?.color ?? '#9d7fff'
  const chosen = ids.filter((id) => sel[id]?.includes(target)).length
  const all = chosen === ids.length
  return (
    <section className={`org-group ${idea ? 'idea' : ''} ${idea && !ideaOn ? 'off' : ''}`} style={{ '--c': color, '--gi': index } as CSSProperties}>
      <header className="org-group-head">
        <span className="org-group-icon" aria-hidden>
          <CollectionIcon name={col?.icon ?? idea?.icon} size={17} strokeWidth={2.4} />
        </span>
        <span className="org-group-name">
          {idea && <span className="org-new">New cookbook</span>}
          <b>{col?.name ?? idea?.name}</b>
        </span>
        <span className="org-group-count" aria-label={`${chosen} of ${ids.length} selected`}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.b key={chosen} initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }} transition={{ duration: 0.14 }}>
              {chosen}
            </motion.b>
          </AnimatePresence>
          {chosen !== ids.length && <span className="faint">/{ids.length}</span>}
        </span>
        {idea ? (
          <button type="button" role="switch" aria-checked={ideaOn} className="org-create" onClick={() => onIdea(idea.key, !ideaOn)}>
            Create
            <span className={`org-switch sm ${ideaOn ? 'on' : ''}`} aria-hidden>
              <motion.span className="org-thumb" layout transition={spring.pill} />
            </span>
          </button>
        ) : (
          <button type="button" className="org-all" onClick={() => onGroup(target, ids, !all)}>
            {all ? 'None' : 'All'}
          </button>
        )}
      </header>
      <div className="org-rows">{children}</div>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// A recipe: its photo and title, its cookbooks as chips (tap to toggle), + for any other
// ---------------------------------------------------------------------------------------------------------------

const Row = memo(function Row({
  index, recipe, plan, selected, guess, filedIn, collections, cols, ideas, ideaOn, picking, needs, onToggle, onAdd, onPicker,
}: {
  index: number
  recipe: Recipe
  plan: Plan
  selected: string[]
  guess: boolean
  filedIn: string[]
  collections: Record<ID, Collection>
  cols: Collection[]
  ideas: Idea[]
  ideaOn: Record<string, boolean>
  picking: boolean
  needs: boolean
  onToggle: (id: ID, target: string) => void
  onAdd: (id: ID, target: string) => void
  onPicker: (id: ID | null) => void
}) {
  // Its chips: what is selected, then the suggestions not taken (a tap away).
  const chips = [...new Set([...plan.picks.map((p) => p.id), ...selected, ...plan.alternatives.map((p) => p.id)])].filter(
    (t) => (t.startsWith(NEW) ? ideas.some((i) => `${NEW}${i.key}` === t) : !!collections[t] && !recipe.collectionIds.includes(t)),
  )
  const others: { id: string; name: string; color: string; icon?: string }[] = [
    ...cols.filter((c) => !chips.includes(c.id) && !recipe.collectionIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name, color: c.color, icon: c.icon })),
    ...ideas.filter((i) => ideaOn[i.key] && !chips.includes(`${NEW}${i.key}`)).map((i) => ({ id: `${NEW}${i.key}`, name: i.name, color: i.color, icon: i.icon })),
  ]
  return (
    <div className={`org-row ${needs ? 'needs' : ''}`} style={{ '--i': Math.min(index, 14) } as CSSProperties}>
      <span className="org-thumb-img" data-org-thumb={recipe.id}>
        <RecipeImage image={recipe.image} color={recipe.imageColor} />
      </span>
      <div className="org-row-main">
        <div className="org-row-title">
          <b>{recipe.title}</b>
          {guess && <span className="org-guess">Best guess</span>}
        </div>
        {filedIn.length > 0 && <span className="faint org-in">In {filedIn.join(', ')}</span>}
        <div className="org-chips scroll-x">
          {chips.map((t) => {
            const idea = t.startsWith(NEW) ? ideas.find((i) => `${NEW}${i.key}` === t) : undefined
            const c = idea ? undefined : collections[t]
            const on = selected.includes(t)
            const dead = !!idea && !ideaOn[idea.key]
            return (
              <button
                key={t}
                type="button"
                className={`org-chip ${on ? 'on' : ''} ${idea ? 'idea' : ''} ${dead ? 'dead' : ''}`}
                style={{ '--c': c?.color ?? idea?.color } as CSSProperties}
                aria-pressed={on}
                onClick={() => onToggle(recipe.id, t)}
              >
                <span className="org-chip-mark" aria-hidden>
                  {on ? <Check size={13} strokeWidth={3.2} /> : <CollectionIcon name={c?.icon ?? idea?.icon} size={13} strokeWidth={2.4} />}
                </span>
                {c?.name ?? idea?.name}
              </button>
            )
          })}
          {others.length > 0 && (
            <button
              type="button"
              className={`org-chip org-plus ${picking ? 'open' : ''}`}
              aria-label={`Another cookbook for ${recipe.title}`}
              aria-expanded={picking}
              onClick={() => {
                buzz('selection')
                onPicker(picking ? null : recipe.id)
              }}
            >
              <Plus size={15} strokeWidth={2.8} />
            </button>
          )}
        </div>
        <AnimatePresence initial={false}>
          {picking && (
            <motion.div
              className="org-picker"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="org-picker-in">
                {others.map((o) => (
                  <button key={o.id} type="button" className="org-chip" style={{ '--c': o.color } as CSSProperties} onClick={() => onAdd(recipe.id, o.id)}>
                    <span className="org-chip-mark" aria-hidden>
                      <CollectionIcon name={o.icon} size={13} strokeWidth={2.4} />
                    </span>
                    {o.name}
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
})
