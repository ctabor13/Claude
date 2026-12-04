// Local-calendar date helpers. Plan dates are "YYYY-MM-DD" in the user's own timezone.

export function toKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function fromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function todayKey(): string {
  return toKey(new Date())
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function startOfWeek(d: Date, weekStart: 0 | 1): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diff = (x.getDay() - weekStart + 7) % 7
  return addDays(x, -diff)
}

export function weekDays(start: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

const WD = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const WDL = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const MD = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

export const fmtWeekday = (d: Date) => WD.format(d)
export const fmtWeekdayLong = (d: Date) => WDL.format(d)
export const fmtMonthDay = (d: Date) => MD.format(d)

export function fmtRange(a: Date, b: Date): string {
  if (a.getMonth() === b.getMonth()) {
    return `${MD.format(a)} – ${b.getDate()}`
  }
  return `${MD.format(a)} – ${MD.format(b)}`
}

export function relativeDay(key: string): string | null {
  const t = todayKey()
  if (key === t) return 'Today'
  if (key === toKey(addDays(new Date(), 1))) return 'Tomorrow'
  if (key === toKey(addDays(new Date(), -1))) return 'Yesterday'
  return null
}
