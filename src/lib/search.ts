import type { Recipe } from '../types'
import { totalMinutes } from './format'

function norm(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

/** Every word of the query must appear somewhere; title hits rank highest. */
export function searchRecipes(recipes: Recipe[], query: string): Recipe[] {
  // "#vegan" finds the tag "vegan" (tags are shown with a # everywhere)
  const words = norm(query)
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, ''))
    .filter(Boolean)
  if (!words.length) return recipes
  const scored: [Recipe, number][] = []
  for (const r of recipes) {
    const title = norm(r.title)
    const ings = norm(r.ingredients.map((i) => i.name).join(' | '))
    const meta = norm([r.tags.join(' '), r.cuisine, r.course, r.sourceName, r.description, r.notes].filter(Boolean).join(' '))
    let score = 0
    let ok = true
    for (const w of words) {
      if (title.includes(w)) score += title.startsWith(w) || title.includes(' ' + w) ? 10 : 6
      else if (ings.includes(w)) score += 4
      else if (meta.includes(w)) score += 2
      else {
        ok = false
        break
      }
    }
    if (ok) scored.push([r, score])
  }
  return scored.sort((a, b) => b[1] - a[1]).map((x) => x[0])
}

export type SortKey = 'recent' | 'az' | 'quick' | 'cooked' | 'rating'

export const SORTS: { id: SortKey; label: string }[] = [
  { id: 'recent', label: 'Recently added' },
  { id: 'az', label: 'A to Z' },
  { id: 'quick', label: 'Quickest' },
  { id: 'cooked', label: 'Most cooked' },
  { id: 'rating', label: 'Top rated' },
]

export function sortRecipes(list: Recipe[], key: SortKey): Recipe[] {
  const l = [...list]
  switch (key) {
    case 'az':
      return l.sort((a, b) => a.title.localeCompare(b.title))
    case 'quick':
      return l.sort((a, b) => (totalMinutes(a) ?? 999) - (totalMinutes(b) ?? 999))
    case 'cooked':
      return l.sort((a, b) => b.timesCooked - a.timesCooked || (b.lastCookedAt ?? 0) - (a.lastCookedAt ?? 0))
    case 'rating':
      return l.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    default:
      return l.sort((a, b) => b.createdAt - a.createdAt)
  }
}
