import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useScroll, useTransform, type PanInfo } from 'motion/react'
import { CalendarDays, CalendarArrowUp, Check, ChevronLeft, ChevronRight, Clock, Plus, Repeat2, Share2, ShoppingBasket, Trash2, Users, UtensilsCrossed, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { MealSlot, PlanEntry, Recipe } from '../types'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { RecipeImage } from '../components/RecipeImage'
import { RecipePickerSheet, SLOT_LABELS, type PickMany } from '../components/RecipePickerSheet'
import { SwipeRow } from '../components/SwipeRow'
import { OnDemand, Sheet } from '../components/Sheet'
import { SelectBar, type BarAction } from '../components/SelectionBar'
import { useHold } from '../lib/useHold'
import { usePlanSelection } from '../store/selection'
import { addDays, fmtMonthDay, fmtRange, fmtWeekday, fmtWeekdayLong, fromKey, relativeDay, startOfWeek, toKey, todayKey, weekDays } from '../lib/dates'
import { plural, shortMinutes, totalMinutes } from '../lib/format'
import { aggregateGroceries } from '../lib/parse'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { flyToEach, flyToTab } from '../lib/fly'
import { planText } from '../lib/shareText'
import { shareOut } from '../lib/shareOut'
import { membersLine, openPlanned, useHousehold, usePlanRecipes, useSharing } from '../lib/cloud/household'
import { shortName, useSocial } from '../lib/cloud/social'
import { AddedBy, HouseholdChip, InviteBanner } from '../components/Household'
import { PlanDayKcal } from '../components/nutrition/NutritionDoors'
import './Plan.css'

const SLOT_RANK: Record<MealSlot, number> = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 }

const COLLAPSE = {
  height: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
  opacity: { duration: 0.2 },
} as const

/** Today's key, refreshed when the app comes back to the foreground or the clock passes midnight. */
function useToday() {
  const [t, setT] = useState(todayKey)
  useEffect(() => {
    const check = () => setT(todayKey())
    document.addEventListener('visibilitychange', check)
    const id = setInterval(check, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', check)
      clearInterval(id)
    }
  }, [])
  return t
}

function dayName(key: string) {
  return relativeDay(key) ?? fmtWeekdayLong(fromKey(key))
}

const mealsWord = (n: number, slot: MealSlot) => plural(n, slot, slot === 'lunch' ? 'lunches' : `${slot}s`)

/** Where the planner's selection lives (store/selection.ts). */
const PLAN = 'plan'
const NO_IDS: string[] = []

