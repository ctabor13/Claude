import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useScroll, useTransform, type PanInfo } from 'motion/react'
import {
  Beef, CalendarDays, Carrot, Check, CheckCheck, ChevronDown, Croissant, CupSoda, Fish, Milk, MoreHorizontal, Package,
  Plus, Share2, ShoppingBasket, Snowflake, Soup, Sparkles, SprayCan, Trash2, Undo2, Wheat,
} from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AisleKey, GroceryItem } from '../types'
import { useData } from '../store/data'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'
import { Sheet } from '../components/Sheet'
import { AISLE_LABELS, AISLE_ORDER, formatQuantity, unitLabel } from '../lib/parse'
import { share } from '../lib/platform'
import { plural } from '../lib/format'
import { buzz } from '../lib/haptics'
import './Groceries.css'

/* ------------------------------------------------------------------------------------------------
 * SwipeRow: a row that follows the finger horizontally and reveals a coloured action underneath.
 * Past ~35% of its width the action arms (icon pops, haptic tick); releasing commits it.
 * Shared with the planner (Plan.tsx imports it).
 * ---------------------------------------------------------------------------------------------- */

export interface SwipeAction {
  icon: ReactNode
  label: string
  tone: 'basil' | 'danger'
  /** Slide the row off-screen before committing (delete). Otherwise it springs back (check). */
  dismiss?: boolean
  onCommit: () => void
}

const SWIPE_THRESHOLD = 0.35

export function SwipeRow({
  children,
  onRight,
  onLeft,
  className = '',
}: {
  children: ReactNode
  /** action for a swipe to the right (revealed on the left edge) */
  onRight?: SwipeAction
  /** action for a swipe to the left (revealed on the right edge) */
  onLeft?: SwipeAction
  className?: string
}) {
  const x = useMotionValue(0)
  const ref = useRef<HTMLDivElement>(null)
  const width = useRef(0)
  const armedRef = useRef<-1 | 0 | 1>(0)
  const [armed, setArmed] = useState<-1 | 0 | 1>(0)
  const dragged = useRef(false)

  const w = () => width.current || ref.current?.offsetWidth || 360
  const progress = (v: number) => Math.min(1, Math.abs(v) / (w() * SWIPE_THRESHOLD))
  // Each background only paints the strip the row has uncovered, so translucent (glass) rows never show it through.
  const rightClip = useTransform(x, (v) => `inset(0 calc(100% - ${Math.max(0, v)}px) 0 0)`)
  const leftClip = useTransform(x, (v) => `inset(0 0 0 calc(100% - ${Math.max(0, -v)}px))`)
  const rightIcon = useTransform(x, (v) => (v > 0 ? 0.55 + 0.45 * progress(v) : 0.55))
  const leftIcon = useTransform(x, (v) => (v < 0 ? 0.55 + 0.45 * progress(v) : 0.55))

  const arm = (a: -1 | 0 | 1) => {
    if (a === armedRef.current) return
    armedRef.current = a
    setArmed(a)
    if (a) buzz('selection')
  }

  const onDragEnd = (_: unknown, info: PanInfo) => {
    setTimeout(() => (dragged.current = false), 60)
    const v = x.get()
    const dir = v > 0 ? 1 : -1
    const action = v > 0 ? onRight : v < 0 ? onLeft : undefined
    const flung = Math.abs(info.velocity.x) > 800 && Math.sign(info.velocity.x) === dir && Math.abs(v) > 48
    if (!action || (progress(v) < 1 && !flung)) {
      arm(0)
      return // the drag constraints spring it back
    }
    if (action.dismiss) {
      armedRef.current = dir
      setArmed(dir)
      animate(x, dir * (w() + 24), { type: 'spring', stiffness: 520, damping: 48, velocity: info.velocity.x, restDelta: 2 }).then(
        action.onCommit,
      )
    } else {
      arm(0)
      animate(x, 0, { type: 'spring', stiffness: 560, damping: 32, velocity: info.velocity.x })
      action.onCommit()
    }
  }

  return (
    <div ref={ref} className={`swipe ${className}`} data-swipe="">
      {onRight && (
        <motion.div className={`swipe-bg swipe-bg-r tone-${onRight.tone} ${armed === 1 ? 'armed' : ''}`} style={{ clipPath: rightClip }} aria-hidden>
          <motion.span className="swipe-icon" style={{ scale: rightIcon }}>
            <motion.span animate={{ scale: armed === 1 ? 1.22 : 1 }} transition={{ type: 'spring', stiffness: 700, damping: 14 }}>
              {onRight.icon}
            </motion.span>
          </motion.span>
          <span className="swipe-label">{onRight.label}</span>
        </motion.div>
      )}
      {onLeft && (
        <motion.div className={`swipe-bg swipe-bg-l tone-${onLeft.tone} ${armed === -1 ? 'armed' : ''}`} style={{ clipPath: leftClip }} aria-hidden>
          <span className="swipe-label">{onLeft.label}</span>
          <motion.span className="swipe-icon" style={{ scale: leftIcon }}>
            <motion.span animate={{ scale: armed === -1 ? 1.22 : 1 }} transition={{ type: 'spring', stiffness: 700, damping: 14 }}>
              {onLeft.icon}
            </motion.span>
          </motion.span>
        </motion.div>
      )}
      <motion.div
        className="swipe-fg"
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: onLeft ? 1 : 0.06, right: onRight ? 1 : 0.06 }}
        dragMomentum={false}
        dragTransition={{ bounceStiffness: 600, bounceDamping: 38 }}
        onDragStart={() => {
          dragged.current = true
          width.current = ref.current?.offsetWidth ?? 360
        }}
        onDrag={() => {
          const v = x.get()
          arm(progress(v) >= 1 ? (v > 0 && onRight ? 1 : v < 0 && onLeft ? -1 : 0) : 0)
        }}
        onDragEnd={onDragEnd}
        onClickCapture={(e) => {
          // a drag that ends over the row must not also count as a tap
          if (dragged.current) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        {children}
      </motion.div>
    </div>
  )
}

