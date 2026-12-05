// Small actions the help panel's parts share (loaded with the panel).
import { glossary } from './glossary'
import { watchSearch } from './store'
import { termById } from './terms'

/** The Watch tab on a technique: "How to fold", "How to make a roux". */
export function watchTechnique(recipeId: string, id: string, autoplay = false) {
  const t = termById(id)
  const g = glossary(id)
  if (!t || !g) return
  const label = t.how ? `How to ${t.how}` : t.noun ? t.label : `How to ${t.label.toLowerCase()}`
  watchSearch(recipeId, { q: g.watch, label, kind: 'technique', autoplay })
}

/** The Watch tab on a search Claude suggested ("how to temper eggs"). */
export function watchSuggested(recipeId: string, q: string) {
  const label = q.charAt(0).toUpperCase() + q.slice(1)
  watchSearch(recipeId, { q, label, kind: /^how to\s/i.test(q) ? 'technique' : 'search', autoplay: true })
}
