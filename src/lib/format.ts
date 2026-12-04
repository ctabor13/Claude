export function minutesLabel(min?: number | null): string | null {
  if (!min || min <= 0) return null
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

export function shortMinutes(min?: number | null): string | null {
  if (!min || min <= 0) return null
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

export function totalMinutes(r: { totalMinutes?: number | null; prepMinutes?: number | null; cookMinutes?: number | null }) {
  return r.totalMinutes || (r.prepMinutes || 0) + (r.cookMinutes || 0) || null
}

export function hostname(url?: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

export function plural(n: number, one: string, many = one + 's') {
  return `${n} ${n === 1 ? one : many}`
}

/** An ingredient's prep note as it follows the name: ", finely chopped", or " (280 g)" for an aside. */
export function noteSuffix(note?: string | null): string {
  if (!note) return ''
  return /^[(\[]/.test(note) ? ' ' + note : ', ' + note
}
