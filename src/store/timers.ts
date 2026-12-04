// Kitchen timers, shared by recipe detail and cook mode. Several can run at once.
import { create } from 'zustand'
import { uid } from '../lib/id'
import { buzz } from '../lib/haptics'
import { toast } from './toast'
import { onIdle } from '../lib/motion'

export interface KitchenTimer {
  id: string
  label: string
  recipeId?: string
  totalMs: number
  /** epoch ms when it rings; null while paused */
  endsAt: number | null
  /** remaining ms while paused */
  remainingMs: number
  done: boolean
}

interface TimerState {
  timers: KitchenTimer[]
  start(label: string, seconds: number, recipeId?: string): string
  pause(id: string): void
  resume(id: string): void
  addTime(id: string, seconds: number): void
  dismiss(id: string): void
}

export const useTimers = create<TimerState>()((set, get) => ({
  timers: [],
  start(label, seconds, recipeId) {
    const id = uid('t')
    const totalMs = seconds * 1000
    set((s) => ({
      timers: [...s.timers, { id, label, recipeId, totalMs, endsAt: Date.now() + totalMs, remainingMs: totalMs, done: false }],
    }))
    buzz('medium')
    ensureTicking()
    // Unlock WebAudio for the alarm while we still hold this tap's user activation, but off the tap's own frame
    // (creating an AudioContext is slow enough to stall an animation).
    onIdle(primeAudio, 1500)
    return id
  },
  pause(id) {
    set((s) => ({
      timers: s.timers.map((t) =>
        t.id === id && t.endsAt ? { ...t, remainingMs: Math.max(0, t.endsAt - Date.now()), endsAt: null } : t,
      ),
    }))
  },
  resume(id) {
    set((s) => ({
      timers: s.timers.map((t) => (t.id === id && !t.endsAt ? { ...t, endsAt: Date.now() + t.remainingMs } : t)),
    }))
    ensureTicking()
  },
  addTime(id, seconds) {
    set((s) => ({
      timers: s.timers.map((t) => {
        if (t.id !== id) return t
        const base = t.done ? Date.now() : (t.endsAt ?? Date.now())
        return t.endsAt || t.done
          ? { ...t, done: false, endsAt: base + seconds * 1000, totalMs: t.totalMs + seconds * 1000 }
          : { ...t, remainingMs: t.remainingMs + seconds * 1000, totalMs: t.totalMs + seconds * 1000 }
      }),
    }))
    stopAlarm()
    ensureTicking()
  },
  dismiss(id) {
    set((s) => ({ timers: s.timers.filter((t) => t.id !== id) }))
    if (!get().timers.some((t) => t.done)) stopAlarm()
  },
}))

export function remainingMs(t: KitchenTimer, now = Date.now()) {
  if (t.done) return 0
  return t.endsAt ? Math.max(0, t.endsAt - now) : t.remainingMs
}

export function fmtClock(ms: number) {
  const s = Math.ceil(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`
}

// One shared ticker: checks for finished timers. UI components animate themselves via their own rAF/interval.
let ticking: ReturnType<typeof setInterval> | null = null
function ensureTicking() {
  if (ticking) return
  ticking = setInterval(() => {
    const { timers } = useTimers.getState()
    const now = Date.now()
    let changed = false
    const next = timers.map((t) => {
      if (!t.done && t.endsAt && t.endsAt <= now) {
        changed = true
        ring(t)
        return { ...t, done: true, endsAt: null, remainingMs: 0 }
      }
      return t
    })
    if (changed) useTimers.setState({ timers: next })
    if (!next.some((t) => t.endsAt)) {
      clearInterval(ticking!)
      ticking = null
    }
  }, 250)
}

// Alarm: a soft two-tone chime repeated until dismissed, plus vibration.
let alarm: ReturnType<typeof setInterval> | null = null
let audio: AudioContext | null = null

function chime() {
  try {
    audio ??= new AudioContext()
    const ctx = audio
    const now = ctx.currentTime
    ;[880, 1318.5].forEach((f, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, now + i * 0.18)
      g.gain.exponentialRampToValueAtTime(0.35, now + i * 0.18 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.9)
      o.connect(g).connect(ctx.destination)
      o.start(now + i * 0.18)
      o.stop(now + i * 0.18 + 1)
    })
  } catch {
    /* audio not allowed */
  }
}

function ring(t: KitchenTimer) {
  toast({ text: `${t.label} is done`, icon: 'check' }, 6000)
  buzz('warning')
  try {
    navigator.vibrate?.([300, 120, 300, 120, 500])
  } catch {
    /* ignore */
  }
  chime()
  if (!alarm) {
    let n = 0
    alarm = setInterval(() => {
      if (++n > 12) return stopAlarm()
      chime()
      try {
        navigator.vibrate?.([250, 100, 250])
      } catch {
        /* ignore */
      }
    }, 2600)
  }
}

export function stopAlarm() {
  if (alarm) clearInterval(alarm)
  alarm = null
}

/** Unlocks WebAudio (called when a timer starts, so the alarm can play later). */
export function primeAudio() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
  } catch {
    /* ignore */
  }
}