export function Plan() {
  const weekStart = useData((s) => s.settings.weekStart)
  const plan = useData((s) => s.plan)
  // in a household, the other members' recipes that the shared plan uses too
  const recipes = usePlanRecipes()
  const sharing = useSharing()
  const others = useOthers()
  const today = useToday()

  const [offset, setOffset] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [active, setActive] = useState<string | null>(null)
  const [picker, setPicker] = useState<{ open: boolean; day: string }>({ open: false, day: today })
  // Meals just added: they glow for a moment.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const [shopped, setShopped] = useState(false)

  const days = useMemo(
    () => weekDays(addDays(startOfWeek(fromKey(today), weekStart), offset * 7)),
    [today, weekStart, offset],
  )
  const keys = useMemo(() => days.map(toKey), [days])
  const first = keys[0]
  const last = keys[6]

  const byDay = useMemo(() => {
    const m = new Map<string, PlanEntry[]>(keys.map((k) => [k, []]))
    for (const p of plan) {
      if (p.recipeId ? !recipes[p.recipeId] : !p.note) continue
      m.get(p.date)?.push(p)
    }
    for (const list of m.values()) list.sort((a, b) => SLOT_RANK[a.slot] - SLOT_RANK[b.slot] || a.order - b.order)
    return m
  }, [plan, recipes, keys])

  const weekCount = useMemo(() => [...byDay.values()].reduce((n, l) => n + l.length, 0), [byDay])
  const prevFirst = useMemo(() => toKey(addDays(fromKey(first), -7)), [first])
  // where selected meals can move to: this week and the next
  const moveDays = useMemo(() => {
    const start = fromKey(first > today ? first : today)
    return Array.from({ length: 14 }, (_, i) => toKey(addDays(start, i)))
  }, [first, today])
  const lastWeekCount = useMemo(
    () => plan.filter((p) => p.date >= prevFirst && p.date < first && (p.recipeId ? recipes[p.recipeId] : p.note)).length,
    [plan, recipes, prevFirst, first],
  )

  // "Shop for this week": meals still ahead of us in the visible week.
  const shop = useMemo(() => {
    const from = first > today ? first : today
    const entries = plan
      .filter((p) => p.date >= from && p.date <= last && p.recipeId && recipes[p.recipeId])
      .sort((a, b) => a.date.localeCompare(b.date) || SLOT_RANK[a.slot] - SLOT_RANK[b.slot])
    // Counted the way the list will be built (merged, water skipped), so the card and the list agree.
    const inputs: Parameters<typeof aggregateGroceries>[0] = []
    const thumbs: Recipe[] = []
    for (const p of entries) {
      const r = recipes[p.recipeId!]
      for (const ingredient of r.ingredients) inputs.push({ ingredient, factor: 1, recipeId: r.id, title: r.title })
      if (!thumbs.includes(r)) thumbs.push(r)
    }
    return { from, meals: entries.length, ingredients: aggregateGroceries(inputs).length, thumbs: thumbs.slice(0, 3) }
  }, [plan, recipes, first, last, today])

  useEffect(() => setShopped(false), [offset, shop.meals])

  /* ---------- scrolling: sticky strip + active day ---------- */
  const scroller = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const dayEls = useRef(new Map<string, HTMLElement>())
  const lockActive = useRef(0)
  const [stuck, setStuck] = useState(false)
  const { scrollY } = useScroll({ container: scroller })

  const stripBottom = () => {
    const sc = scroller.current
    const st = stripRef.current
    if (!sc || !st) return 0
    return st.getBoundingClientRect().bottom - sc.getBoundingClientRect().top
  }

  useMotionValueEvent(scrollY, 'change', () => {
    const sc = scroller.current
    const st = stripRef.current
    if (!sc || !st) return
    const top = sc.getBoundingClientRect().top
    setStuck(st.getBoundingClientRect().top - top <= 0.5 && sc.scrollTop > 4)
    if (Date.now() < lockActive.current) return
    // At the very bottom the last days can't reach the strip: keep a tapped day that's on screen.
    const atBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2
    const activeEl = active ? dayEls.current.get(active) : undefined
    if (atBottom && activeEl && activeEl.getBoundingClientRect().top < sc.getBoundingClientRect().bottom - 120) return
    const line = stripBottom() + 28
    let cur: string | null = null
    for (const k of keys) {
      const el = dayEls.current.get(k)
      if (el && el.getBoundingClientRect().top - top <= line) cur = k
    }
    setActive(cur)
  })

  const scrollToDay = useCallback((k: string, behavior: ScrollBehavior = 'smooth') => {
    const sc = scroller.current
    const el = dayEls.current.get(k)
    if (!sc || !el) return
    const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - stripBottomFor(stripRef.current) - 4
    lockActive.current = Date.now() + (behavior === 'smooth' ? 700 : 80)
    setActive(k)
    sc.scrollTo({ top: Math.max(0, y), behavior })
  }, [])

  /* ---------- week paging: shared x for the strip and the agenda ---------- */
  const x = useMotionValue(0)
  const fade = useTransform(x, [-220, 0, 220], [0.2, 1, 0.2])
  const paging = useRef(false)
  const queued = useRef(0)
  const stripDragged = useRef(false)

  const changeWeek = useCallback(
    async (d: 1 | -1, to?: number, after?: () => void) => {
      if (paging.current) {
        // taps that land mid-slide are folded into this slide
        if (to === undefined) queued.current += d
        return
      }
      paging.current = true
      queued.current = 0
      buzz('selection')
      const W = Math.min(scroller.current?.offsetWidth ?? 390, 560) * 0.55
      setDir(d)
      await animate(x, -d * W, { type: 'tween', duration: 0.13, ease: [0.4, 0, 1, 1] })
      const steps = to === undefined ? d + queued.current : 0
      queued.current = 0
      flushSync(() => {
        setOffset((o) => (to ?? o + steps))
        setActive(null)
      })
      // keep the strip pinned, start the new week from its first day
      const sc = scroller.current
      if (sc) {
        const pin = stripPinTop(headRef.current, stripRef.current)
        if (sc.scrollTop > pin) sc.scrollTop = pin
      }
      after?.()
      x.set(d * W)
      paging.current = false
      await animate(x, 0, { type: 'spring', stiffness: 380, damping: 36, mass: 0.9 })
    },
    [x],
  )

  const swipeEnd = (info: PanInfo) => {
    if (info.offset.x < -64 || info.velocity.x < -480) void changeWeek(1)
    else if (info.offset.x > 64 || info.velocity.x > 480) void changeWeek(-1)
    else animate(x, 0, { type: 'spring', stiffness: 500, damping: 36 })
  }

  // Horizontal pan on the agenda (ignoring rows, which have their own swipe).
  const pan = useRef<{ ok: boolean; axis: 'x' | 'y' | null }>({ ok: false, axis: null })
  const panOrigin = useRef<EventTarget | null>(null)
  const panned = useRef(false)

  const goToday = () => {
    const t = today
    if (offset === 0) {
      buzz('selection')
      scrollToDay(t)
      return
    }
    void changeWeek(offset > 0 ? -1 : 1, 0, () => {
      requestAnimationFrame(() => scrollToDay(t, 'auto'))
    })
  }

  /* ---------- actions ---------- */
  const openPicker = (day: string) => {
    buzz('light')
    setPicker({ open: true, day })
  }

  const markFresh = (ids: string[]) => {
    const set = new Set(ids)
    setFresh(set)
    setTimeout(() => setFresh((f) => (f === set ? new Set() : f)), 2400)
  }

  const onPick = (recipeId: string | null, slot: MealSlot, note?: string) => {
    const day = picker.day
    const id = useData.getState().addPlanEntry(day, slot, recipeId, note ?? null)
    markFresh([id])
    // make sure the new meal is on screen once the sheet is gone
    setTimeout(() => {
      const sc = scroller.current
      const el = dayEls.current.get(day)
      if (!sc || !el) return
      const r = el.getBoundingClientRect()
      const top = sc.getBoundingClientRect().top
      if (r.top - top < stripBottom() || r.bottom > window.innerHeight - 90) scrollToDay(day)
    }, 260)
  }

  /** Several recipes from the picker: one per free day from the picked day, each photo flying to its day. */
  const onPickMany: PickMany = (ids, slot, photo) => {
    const sources = ids.map(photo)
    const added = useData.getState().planRecipes(ids, picker.day, slot, { skipTaken: true })
    if (!added.length) return
    const st = useData.getState()
    const dates = added.map((id) => st.plan.find((p) => p.id === id)?.date ?? '')
    markFresh(added)
    const d0 = fromKey(dates[0])
    toast(
      {
        text: `Planned ${mealsWord(added.length, slot)} from ${relativeDay(dates[0])?.toLowerCase() ?? `${fmtWeekday(d0)} ${fmtMonthDay(d0)}`}`,
        icon: 'calendar',
        action: { label: 'Undo', run: () => void useData.getState().removePlanEntries(added) },
      },
      6000,
    )
    const pairs = sources.map((el, i) => ({ el, date: dates[i] })).filter((p): p is { el: Element; date: string } => !!p.el)
    flyToEach(
      pairs.map((p) => p.el),
      (i) =>
        stripRef.current?.querySelector(`[data-day="${pairs[i].date}"]`) ??
        headRef.current?.querySelector(pairs[i].date > last ? '[aria-label="Next week"]' : '[aria-label="Previous week"]'),
    )
    // Once they have landed, show the first one: on this week, or the week it went to.
    if (dates[0] >= first && dates[0] <= last) {
      setTimeout(() => scrollToDay(dates[0]), 700)
      return
    }
    const weeks = Math.round((startOfWeek(d0, weekStart).getTime() - fromKey(first).getTime()) / (7 * 86_400_000))
    setTimeout(() => void changeWeek(weeks > 0 ? 1 : -1, offset + weeks, () => requestAnimationFrame(() => scrollToDay(dates[0], 'auto'))), 900)
  }

  const repeatLastWeek = () => {
    const added = useData.getState().copyPlanDays(prevFirst, first, 7)
    if (!added.length) return
    buzz('success')
    markFresh(added)
    toast(
      {
        text: `Repeated last week: ${plural(added.length, 'meal')}`,
        icon: 'calendar',
        action: { label: 'Undo', run: () => void useData.getState().removePlanEntries(added) },
      },
      6000,
    )
  }

  const shareWeek = () => {
    const text = planText(`${rel ? `${rel}: ` : 'Menu: '}${range}${year}`, keys, plan, recipes)
    if (!text) {
      toast({ text: 'Nothing planned this week yet', icon: 'info' })
      return
    }
    buzz('light')
    void shareOut(rel ? `${rel}’s menu` : 'Menu', text, 'Menu copied to clipboard')
  }

  const shopWeek = (again = false) => {
    if (shopped && !again) {
      buzz('light')
      toast({
        text: "This week's meals are on your list",
        icon: 'cart',
        action: { label: 'Add again', run: () => shopWeek(true) },
      })
      return
    }
    const thumbs = [...(scroller.current?.querySelectorAll('.plan-shop-thumb') ?? [])]
    let n = 0
    const undo = useData.getState().trackGroceries(() => (n = useData.getState().addPlanToGroceries(shop.from, last)))
    if (!n) {
      toast({ text: 'Those recipes have no ingredients yet', icon: 'info' })
      return
    }
    buzz('success')
    setShopped(true)
    toast({
      text: `${plural(n, 'item')} added to your list`,
      icon: 'cart',
      action: {
        label: 'Undo',
        run: () => {
          undo()
          setShopped(false)
        },
      },
    }, 6000)
    flyToTab(thumbs, 'groceries')
  }

  const rel = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week' : null
  const range = fmtRange(days[0], days[6])
  const year = days[6].getFullYear() !== fromKey(today).getFullYear() ? ` · ${days[6].getFullYear()}` : ''
  const title = rel ?? range
  const kicker = (rel ? range : offset > 0 ? `In ${offset} weeks` : `${-offset} weeks ago`) + year
  const firstFuture = keys.find((k) => k >= today) ?? first

  return (
    <div className="tab-scroll scroll-y plan" ref={scroller} data-tab-scroll="plan">
      <header className="screen-pad plan-head" ref={headRef}>
        <div className="plan-title-row">
          <div className="plan-titles">
            <AnimatePresence mode="popLayout" initial={false} custom={dir}>
              <motion.div
                key={offset}
                custom={dir}
                variants={titleVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: 'spring', stiffness: 460, damping: 36 }}
              >
                <div className="plan-kicker-row">
                  <p className="plan-kicker muted">{kicker}</p>
                  {weekCount > 0 && (
                    <button type="button" className="plan-share" aria-label="Share this week's menu" onClick={shareWeek}>
                      <Share2 size={14} strokeWidth={2.6} /> Share
                    </button>
                  )}
                </div>
                <h1 className="display plan-title">{title}</h1>
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="plan-nav">
            <AnimatePresence initial={false} presenceAffectsLayout={false}>
              {offset !== 0 && (
                <motion.button
                  key="today"
                  type="button"
                  className="plan-today"
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.6 }}
                  transition={{ type: 'spring', stiffness: 600, damping: 30 }}
                  whileTap={{ scale: 0.92 }}
                  onClick={goToday}
                >
                  Today
                </motion.button>
              )}
            </AnimatePresence>
            <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => void changeWeek(-1)}>
              <ChevronLeft size={22} strokeWidth={2.4} />
            </button>
            <button type="button" className="icon-btn" aria-label="Next week" onClick={() => void changeWeek(1)}>
              <ChevronRight size={22} strokeWidth={2.4} />
            </button>
          </div>
        </div>
        <div className="plan-hh">
          <HouseholdChip where="plan" />
        </div>
      </header>

      <div className={`plan-strip ${stuck ? 'stuck' : ''}`} ref={stripRef}>
        <motion.div
          className="plan-strip-days"
          style={{ x, opacity: fade }}
          drag="x"
          dragDirectionLock
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.45}
          dragMomentum={false}
          onDragStart={() => (stripDragged.current = true)}
          onDragEnd={(_, info) => {
            setTimeout(() => (stripDragged.current = false), 60)
            swipeEnd(info)
          }}
        >
          {days.map((d, i) => {
            const k = keys[i]
            const entries = byDay.get(k) ?? []
            return (
              <button
                key={k}
                type="button"
                className={`plan-pill ${k === today ? 'today' : ''} ${k < today ? 'past' : ''} ${active === k ? 'on' : ''}`}
                data-day={k}
                aria-label={`${fmtWeekdayLong(d)} ${fmtMonthDay(d)}, ${plural(entries.length, 'meal')}`}
                onClick={() => {
                  if (stripDragged.current) return
                  buzz('selection')
                  scrollToDay(k)
                }}
              >
                {active === k && (
                  <motion.span layoutId="plan-pill-on" className="plan-pill-bg" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />
                )}
                <span className="plan-pill-wd">{fmtWeekday(d)}</span>
                <span className="plan-pill-n">{d.getDate()}</span>
                <span className="plan-pill-dots">
                  {entries.slice(0, 4).map((e) => (
                    <i key={e.id} className={`slot-${e.slot}`} />
                  ))}
                </span>
              </button>
            )
          })}
        </motion.div>
      </div>

      <motion.div
        className="plan-body"
        style={{ x, opacity: fade }}
        onPointerDownCapture={(e) => (panOrigin.current = e.target)}
        onPanStart={() => {
          const t = panOrigin.current as Element | null
          pan.current = { ok: !paging.current && !t?.closest?.('[data-swipe]'), axis: null }
        }}
        onPan={(_, info) => {
          const p = pan.current
          if (!p.ok) return
          if (!p.axis) p.axis = Math.abs(info.offset.x) > Math.abs(info.offset.y) * 1.2 ? 'x' : 'y'
          if (p.axis === 'x') x.set(info.offset.x * 0.45)
        }}
        onPanEnd={(_, info) => {
          const p = pan.current
          pan.current = { ok: false, axis: null }
          if (p.ok && p.axis === 'x') {
            panned.current = true
            setTimeout(() => (panned.current = false), 80)
            swipeEnd(info)
          }
        }}
        onClickCapture={(e) => {
          // a sideways swipe that ends over a card must not also open it
          if (panned.current) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
      >
        <InviteBanner />
        <AnimatePresence initial={false} mode="wait">
          {shop.meals > 0 ? (
            <ShopCard key="shop" meals={shop.meals} ingredients={shop.ingredients} thumbs={shop.thumbs} done={shopped} onShop={() => shopWeek()} />
          ) : weekCount === 0 ? (
            <motion.div
              key="empty"
              className="empty plan-empty"
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            >
              <div className="art">
                <CalendarDays size={36} strokeWidth={2} />
              </div>
              <h3>{offset < 0 ? 'Nothing was planned' : sharing ? 'A fresh week, together' : 'A fresh week'}</h3>
              <p>
                {offset < 0
                  ? 'Nothing was on the menu this week. Jump back to today to plan ahead.'
                  : sharing && others.length
                    ? `Anything you or ${membersLine(others)} plan shows up here for everyone, with who planned it.`
                    : sharing
                      ? 'Invite someone to your household, and what either of you plans shows up for both.'
                      : 'Plan a few meals and Igloo Eats will turn them into one tidy shopping list.'}
              </p>
              <motion.button
                type="button"
                className="btn btn-primary plan-empty-btn"
                whileTap={{ scale: 0.95 }}
                onClick={() => (offset < 0 ? goToday() : openPicker(firstFuture))}
              >
                {offset < 0 ? (
                  'Back to this week'
                ) : (
                  <>
                    <Plus size={18} strokeWidth={2.6} /> Plan a meal
                  </>
                )}
              </motion.button>
              {offset >= 0 && lastWeekCount > 0 && (
                <motion.button type="button" className="btn btn-soft plan-empty-btn plan-repeat" whileTap={{ scale: 0.95 }} onClick={repeatLastWeek}>
                  <Repeat2 size={18} strokeWidth={2.4} /> Repeat last week
                </motion.button>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {days.map((d, i) => {
          const k = keys[i]
          return (
            <DaySection
              key={k}
              dayKey={k}
              date={d}
              entries={byDay.get(k) ?? []}
              recipes={recipes}
              isToday={k === today}
              past={k < today}
              fresh={fresh}
              onAdd={openPicker}
              setEl={(el) => {
                if (el) dayEls.current.set(k, el)
                else dayEls.current.delete(k)
              }}
            />
          )
        })}

        {weekCount > 0 && <p className="plan-hint faint">Swipe a meal right to shop for it, left to remove it · hold to select several · swipe the week to change it</p>}
      </motion.div>

      <PlanSelectBar
        weekIds={[...byDay.values()].flat().map((e) => e.id)}
        moveDays={moveDays}
        today={today}
        pill={(k) => stripRef.current?.querySelector(`[data-day="${k}"]`) ?? headRef.current?.querySelector(k > last ? '[aria-label="Next week"]' : '[aria-label="Previous week"]')}
        onMoved={(ids) => markFresh(ids)}
      />

      <RecipePickerSheet
        open={picker.open}
        onClose={() => setPicker((p) => ({ ...p, open: false }))}
        title={`Add to ${dayName(picker.day)}`}
        onPick={onPick}
        onPickMany={onPickMany}
        fromLabel={relativeDay(picker.day)?.toLowerCase() ?? fmtWeekdayLong(fromKey(picker.day))}
      />
    </div>
  )
}

function stripBottomFor(st: HTMLElement | null) {
  // Height the strip covers once it's pinned to the top.
  return st ? st.offsetHeight : 0
}

/** Scroll offset at which the strip becomes pinned (its natural top). */
function stripPinTop(head: HTMLElement | null, st: HTMLElement | null) {
  if (!head || !st) return 0
  return head.offsetTop + head.offsetHeight + parseFloat(getComputedStyle(st).marginTop || '0')
}

const titleVariants = {
  enter: (d: number) => ({ x: d * 36, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (d: number) => ({ x: d * -36, opacity: 0 }),
}

function ShopCard({
  meals,
  ingredients,
  thumbs,
  done,
  onShop,
}: {
  meals: number
  ingredients: number
  thumbs: Recipe[]
  done: boolean
  onShop: () => void
}) {
  return (
    <motion.div
      className="plan-shop-wrap"
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
    >
      <motion.button type="button" className="plan-shop" whileTap={{ scale: 0.97 }} onClick={onShop}>
        <span className="plan-shop-thumbs" aria-hidden>
          {thumbs.map((r, i) => (
            <span key={r.id} className="plan-shop-thumb" style={{ zIndex: 3 - i }}>
              <RecipeImage image={r.image} color={r.imageColor} />
            </span>
          ))}
        </span>
        <span className="plan-shop-text">
          <span className="display plan-shop-title">Shop for this week</span>
          <span className="plan-shop-sub">
            <span className="nowrap">{plural(meals, 'meal')} planned</span> · <span className="nowrap">{plural(ingredients, 'ingredient')}</span>
          </span>
        </span>
        <span className="plan-shop-btn">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={done ? 'done' : 'cart'}
              initial={{ scale: 0.3, rotate: -40, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              exit={{ scale: 0.3, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 600, damping: 18 }}
            >
              {done ? <Check size={22} strokeWidth={3} /> : <ShoppingBasket size={21} strokeWidth={2.4} />}
            </motion.span>
          </AnimatePresence>
        </span>
      </motion.button>
    </motion.div>
  )
}

function DaySection({
  dayKey,
  date,
  entries,
  recipes,
  isToday,
  past,
  fresh,
  onAdd,
  setEl,
}: {
  dayKey: string
  date: Date
  entries: PlanEntry[]
  recipes: Record<string, Recipe>
  isToday: boolean
  past: boolean
  fresh: Set<string>
  onAdd: (k: string) => void
  setEl: (el: HTMLElement | null) => void
}) {
  const rel = relativeDay(dayKey)
  // Days already gone with nothing planned shrink to a single quiet line.
  const compact = past && entries.length === 0
  return (
    <section
      className={`plan-dayblock ${isToday ? 'today' : ''} ${past ? 'past' : ''} ${compact ? 'compact' : ''}`}
      ref={setEl}
      aria-label={fmtWeekdayLong(date)}
    >
      <div className="plan-dayblock-head">
        <div className="plan-dayblock-name">
          <h2 className="display">{rel ?? fmtWeekdayLong(date)}</h2>
          <span>
            {rel && !compact ? `${fmtWeekdayLong(date)}, ` : ''}
            {fmtMonthDay(date)}
            {compact ? ' · nothing planned' : ''}
            <PlanDayKcal entries={entries} recipes={recipes} />
          </span>
        </div>
        <motion.button
          type="button"
          className={`plan-add ${compact ? 'icon' : ''}`}
          whileTap={{ scale: 0.9 }}
          aria-label={`Add a meal on ${fmtWeekdayLong(date)}`}
          onClick={() => onAdd(dayKey)}
        >
          <Plus size={16} strokeWidth={2.8} />
          {!compact && ' Add'}
        </motion.button>
      </div>
      <div className="plan-meals">
        <AnimatePresence initial={false} presenceAffectsLayout={false}>
          {entries.map((e) => (
            <MealRow key={e.id} entry={e} recipe={e.recipeId ? recipes[e.recipeId] : undefined} fresh={fresh.has(e.id)} />
          ))}
          {entries.length === 0 && !past && (
            <motion.div
              key="none"
              className="plan-meal-wrap"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={COLLAPSE}
            >
              <div className="plan-meal-pad">
                <button type="button" className="plan-none" onClick={() => onAdd(dayKey)}>
                  <Plus size={16} strokeWidth={2.6} /> Plan a meal
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  )
}

/**
 * The planner's selection bar: move the picked meals to another day (one tap on the day; their photos fly there),
 * shop for them, share them, or remove them. Each has Undo.
 */
function PlanSelectBar({ weekIds, moveDays, today, pill, onMoved }: {
  weekIds: string[]
  /** the days offered to move to */
  moveDays: string[]
  today: string
  /** a day's pill in the strip (or the arrow toward it), where moved meals fly */
  pill: (day: string) => Element | null | undefined
  onMoved: (ids: string[]) => void
}) {
  const ids = usePlanSelection((s) => (s.scope === PLAN ? s.ids : NO_IDS))
  const plan = useData((s) => s.plan)
  const recipes = usePlanRecipes()
  const [moving, setMoving] = useState<string[] | null>(null)
  const live = ids.filter((id) => plan.some((p) => p.id === id))
  const clear = () => usePlanSelection.getState().clear(PLAN)
  const photos = (list: string[]) =>
    list.map((id) => document.querySelector(`.plan-meal-pad[data-entry="${CSS.escape(id)}"] .plan-meal-img`)).filter((el): el is Element => !!el)

  const shop = () => {
    const from = photos(live)
    let n = 0
    const undo = useData.getState().trackGroceries(() => (n = useData.getState().addPlanEntriesToGroceries(live)))
    clear()
    if (!n) return toast({ text: 'Those meals have no ingredients yet', icon: 'info' })
    buzz('success')
    toast({ text: `${plural(n, 'item')} added to your list`, icon: 'cart', action: { label: 'Undo', run: undo } }, 6000)
    flyToTab(from, 'groceries')
  }

  const shareThem = () => {
    const chosen = plan.filter((p) => live.includes(p.id))
    const days = [...new Set(chosen.map((p) => p.date))].sort()
    const text = planText('Menu', days, chosen, recipes)
    clear()
    if (text) void shareOut('Menu', text, 'Menu copied to clipboard')
  }

  const remove = () => {
    const undo = useData.getState().removePlanEntries(live)
    buzz('warning')
    clear()
    toast({ text: `Removed ${plural(live.length, 'meal')}`, icon: 'trash', action: { label: 'Undo', run: undo } }, 6000)
  }

  const moveTo = (day: string) => {
    const list = moving ?? []
    const from = photos(list)
    setMoving(null)
    clear()
    const undo = useData.getState().movePlanEntries(list, day)
    buzz('success')
    onMoved(list)
    const d = fromKey(day)
    toast({
      text: `Moved ${plural(list.length, 'meal')} to ${relativeDay(day)?.toLowerCase() ?? `${fmtWeekday(d)} ${fmtMonthDay(d)}`}`,
      icon: 'calendar',
      action: { label: 'Undo', run: undo },
    }, 6000)
    flyToEach(from, () => pill(day))
  }

  const actions: BarAction[] = [
    { key: 'move', icon: <CalendarArrowUp size={20} />, label: 'Move', onClick: () => setMoving(live) },
    { key: 'shop', icon: <ShoppingBasket size={20} />, label: 'Shop', onClick: shop },
    { key: 'share', icon: <Share2 size={20} />, label: 'Share', onClick: shareThem },
    { key: 'remove', icon: <Trash2 size={20} />, label: 'Remove', danger: true, onClick: remove },
  ]

  return (
    <>
      <SelectBar store={usePlanSelection} scope={PLAN} noun={['meal', 'meals']} live={live} all={weekIds} actions={actions} label="Selected meals" />
      <OnDemand open={!!moving}>
        <Sheet open={!!moving} onClose={() => setMoving(null)} title={`Move ${plural(moving?.length ?? 0, 'meal')} to`}>
          <p className="faint plan-sub" style={{ marginTop: 0 }}>Each keeps its meal. Tap a day.</p>
          <div className="plan-days scroll-x">
            {moveDays.map((k) => {
              const d = fromKey(k)
              return (
                <motion.button
                  key={k}
                  type="button"
                  className={`plan-day ${k === today ? 'today' : ''}`}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => moveTo(k)}
                >
                  <span>{k === today ? 'Today' : fmtWeekday(d)}</span>
                  <b>{d.getDate()}</b>
                </motion.button>
              )
            })}
          </div>
        </Sheet>
      </OnDemand>
    </>
  )
}

const MealRow = memo(function MealRow({ entry, recipe, fresh }: { entry: PlanEntry; recipe?: Recipe; fresh: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  // Select mode: hold a meal to start, then taps pick meals instead of opening them.
  const picking = usePlanSelection((s) => s.active && s.scope === PLAN)
  const picked = usePlanSelection((s) => s.active && s.scope === PLAN && s.ids.includes(entry.id))
  const hold = useHold(() => {
    buzz('medium')
    usePlanSelection.getState().start(entry.id, PLAN)
  }, true)
  /** a tap while selecting picks the meal; true when the tap was used up (by a long-press or a pick) */
  const pickTap = () => {
    if (hold.consume()) return true
    if (!picking) return false
    buzz('selection')
    usePlanSelection.getState().toggle(entry.id)
    return true
  }
  const mark = picking && (
    <span className={`plan-pick ${picked ? 'on' : ''}`} aria-hidden>
      <Check size={15} strokeWidth={3.2} />
    </span>
  )
  const remove = () => {
    const undo = useData.getState().removePlanEntry(entry.id)
    buzz('warning')
    toast({ text: `Removed ${recipe?.title ?? entry.note ?? 'meal'}`, icon: 'trash', action: { label: 'Undo', run: undo } })
  }
  // Swipe right: this meal's ingredients (at its servings) go on the list, and its photo flies there.
  const shopIt = () => {
    if (!recipe) return
    const photo = ref.current?.querySelector('.plan-meal-img')
    let n = 0
    const undo = useData.getState().trackGroceries(() => (n = useData.getState().addPlanEntriesToGroceries([entry.id])))
    if (!n) {
      toast({ text: `${recipe.title} has no ingredients yet`, icon: 'info' })
      return
    }
    toast({ text: `${recipe.title}: ${plural(n, 'item')} on your list`, icon: 'cart', action: { label: 'Undo', run: undo } }, 5000)
    flyToTab(photo, 'groceries')
  }
  const t = recipe ? shortMinutes(totalMinutes(recipe)) : null
  const servings = entry.servings ?? null

  return (
    <motion.div
      className="plan-meal-wrap"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={COLLAPSE}
    >
      <div className="plan-meal-pad" ref={ref} data-entry={entry.id}>
        <SwipeRow
          className={`plan-swipe ${fresh ? 'fresh' : ''}`}
          onRight={
            recipe
              ? {
                  icon: <ShoppingBasket size={22} strokeWidth={2.4} />,
                  label: 'Shop',
                  tone: 'basil',
                  onCommit: () => {
                    buzz('success')
                    shopIt()
                  },
                }
              : undefined
          }
          onLeft={{ icon: <Trash2 size={21} strokeWidth={2.4} />, label: 'Remove', tone: 'danger', dismiss: true, onCommit: remove }}
        >
          <div className="plan-meal-row">
          {recipe ? (
            <motion.button
              type="button"
              className={`plan-meal ${picked ? 'sel' : ''}`}
              whileTap={{ scale: 0.98 }}
              aria-pressed={picking ? picked : undefined}
              {...hold.handlers}
              onClick={() => {
                if (pickTap()) return
                buzz('light')
                // another household member's recipe opens read-only (lib/cloud/household)
                openPlanned(recipe.id, `plan-${entry.id}`, entry.servings)
              }}
            >
              <span className="plan-meal-pic">
                <motion.div layoutId={`img-plan-${entry.id}-${recipe.id}`} data-origin={`img-plan-${entry.id}-${recipe.id}`} className="plan-meal-img" style={{ borderRadius: 13 }} transition={spring.morph}>
                  <RecipeImage image={recipe.image} color={recipe.imageColor} />
                </motion.div>
                {entry.by && <AddedBy uid={entry.by} className="plan-by" />}
              </span>
              <span className="plan-meal-text">
                <span className={`plan-slot slot-${entry.slot}`}>{SLOT_LABELS[entry.slot]}</span>
                <b>{recipe.title}</b>
                {(t || servings) && (
                  <small>
                    {t && (
                      <span>
                        <Clock size={12} strokeWidth={2.6} /> {t}
                      </span>
                    )}
                    {servings && (
                      <span>
                        <Users size={12} strokeWidth={2.6} /> {servings}
                      </span>
                    )}
                  </small>
                )}
              </span>
              {mark}
            </motion.button>
          ) : (
            <div className={`plan-meal plan-meal-note ${picked ? 'sel' : ''}`} {...hold.handlers} onClick={() => pickTap()}>
              <span className="plan-meal-pic">
                <span className="plan-meal-img plan-note-tile">
                  <UtensilsCrossed size={20} strokeWidth={2.2} />
                </span>
                {entry.by && <AddedBy uid={entry.by} className="plan-by" />}
              </span>
              <span className="plan-meal-text">
                <span className={`plan-slot slot-${entry.slot}`}>{SLOT_LABELS[entry.slot]}</span>
                <b>{entry.note}</b>
              </span>
              {mark}
            </div>
          )}
          {/* Remove, in plain sight (swiping left or selecting several still work too). */}
          {!picking && (
            <motion.button
              type="button"
              className="plan-meal-x"
              aria-label={`Remove ${recipe?.title ?? entry.note ?? 'meal'} from the plan`}
              title="Remove from the plan"
              whileTap={{ scale: 0.86 }}
              onClick={(e) => {
                e.stopPropagation()
                remove()
              }}
            >
              <X size={16} strokeWidth={2.8} />
            </motion.button>
          )}
          </div>
        </SwipeRow>
      </div>
    </motion.div>
  )
})

/** First names of the other people in the household (for the empty week). */
function useOthers(): string[] {
  const me = useHousehold((s) => s.uid)
  const members = useHousehold((s) => s.household?.members)
  const people = useSocial((s) => s.people)
  return useMemo(
    () => (members ?? []).filter((m) => m.uid !== me).map((m) => shortName(people[m.uid] ?? (m.name ? { displayName: m.name } : null))),
    [members, me, people],
  )
}