/* ------------------------------------------------------------------------------------------------
 * Shopping list
 * ---------------------------------------------------------------------------------------------- */

type Loc = 'list' | 'checked'

const AISLE_ICONS: Partial<Record<AisleKey, typeof Carrot>> = {
  produce: Carrot,
  meat: Beef,
  seafood: Fish,
  dairy: Milk,
  bakery: Croissant,
  pantry: Wheat,
  spices: Sparkles,
  canned: Soup,
  condiments: Package,
  frozen: Snowflake,
  beverages: CupSoda,
  household: SprayCan,
}

const COLLAPSE = {
  height: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
  opacity: { duration: 0.2 },
  y: { type: 'spring', stiffness: 500, damping: 40 },
} as const

/** How long a ticked row lingers in place (check + strike-through) before it moves to "Checked". */
const CHECK_BEAT = 650
const UNCHECK_BEAT = 320

export function qtyText(g: Pick<GroceryItem, 'quantity' | 'unit'>): string | null {
  if (g.quantity == null) return g.unit ? unitLabel(g.unit, null) : null
  const q = formatQuantity(g.quantity)
  const u = g.unit ? unitLabel(g.unit, g.quantity) : ''
  return u ? `${q} ${u}` : q
}

function sourceText(g: GroceryItem): string | null {
  if (!g.sources.length) return null
  if (g.sources.length === 1) return `for ${g.sources[0].title}`
  return `${g.sources.length} recipes`
}

function aisleLabel(a: AisleKey) {
  return AISLE_LABELS[a] ?? a.charAt(0).toUpperCase() + a.slice(1)
}

