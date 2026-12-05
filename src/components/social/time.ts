// Times in chats and lists: "now", "5m", "2h", "Yesterday", "Mon", "3 Dec". Pure (the clock can be passed in).

const DAY = 86_400_000
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const weekdayLongFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const dateYearFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Whole calendar days between two times (0 = same day). */
export function daysBetween(a: number, b: number): number {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY)
}

/** Compact time for lists: "now", "5m", "3h", "Yesterday", "Tue", "3 Dec". */
export function ago(t: number | null | undefined, now = Date.now()): string {
  if (!t) return ''
  const s = Math.max(0, now - t) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  const days = daysBetween(t, now)
  if (days === 0) return `${Math.floor(s / 3600)}h`
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekdayFmt.format(t)
  return new Date(t).getFullYear() === new Date(now).getFullYear() ? dateFmt.format(t) : dateYearFmt.format(t)
}

/** "14:05" / "2:05 PM", in the device's style. */
export function clock(t: number): string {
  return clockFmt.format(t)
}

/** Day headings in a chat: "Today", "Yesterday", "Monday", "3 Dec". */
export function dayLabel(t: number, now = Date.now()): string {
  const days = daysBetween(t, now)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekdayLongFmt.format(t)
  return new Date(t).getFullYear() === new Date(now).getFullYear() ? dateFmt.format(t) : dateYearFmt.format(t)
}
