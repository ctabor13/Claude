// Durations: ISO 8601 ("PT1H30M") and human text ("1 hr 15 mins") <-> minutes.

import { parseQuantity } from './quantity'

const ISO_RE =
  /^P(?:(\d+(?:[.,]\d+)?)Y)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i

const num = (s: string | undefined) => (s ? parseFloat(s.replace(',', '.')) : 0)

/**
 * Parse an ISO 8601 duration into whole minutes: "PT1H30M" -> 90, "PT90M" -> 90,
 * "P0DT0H20M" -> 20, "PT1H" -> 60, "PT45S" -> 1. Years and months are
 * approximated (365 / 30 days). Returns null for anything that is not ISO.
 */
export function parseIsoDuration(s: string | null | undefined): number | null {
  if (!s) return null
  const t = String(s).trim().replace(/\s+/g, '')
  if (!/^P/i.test(t) || /^PT?$/i.test(t)) return null
  const m = ISO_RE.exec(t)
  if (!m) return null
  const [, y, mo, w, d, h, mi, sec] = m
  const minutes =
    num(y) * 525600 + num(mo) * 43200 + num(w) * 10080 + num(d) * 1440 + num(h) * 60 + num(mi) + num(sec) / 60
  return Math.round(minutes)
}

const UNIT_RE = /\s*-?\s*(days?|d|hours?|hrs?\.?|h|minutes?|mins?\.?|m|seconds?|secs?\.?|s)(?![\p{L}])/iuy

function unitMinutes(u: string): number {
  const c = u.toLowerCase()
  if (c.startsWith('d')) return 1440
  if (c.startsWith('h')) return 60
  if (c.startsWith('s')) return 1 / 60
  return 1
}

/**
 * Parse free text such as "1 hr 15 mins", "1h30", "90 minutes", "1½ hours",
 * "half an hour", "1:15" or "25-30 min" into whole minutes. Ranges use the
 * upper bound (the conservative figure for planning). Returns null when no
 * duration is found.
 */
export function parseHumanDuration(s: string | null | undefined): number | null {
  if (!s) return null
  const t = String(s).trim()
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t)
  if (clock) return parseInt(clock[1], 10) * 60 + parseInt(clock[2], 10) + Math.round(parseInt(clock[3] ?? '0', 10) / 60)

  let total = 0
  let found = false
  let lastUnit = 0
  let i = 0
  while (i < t.length) {
    // Only start reading at a word boundary ("1h30" is fine: letter then digit).
    if (i > 0 && ((/\p{L}/u.test(t[i - 1]) && /\p{L}/u.test(t[i])) || (/\d/.test(t[i - 1]) && /\d/.test(t[i])))) {
      i++
      continue
    }
    const q = /[\d½¼¾⅓⅔⅛]|\b(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b/iy
    q.lastIndex = i
    if (!q.test(t)) {
      i++
      continue
    }
    const amount = parseQuantity(t.slice(i))
    if (!amount) {
      i++
      continue
    }
    const after = i + amount.length
    UNIT_RE.lastIndex = after
    const u = UNIT_RE.exec(t)
    if (u) {
      const per = unitMinutes(u[1])
      total += (amount.max ?? amount.value) * per
      lastUnit = per
      found = true
      i = after + u[0].length
      continue
    }
    // "1h30": a bare number right after hours means minutes.
    if (lastUnit === 60 && /^\s*\d{1,2}\s*$/.test(t.slice(i))) {
      total += amount.value
      break
    }
    i = after
  }
  return found ? Math.round(total) : null
}

/** Parse either ISO 8601 or human text; numbers are taken as minutes. */
export function parseDuration(s: string | number | null | undefined): number | null {
  if (s == null) return null
  if (typeof s === 'number') return Number.isFinite(s) && s >= 0 ? Math.round(s) : null
  return parseIsoDuration(s) ?? parseHumanDuration(s)
}

/**
 * Format minutes for display: 45 -> "45 min", 60 -> "1 hr", 75 -> "1 hr 15 min",
 * 1500 -> "1 day 1 hr". Returns '' for invalid input.
 */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return ''
  const m = Math.round(minutes)
  if (m < 60) return `${m} min`
  const days = Math.floor(m / 1440)
  const hours = Math.floor((m % 1440) / 60)
  const mins = m % 60
  const parts: string[] = []
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`)
  if (hours) parts.push(`${hours} hr`)
  if (mins) parts.push(`${mins} min`)
  return parts.join(' ')
}