export function Groceries() {
  const items = useData((s) => s.groceries)

  // Rows ticked a moment ago stay where they were for a beat so the check and strike-through read.
  const [hold, setHold] = useState<Map<string, Loc>>(() => new Map())
  const holdRef = useRef(hold)
  holdRef.current = hold
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const checkedAt = useRef(new Map<string, number>())

  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const [showChecked, setShowChecked] = useState(true)
  const [menu, setMenu] = useState(false)
  const [text, setText] = useState('')
  const [added, setAdded] = useState<{ id: number; text: string } | null>(null)

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const [compact, setCompact] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)
  useMotionValueEvent(scrollY, 'change', (v) => {
    setCompact(v > 64)
    // Aisle headers only get a backdrop while pinned, so they never band the atmosphere behind the list.
    const sc = scroller.current
    const bar = barRef.current
    if (!sc || !bar) return
    // offsetHeight, not the rect: the bar slides in with a transform
    const line = sc.getBoundingClientRect().top + bar.offsetHeight + 0.5
    sc.querySelectorAll<HTMLElement>('.gro-aisle-head').forEach((h) => {
      h.classList.toggle('stuck', h.getBoundingClientRect().top <= line)
    })
  })

  useEffect(() => {
    const t = timers.current
    return () => t.forEach((id) => clearTimeout(id))
  }, [])

  const { groups, done, listCount } = useMemo(() => {
    const byAisle = new Map<AisleKey, GroceryItem[]>()
    const done: GroceryItem[] = []
    let listCount = 0
    for (const g of items) {
      const loc = hold.get(g.id) ?? (g.checked ? 'checked' : 'list')
      if (loc === 'checked') {
        done.push(g)
        continue
      }
      listCount++
      const arr = byAisle.get(g.aisle)
      if (arr) arr.push(g)
      else byAisle.set(g.aisle, [g])
    }
    const order = [...AISLE_ORDER, ...[...byAisle.keys()].filter((a) => !AISLE_ORDER.includes(a))]
    const groups = order.filter((a) => byAisle.has(a)).map((a) => [a, byAisle.get(a)!] as const)
    // most recently ticked first; older ones keep list order
    const at = checkedAt.current
    done.sort((a, b) => (at.get(b.id) ?? 0) - (at.get(a.id) ?? 0))
    return { groups, done, listCount }
  }, [items, hold])

  const total = items.length
  const checkedCount = useMemo(() => items.reduce((n, g) => n + (g.checked ? 1 : 0), 0), [items])
  const remaining = total - checkedCount
  const allDone = total > 0 && listCount === 0

  // A little celebration when the last thing goes in the basket.
  const wasAllDone = useRef(allDone)
  useEffect(() => {
    if (allDone && !wasAllDone.current) buzz('success')
    wasAllDone.current = allDone
  }, [allDone])

  const toggle = useCallback((id: string, haptic = true) => {
    const g = useData.getState().groceries.find((x) => x.id === id)
    if (!g) return
    if (haptic) buzz('selection')
    const shownIn: Loc = holdRef.current.get(id) ?? (g.checked ? 'checked' : 'list')
    useData.getState().toggleGrocery(id)
    if (!g.checked) checkedAt.current.set(id, Date.now())
    setHold((m) => new Map(m).set(id, shownIn))
    const prev = timers.current.get(id)
    if (prev) clearTimeout(prev)
    timers.current.set(
      id,
      setTimeout(
        () => {
          timers.current.delete(id)
          setHold((m) => {
            const n = new Map(m)
            n.delete(id)
            return n
          })
        },
        shownIn === 'list' ? CHECK_BEAT : UNCHECK_BEAT,
      ),
    )
  }, [])

  const remove = useCallback((id: string) => {
    const g = useData.getState().groceries.find((x) => x.id === id)
    if (!g) return
    const undo = useData.getState().removeGrocery(id)
    buzz('warning')
    toast({ text: `Removed ${g.name}`, icon: 'trash', action: { label: 'Undo', run: undo } })
  }, [])

  const addText = (e: { preventDefault(): void }) => {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    const before = new Set(useData.getState().groceries.map((g) => g.id))
    useData.getState().addGroceryText(t)
    const fresh = useData.getState().groceries.filter((g) => !before.has(g.id))
    setText('')
    if (!fresh.length) return
    buzz('success')
    setFresh(new Set(fresh.map((g) => g.id)))
    setAdded({
      id: Date.now(),
      text:
        fresh.length === 1
          ? `Added ${fresh[0].name} to ${aisleLabel(fresh[0].aisle)}`
          : `Added ${fresh.length} items`,
    })
  }

  useEffect(() => {
    if (!added) return
    const t = setTimeout(() => {
      setAdded(null)
      setFresh(new Set())
    }, 2600)
    return () => clearTimeout(t)
  }, [added])

  const clearChecked = () => {
    const n = useData.getState().groceries.filter((g) => g.checked).length
    if (!n) return
    const undo = useData.getState().clearCheckedGroceries()
    buzz('warning')
    toast({ text: `Cleared ${plural(n, 'checked item')}`, icon: 'trash', action: { label: 'Undo', run: undo } })
  }

  const clearAll = () => {
    const n = useData.getState().groceries.length
    if (!n) return
    const undo = useData.getState().clearGroceries()
    buzz('warning')
    toast({ text: `Cleared ${plural(n, 'item')}`, icon: 'trash', action: { label: 'Undo', run: undo } })
  }

  const shareList = async () => {
    const left = useData.getState().groceries.filter((g) => !g.checked)
    if (!left.length) {
      toast({ text: 'Nothing left to buy', icon: 'info' })
      return
    }
    const lines: string[] = ['Shopping list']
    const order = [...AISLE_ORDER, ...left.map((g) => g.aisle).filter((a) => !AISLE_ORDER.includes(a))]
    for (const aisle of [...new Set(order)]) {
      const inAisle = left.filter((g) => g.aisle === aisle)
      if (!inAisle.length) continue
      lines.push('', aisleLabel(aisle).toUpperCase())
      for (const g of inAisle) {
        const q = qtyText(g)
        lines.push(`• ${q ? q + ' ' : ''}${g.name}`)
      }
    }
    const res = await share({ title: 'Shopping list', text: lines.join('\n') })
    if (res === 'copied') toast({ text: 'List copied to clipboard', icon: 'check' })
    else if (res === 'failed') toast({ text: "Couldn't share the list", icon: 'info' })
  }

  const kicker =
    total === 0
      ? 'Nothing on it yet'
      : remaining === 0
        ? 'All in the basket'
        : `${plural(remaining, 'item')} to get${checkedCount ? ` · ${checkedCount} in basket` : ''}`

  return (
    <div className="tab-scroll scroll-y gro" ref={scroller} data-tab-scroll="groceries">
      <div className={`gro-bar ${compact ? 'show' : ''}`} ref={barRef}>
        <span className="display">Shopping list</span>
        {remaining > 0 && <span className="gro-bar-n">{remaining}</span>}
      </div>

      <header className="screen-pad gro-head">
        <div className="gro-title-row">
          <div>
            <p className="gro-kicker muted">{kicker}</p>
            <h1 className="display gro-title">Shopping list</h1>
          </div>
          <button type="button" className="icon-btn gro-more" aria-label="List options" onClick={() => setMenu(true)}>
            <MoreHorizontal size={22} strokeWidth={2.4} />
          </button>
        </div>

        {total > 0 && (
          <div className="gro-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={checkedCount}>
            <motion.span
              initial={false}
              animate={{ scaleX: total ? checkedCount / total : 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 32 }}
            />
          </div>
        )}

        <form className="field gro-add" onSubmit={addText}>
          <Plus size={20} strokeWidth={2.6} />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="2 lb chicken, milk, 3 lemons…"
            enterKeyHint="done"
            autoComplete="off"
            aria-label="Add items"
          />
          <AnimatePresence>
            {text.trim() && (
              <motion.button
                type="submit"
                className="gro-add-btn"
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 600, damping: 30 }}
              >
                Add
              </motion.button>
            )}
          </AnimatePresence>
        </form>
        <AnimatePresence>
          {added && (
            <motion.p
              key={added.id}
              className="gro-added"
              initial={{ opacity: 0, y: -6, height: 0 }}
              animate={{ opacity: 1, y: 0, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 38 }}
            >
              <span>
                <Check size={14} strokeWidth={3} /> {added.text}
              </span>
            </motion.p>
          )}
        </AnimatePresence>
      </header>

      {total === 0 ? (
        <EmptyList />
      ) : (
        <>
          <AnimatePresence initial={false} presenceAffectsLayout={false}>
            {allDone && <AllDone key="all-done" onClear={clearChecked} />}
          </AnimatePresence>

          <AnimatePresence initial={false} presenceAffectsLayout={false}>
            {groups.map(([aisle, list]) => {
              const Icon = AISLE_ICONS[aisle] ?? ShoppingBasket
              return (
                <motion.section
                  key={aisle}
                  className="gro-aisle"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={COLLAPSE}
                >
                  <h2 className="gro-aisle-head">
                    <span className="gro-aisle-icon">
                      <Icon size={15} strokeWidth={2.4} />
                    </span>
                    {aisleLabel(aisle)}
                    <span className="gro-aisle-n">{list.length}</span>
                  </h2>
                  <div className="gro-card">
                    <AnimatePresence initial={false} presenceAffectsLayout={false}>
                      {list.map((g) => (
                        <GroceryRow key={g.id} item={g} fresh={fresh.has(g.id)} onToggle={toggle} onDelete={remove} />
                      ))}
                    </AnimatePresence>
                  </div>
                </motion.section>
              )
            })}
          </AnimatePresence>

          <AnimatePresence initial={false} presenceAffectsLayout={false}>
            {done.length > 0 && (
              <motion.section
                key="checked"
                className="gro-done"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={COLLAPSE}
              >
                <div className="gro-done-head">
                  <button
                    type="button"
                    className="gro-done-toggle"
                    aria-expanded={showChecked}
                    onClick={() => {
                      buzz('selection')
                      setShowChecked((v) => !v)
                    }}
                  >
                    <motion.span className="gro-chev" animate={{ rotate: showChecked ? 0 : -90 }} transition={{ type: 'spring', stiffness: 500, damping: 30 }}>
                      <ChevronDown size={18} strokeWidth={2.6} />
                    </motion.span>
                    Checked
                    <span className="gro-aisle-n">{done.length}</span>
                  </button>
                  <button type="button" className="gro-done-clear" onClick={clearChecked}>
                    Clear
                  </button>
                </div>
                <AnimatePresence initial={false} presenceAffectsLayout={false}>
                  {showChecked && (
                    <motion.div
                      key="body"
                      className="gro-card gro-card-done"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={COLLAPSE}
                    >
                      <AnimatePresence initial={false} presenceAffectsLayout={false}>
                        {done.map((g) => (
                          <GroceryRow key={g.id} item={g} fresh={false} onToggle={toggle} onDelete={remove} />
                        ))}
                      </AnimatePresence>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.section>
            )}
          </AnimatePresence>

          {remaining > 0 && <p className="gro-hint faint">Swipe right to tick off, left to remove.</p>}
        </>
      )}

      <Sheet open={menu} onClose={() => setMenu(false)} title="Shopping list">
        <div className="menu">
          <MenuButton
            icon={<Share2 size={20} />}
            label="Share list"
            sub={remaining ? `${plural(remaining, 'item')}, grouped by aisle` : 'Nothing left to buy'}
            disabled={remaining === 0}
            onClick={() => {
              setMenu(false)
              void shareList()
            }}
          />
          <MenuButton
            icon={<CheckCheck size={20} />}
            label="Clear checked"
            sub={checkedCount ? plural(checkedCount, 'item') : 'Nothing checked yet'}
            disabled={checkedCount === 0}
            onClick={() => {
              setMenu(false)
              clearChecked()
            }}
          />
          <MenuButton
            icon={<Trash2 size={20} />}
            label="Clear all"
            sub={total ? plural(total, 'item') : 'The list is empty'}
            danger
            disabled={total === 0}
            onClick={() => {
              setMenu(false)
              clearAll()
            }}
          />
        </div>
      </Sheet>
    </div>
  )
}

