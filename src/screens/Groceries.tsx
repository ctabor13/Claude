import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'motion/react'
import {
  Beef, CalendarDays, Carrot, Check, CheckCheck, ChevronDown, ChevronRight, Croissant, CupSoda, Fish, ListChecks, Milk, MoreHorizontal, Package,
  Plus, Share2, ShoppingBasket, ShoppingCart, Snowflake, Soup, Sparkles, SprayCan, Tags, Trash2, Undo2, Wheat,
} from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AisleKey, GroceryItem } from '../types'
import { useData } from '../store/data'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'
import { OnDemand, Sheet } from '../components/Sheet'
import { WalmartSheet } from '../components/WalmartSheet'
import { matchKey, useWalmart } from '../lib/walmart'
import { AISLE_LABELS, AISLE_ORDER, formatQuantity, unitLabel } from '../lib/parse'
import { share } from '../lib/platform'
import { plural } from '../lib/format'
import { buzz } from '../lib/haptics'
import { SwipeRow } from '../components/SwipeRow'
import { SelectBar, type BarAction } from '../components/SelectionBar'
import { useHold } from '../lib/useHold'
import { useGrocerySelection } from '../store/selection'
import { membersLine, useHousehold, useSharing } from '../lib/cloud/household'
import { shortName, useSocial } from '../lib/cloud/social'
import { AddedBy, HouseholdChip, InviteBanner } from '../components/Household'
import './Groceries.css'

/** Where the shopping list's selection lives (store/selection.ts). */
const LIST = 'list'
const NO_IDS: string[] = []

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

