// Floating kitchen-timer dock: a compact pill above the tab bar that expands into a card of all timers.
// Hidden in cook mode, which shows its own large timer pills.
import { AnimatePresence, motion } from 'motion/react'
import { BellRing, Check, ChevronDown, Pause, Play, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useData } from '../store/data'
import { useNav } from '../store/nav'
import { fmtClock, remainingMs, stopAlarm, useTimers, type KitchenTimer } from '../store/timers'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import './TimerDock.css'

const spring = { type: 'spring', stiffness: 520, damping: 34 } as const

/** Re-renders the caller every `ms` while `on` (for live countdowns). Only ticks while mounted. */
export function useTick(on: boolean, ms = 250) {
  const [, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setN((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [on, ms])
}

/** Remaining share of the timer, 0..1 (1 = just started). */
export function timerFraction(t: KitchenTimer, now = Date.now()) {
  if (t.done || !t.totalMs) return 0
  return Math.max(0, Math.min(1, remainingMs(t, now) / t.totalMs))
}

/** Most urgent first: finished, then running (soonest first), then paused. */
export function sortTimers(list: KitchenTimer[], now = Date.now()) {
  const rank = (t: KitchenTimer) => (t.done ? 0 : t.endsAt ? 1 : 2)
  return [...list].sort((a, b) => rank(a) - rank(b) || remainingMs(a, now) - remainingMs(b, now))
}

/** Circular countdown: the arc shrinks as time runs out. */
export function TimerRing({
  fraction,
  size = 44,
  stroke = 4,
  className = '',
  children,
}: {
  fraction: number
  size?: number
  stroke?: number
  className?: string
  children?: ReactNode
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const half = size / 2
  return (
    <span className={`tring ${className}`} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle className="tring-track" cx={half} cy={half} r={r} strokeWidth={stroke} fill="none" />
        <circle
          className="tring-arc"
          cx={half}
          cy={half}
          r={r}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - fraction)}
          transform={`rotate(-90 ${half} ${half})`}
          style={{ opacity: fraction > 0.004 ? 1 : 0 }}
        />
      </svg>
      {children != null && <span className="tring-in">{children}</span>}
    </span>
  )
}

export function TimerDock() {
  const timers = useTimers((s) => s.timers)
  const inCook = useNav((s) => s.stack[s.stack.length - 1]?.route.name === 'cook')
  const [open, setOpen] = useState(false)

  const visible = timers.length > 0 && !inCook
  const expanded = open && visible
  useTick(visible && timers.some((t) => t.endsAt))
  useBackHandler(expanded, () => setOpen(false))

  // Collapse when the dock goes away, so it comes back as a pill.
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (!visible) setOpen(false)
  }

  const sorted = sortTimers(timers)
  const lead = sorted[0]
  const doneCount = timers.filter((t) => t.done).length

  const expand = () => {
    buzz('light')
    if (doneCount) stopAlarm()
    setOpen(true)
  }

  return (
    <>
      <AnimatePresence>
        {expanded && (
          <motion.div
            key="scrim"
            className="tdock-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setOpen(false)}
          />
        )}
      </AnimatePresence>
      <div className="tdock">
        <AnimatePresence initial={false}>
          {visible && !expanded && lead && (
            <motion.button
              key="pill"
              type="button"
              className={`tdock-pill ${lead.done ? 'done' : ''} ${!lead.done && !lead.endsAt ? 'paused' : ''}`}
              aria-label={`${timers.length} timer${timers.length === 1 ? '' : 's'}. Show timers`}
              onClick={expand}
              initial={{ opacity: 0, scale: 0.4, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.16 } }}
              whileTap={{ scale: 0.92 }}
              transition={spring}
            >
              <TimerRing fraction={lead.done ? 1 : timerFraction(lead)} size={30} stroke={3.5}>
                {lead.done ? <BellRing size={13} strokeWidth={2.6} /> : !lead.endsAt ? <Pause size={11} fill="currentColor" strokeWidth={0} /> : null}
              </TimerRing>
              <span className="tdock-time">{lead.done ? 'Done' : fmtClock(remainingMs(lead))}</span>
              <AnimatePresence>
                {timers.length > 1 && (
                  <motion.span
                    key="badge"
                    className="tdock-badge"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={spring}
                  >
                    {timers.length}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          )}
          {expanded && (
            <motion.div
              key="card"
              className="tdock-card"
              role="dialog"
              aria-label="Timers"
              initial={{ opacity: 0, scale: 0.35, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.4, y: 16, transition: { duration: 0.18 } }}
              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            >
              <header className="tdock-head">
                <h3>Timers</h3>
                <span className="tdock-count">{timers.length}</span>
                <button type="button" className="icon-btn tdock-collapse" aria-label="Hide timers" onClick={() => setOpen(false)}>
                  <ChevronDown size={22} strokeWidth={2.4} />
                </button>
              </header>
              <ul className="tdock-list scroll-y">
                <AnimatePresence initial={false}>
                  {sorted.map((t) => (
                    <DockRow key={t.id} t={t} onNavigate={() => setOpen(false)} />
                  ))}
                </AnimatePresence>
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}

function DockRow({ t, onNavigate }: { t: KitchenTimer; onNavigate: () => void }) {
  const recipe = useData((s) => (t.recipeId ? s.recipes[t.recipeId] : undefined))
  const { pause, resume, addTime, dismiss } = useTimers.getState()
  const paused = !t.done && !t.endsAt

  const toggle = () => {
    buzz('selection')
    if (t.done) return dismiss(t.id)
    if (paused) resume(t.id)
    else pause(t.id)
  }

  const openRecipe = () => {
    if (!recipe) return
    buzz('light')
    onNavigate()
    const top = useNav.getState().stack.at(-1)?.route
    if (top?.name === 'recipe' && top.id === recipe.id) return
    useNav.getState().push({ name: 'recipe', id: recipe.id })
  }

  return (
    <motion.li
      layout
      className={`tdock-row ${t.done ? 'done' : ''} ${paused ? 'paused' : ''}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.18 } }}
      transition={spring}
    >
      <motion.button
        type="button"
        className="tdock-ringbtn"
        whileTap={{ scale: 0.88 }}
        onClick={toggle}
        aria-label={t.done ? `Dismiss ${t.label}` : paused ? `Resume ${t.label}` : `Pause ${t.label}`}
      >
        <TimerRing fraction={t.done ? 1 : timerFraction(t)} size={46} stroke={4}>
          {t.done ? <Check size={18} strokeWidth={3} /> : paused ? <Play size={15} fill="currentColor" strokeWidth={0} /> : <Pause size={15} fill="currentColor" strokeWidth={0} />}
        </TimerRing>
      </motion.button>
      <button type="button" className="tdock-row-text" onClick={openRecipe} disabled={!recipe}>
        <b>{t.done ? 'Done' : fmtClock(remainingMs(t))}</b>
        <span>
          {t.label}
          {recipe ? <span className="faint"> · {recipe.title}</span> : null}
        </span>
      </button>
      <motion.button
        type="button"
        className="tdock-btn"
        whileTap={{ scale: 0.88 }}
        aria-label="Add 1 minute"
        onClick={() => {
          buzz('light')
          addTime(t.id, 60)
        }}
      >
        +1
      </motion.button>
      <motion.button
        type="button"
        className="tdock-btn"
        whileTap={{ scale: 0.88 }}
        aria-label={`Dismiss ${t.label}`}
        onClick={() => {
          buzz('light')
          dismiss(t.id)
        }}
      >
        <X size={18} strokeWidth={2.6} />
      </motion.button>
    </motion.li>
  )
}