const GroceryRow = memo(function GroceryRow({
  item: g,
  fresh,
  onToggle,
  onDelete,
}: {
  item: GroceryItem
  fresh: boolean
  onToggle: (id: string, haptic?: boolean) => void
  onDelete: (id: string) => void
}) {
  const done = g.checked
  const qty = qtyText(g)
  const src = sourceText(g)
  return (
    <motion.div
      className="gro-item"
      initial={{ height: 0, opacity: 0, y: -8 }}
      animate={{ height: 'auto', opacity: 1, y: 0 }}
      exit={{ height: 0, opacity: 0 }}
      transition={COLLAPSE}
    >
      <SwipeRow
        className="gro-swipe"
        onRight={{
          icon: done ? <Undo2 size={22} strokeWidth={2.6} /> : <Check size={24} strokeWidth={3} />,
          label: done ? 'Put back' : 'Got it',
          tone: 'basil',
          onCommit: () => {
            buzz('medium')
            onToggle(g.id, false)
          },
        }}
        onLeft={{
          icon: <Trash2 size={21} strokeWidth={2.4} />,
          label: 'Delete',
          tone: 'danger',
          dismiss: true,
          onCommit: () => onDelete(g.id),
        }}
      >
        <button
          type="button"
          className={`gro-row ${done ? 'done' : ''} ${fresh ? 'fresh' : ''}`}
          aria-pressed={done}
          onClick={() => onToggle(g.id)}
        >
          <motion.span
            className="gro-check"
            initial={false}
            animate={{ scale: done ? [0.82, 1.14, 1] : 1 }}
            transition={{ duration: 0.34, ease: 'easeOut' }}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
              <motion.path
                d="M5 12.5l4.2 4.2L19 7"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={false}
                animate={{ pathLength: done ? 1 : 0, opacity: done ? 1 : 0 }}
                transition={{ pathLength: { duration: 0.26, ease: 'easeOut', delay: done ? 0.05 : 0 }, opacity: { duration: 0.1 } }}
              />
            </svg>
          </motion.span>
          <span className="gro-text">
            <span className="gro-main">
              <span className="gro-strike">
                {qty && <b className="gro-qty">{qty}</b>}
                {qty ? ' ' : ''}
                <span className="gro-name">{g.name}</span>
              </span>
            </span>
            {src && (
              <span className="gro-src" title={g.sources.map((s) => s.title).join(', ')}>
                {src}
              </span>
            )}
          </span>
        </button>
      </SwipeRow>
    </motion.div>
  )
})