/** Items as a shopping list to send: grouped by aisle, with amounts. */
function listText(items: GroceryItem[], title = 'Shopping list'): string {
  const lines: string[] = [title]
  const order = [...AISLE_ORDER, ...items.map((g) => g.aisle).filter((a) => !AISLE_ORDER.includes(a))]
  for (const aisle of [...new Set(order)]) {
    const inAisle = items.filter((g) => g.aisle === aisle)
    if (!inAisle.length) continue
    lines.push('', aisleLabel(aisle).toUpperCase())
    for (const g of inAisle) {
      const q = qtyText(g)
      lines.push(`• ${q ? q + ' ' : ''}${g.name}`)
    }
  }
  return lines.join('\n')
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

  // Send to Walmart: how many of the products still to buy already have a Walmart match.
  const walmartOpen = useWalmart((s) => s.open)
  const walmartMatches = useWalmart((s) => s.matches)
  useEffect(() => {
    void useWalmart.getState().hydrate()
  }, [])
  const walmart = useMemo(() => {
    const keys = new Set(items.filter((g) => !g.checked).map((g) => matchKey(g.name)))
    let ready = 0
    for (const k of keys) if (walmartMatches[k]) ready++
    return { ready, total: keys.size }
  }, [items, walmartMatches])
  const walmartSub = walmart.ready
    ? `${walmart.ready} of ${plural(walmart.total, 'item')} ready for your cart`
    : 'Fill your Walmart cart from this list'
  // (the sheet buzzes as it opens)
  const openWalmart = () => useWalmart.getState().setOpen(true)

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
    const ids = new Set(useData.getState().addGroceryText(t))
    const fresh = useData.getState().groceries.filter((g) => ids.has(g.id))
    setText('')
    if (!fresh.length) return
    buzz('success')
    setFresh(new Set(fresh.map((g) => g.id)))
    setAdded({
      id: Date.now(),
      text:
        fresh.length === 1
          ? `Added ${fresh[0].name} to ${aisleLabel(fresh[0].aisle)}`
          : `Added ${plural(fresh.length, 'item')}`,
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
    const res = await share({ title: 'Shopping list', text: listText(left) })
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
        <div className="gro-hh">
          <HouseholdChip where="list" />
        </div>
        <InviteBanner />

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

        {remaining > 0 && (
          <button type="button" className="gro-walmart press" onClick={openWalmart}>
            <span className="gro-walmart-icon">
              <ShoppingCart size={18} strokeWidth={2.4} />
            </span>
            <span className="gro-walmart-text">
              Send to Walmart
              <small>{walmartSub}</small>
            </span>
            <ChevronRight size={18} strokeWidth={2.4} className="gro-walmart-chev" />
          </button>
        )}
      </header>

      {total === 0 ? (
        <EmptyList />
      ) : (
        <>
          <AnimatePresence initial={false} presenceAffectsLayout={false}>
            {allDone && <AllDone key="all-done" onClear={clearChecked} />}
          </AnimatePresence>

          {/* aisle after aisle on a phone; side by side in columns on a wide screen */}
          <div className="gro-aisles">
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
                    <AisleHead ids={list.map((g) => g.id)}>
                      <span className="gro-aisle-icon">
                        <Icon size={15} strokeWidth={2.4} />
                      </span>
                      {aisleLabel(aisle)}
                      <span className="gro-aisle-n">{list.length}</span>
                    </AisleHead>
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
          </div>

          {remaining > 0 && <p className="gro-hint faint">Swipe right to tick off, left to remove. Hold an item (or an aisle) to select several.</p>}
        </>
      )}

      <GrocerySelectBar items={items} onTick={toggle} />

      <Sheet open={menu} onClose={() => setMenu(false)} title="Shopping list">
        <div className="menu">
          <MenuButton
            icon={<ListChecks size={20} />}
            label="Select items"
            sub={total ? 'Tick, move, share or remove several at once' : 'The list is empty'}
            disabled={total === 0}
            onClick={() => {
              setMenu(false)
              useGrocerySelection.getState().begin(LIST)
            }}
          />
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
            icon={<ShoppingCart size={20} />}
            label="Send to Walmart"
            sub={remaining ? walmartSub : 'Nothing left to buy'}
            disabled={remaining === 0}
            onClick={() => {
              setMenu(false)
              useWalmart.getState().setOpen(true)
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

      <OnDemand open={walmartOpen}>
        <WalmartSheet />
      </OnDemand>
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
  const [mountedDone] = useState(done)
  const qty = qtyText(g)
  const src = sourceText(g)
  // Select mode: hold a row to start, then taps pick rows instead of ticking them.
  const picking = useGrocerySelection((s) => s.active && s.scope === LIST)
  const picked = useGrocerySelection((s) => s.active && s.scope === LIST && s.ids.includes(g.id))
  const hold = useHold(() => {
    buzz('medium')
    useGrocerySelection.getState().start(g.id, LIST)
  }, true)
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
          className={`gro-row ${done ? 'done' : ''} ${fresh ? 'fresh' : ''} ${picked ? 'sel' : ''}`}
          aria-pressed={picking ? picked : done}
          {...hold.handlers}
          onClick={() => {
            if (hold.consume()) return
            if (picking) {
              buzz('selection')
              useGrocerySelection.getState().toggle(g.id)
              return
            }
            onToggle(g.id)
          }}
        >
          {/* CSS: the tick draws itself (a transition, so rows that mount ticked just show it) and the
              circle pops only when ticked here, by a tap or a swipe. While selecting, the circle shows the pick. */}
          <span className={`gro-check ${done && !mountedDone ? 'pop' : ''} ${picking ? 'picking' : ''} ${picked ? 'picked' : ''}`}>
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden>
              <path d="M5 12.5l4.2 4.2L19 7" pathLength={1} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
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
          {g.by && <AddedBy uid={g.by} size={20} className="gro-by" />}
        </button>
      </SwipeRow>
    </motion.div>
  )
})

/**
 * An aisle's heading. Hold it to select the whole aisle; while selecting, a tap picks (or drops) the whole aisle.
 */
function AisleHead({ ids, children }: { ids: string[]; children: ReactNode }) {
  const picking = useGrocerySelection((s) => s.active && s.scope === LIST)
  const all = useGrocerySelection((s) => s.active && s.scope === LIST && ids.every((id) => s.ids.includes(id)))
  const pickAisle = (on: boolean) => {
    const sel = useGrocerySelection.getState()
    const rest = sel.ids.filter((id) => !ids.includes(id))
    useGrocerySelection.setState({ active: true, scope: LIST, ids: on ? [...rest, ...ids] : rest })
  }
  const hold = useHold(() => {
    buzz('medium')
    pickAisle(true)
  }, true)
  return (
    <h2
      className={`gro-aisle-head ${picking ? 'picking' : ''} ${all ? 'all' : ''}`}
      {...hold.handlers}
      onClick={() => {
        if (hold.consume() || !picking) return
        buzz('selection')
        pickAisle(!all)
      }}
    >
      {children}
    </h2>
  )
}

/**
 * The selection bar for the list: tick (or put back) the picked items in a cascade, move them to another aisle,
 * share just them, or remove them. Each has Undo.
 */
function GrocerySelectBar({ items, onTick }: { items: GroceryItem[]; onTick: (id: string, haptic?: boolean) => void }) {
  const ids = useGrocerySelection((s) => (s.scope === LIST ? s.ids : NO_IDS))
  const [aisles, setAisles] = useState<string[] | null>(null)
  const byId = useMemo(() => new Map(items.map((g) => [g.id, g])), [items])
  const chosen = ids.map((id) => byId.get(id)).filter((g): g is GroceryItem => !!g)
  const live = chosen.map((g) => g.id)
  const allTicked = chosen.length > 0 && chosen.every((g) => g.checked)
  const clear = () => useGrocerySelection.getState().clear(LIST)

  const tick = () => {
    const target = !allTicked
    const flip = chosen.filter((g) => g.checked !== target).map((g) => g.id)
    clear()
    buzz('success')
    // one after another, down the list, each with its own check and strike-through
    flip.forEach((id, i) =>
      setTimeout(() => {
        const g = useData.getState().groceries.find((x) => x.id === id)
        if (g && g.checked !== target) onTick(id, false)
      }, i * 55),
    )
    toast(
      {
        text: target ? `Got ${plural(flip.length, 'item')}` : `Put back ${plural(flip.length, 'item')}`,
        icon: 'check',
        action: { label: 'Undo', run: () => void useData.getState().setGroceriesChecked(flip, !target) },
      },
      5000,
    )
  }

  const shareThem = () => {
    const text = listText(chosen)
    clear()
    void share({ title: 'Shopping list', text }).then((res) => {
      if (res === 'copied') toast({ text: 'Items copied to clipboard', icon: 'check' })
    })
  }

  const remove = () => {
    const undo = useData.getState().removeGroceries(live)
    buzz('warning')
    clear()
    toast({ text: `Removed ${plural(live.length, 'item')}`, icon: 'trash', action: { label: 'Undo', run: undo } }, 6000)
  }

  const moveTo = (aisle: AisleKey) => {
    const moving = aisles ?? []
    setAisles(null)
    clear()
    const { trackGroceries, updateGrocery } = useData.getState()
    const undo = trackGroceries(() => moving.forEach((id) => updateGrocery(id, { aisle })))
    buzz('success')
    toast({ text: `Moved ${plural(moving.length, 'item')} to ${aisleLabel(aisle)}`, icon: 'check', action: { label: 'Undo', run: undo } }, 5000)
  }

  const actions: BarAction[] = [
    allTicked
      ? { key: 'back', icon: <Undo2 size={20} />, label: 'Put back', onClick: tick }
      : { key: 'got', icon: <Check size={20} strokeWidth={2.6} />, label: 'Got it', onClick: tick },
    { key: 'aisle', icon: <Tags size={20} />, label: 'Aisle', onClick: () => setAisles(live) },
    { key: 'share', icon: <Share2 size={20} />, label: 'Share', onClick: shareThem },
    { key: 'delete', icon: <Trash2 size={20} />, label: 'Remove', danger: true, onClick: remove },
  ]

  return (
    <>
      <SelectBar store={useGrocerySelection} scope={LIST} noun={['item', 'items']} live={live} all={items.map((g) => g.id)} actions={actions} label="Selected items" />
      <OnDemand open={!!aisles}>
        <Sheet open={!!aisles} onClose={() => setAisles(null)} title={`Move ${plural(aisles?.length ?? 0, 'item')} to`}>
          <div className="gro-aisle-pick">
            {AISLE_ORDER.map((a) => {
              const Icon = AISLE_ICONS[a] ?? ShoppingBasket
              return (
                <motion.button key={a} type="button" className="gro-aisle-opt" whileTap={{ scale: 0.95 }} onClick={() => moveTo(a)}>
                  <span className="gro-aisle-icon">
                    <Icon size={16} strokeWidth={2.4} />
                  </span>
                  {aisleLabel(a)}
                </motion.button>
              )
            })}
          </div>
        </Sheet>
      </OnDemand>
    </>
  )
}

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
  const sharing = useSharing()
  const me = useHousehold((s) => s.uid)
  const members = useHousehold((s) => s.household?.members)
  const people = useSocial((s) => s.people)
  const others = (members ?? []).filter((m) => m.uid !== me).map((m) => shortName(people[m.uid] ?? (m.name ? { displayName: m.name } : null)))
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
      <h3>{sharing ? 'Your shared list is empty' : 'Your list is empty'}</h3>
      <p>
        {sharing && others.length
          ? `Add something above and ${membersLine(others)} see${others.length === 1 ? 's' : ''} it right away. Ticks show on every phone as you shop.`
          : "Type a few things above, or build the list from the meals you've planned this week."}
      </p>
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