function AllDone({ onClear }: { onClear: () => void }) {
  const dots = ['var(--accent)', 'var(--gold)', 'var(--basil)', 'var(--accent)', 'var(--gold)', 'var(--basil)', 'var(--accent)', 'var(--gold)']
  return (
    <motion.div
      className="gro-celebrate-wrap"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={COLLAPSE}
    >
      <div className="gro-celebrate holo-ring">
        <div className="gro-celebrate-art">
          {dots.map((c, i) => {
            const a = (i / dots.length) * Math.PI * 2 - Math.PI / 2
            return (
              <motion.i
                key={i}
                style={{ background: c }}
                initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                animate={{ x: Math.cos(a) * 58, y: Math.sin(a) * 58, scale: [0, 1.2, 0.6], opacity: [1, 1, 0] }}
                transition={{ duration: 0.8, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
              />
            )
          })}
          <motion.span
            className="gro-celebrate-icon"
            initial={{ scale: 0, rotate: -30 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 11, delay: 0.08 }}
          >
            <ShoppingBasket size={36} strokeWidth={2.2} />
          </motion.span>
        </div>
        <h3 className="display">All done. Happy cooking!</h3>
        <p className="muted">Everything on your list is in the basket.</p>
        <motion.button type="button" className="btn btn-soft gro-celebrate-btn" whileTap={{ scale: 0.95 }} onClick={onClear}>
          <CheckCheck size={18} /> Clear checked items
        </motion.button>
      </div>
    </motion.div>
  )
}

function EmptyList() {
  return (
    <motion.div
      className="empty gro-empty"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
    >
      <div className="art">
        <ShoppingBasket size={38} strokeWidth={2} />
      </div>
      <h3>Your list is empty</h3>
      <p>Type a few things above, or build the list from the meals you've planned this week.</p>
      <motion.button
        type="button"
        className="btn btn-primary gro-empty-btn"
        whileTap={{ scale: 0.95 }}
        onClick={() => {
          buzz('light')
          useNav.getState().setTab('plan')
        }}
      >
        <CalendarDays size={18} /> Shop for this week
      </motion.button>
    </motion.div>
  )
}

function MenuButton({
  icon,
  label,
  sub,
  onClick,
  danger,
  disabled,
}: {
  icon: ReactNode
  label: string
  sub?: string
  onClick: () => void
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={`menu-item gro-menu-item ${danger ? 'danger' : ''}`}
      disabled={disabled}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <span className="menu-icon">{icon}</span>
      <span className="gro-menu-text">
        {label}
        {sub && <small>{sub}</small>}
      </span>
    </button>
  )
}
