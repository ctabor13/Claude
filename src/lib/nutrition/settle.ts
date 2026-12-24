// When a recipe never said how many it makes, the app works it out instead of asking (the cook doesn't know either):
//   1. the recipe's own page, read again for its yield ("Yield: 60 clusters"), when it came from one and this device
//      can read pages (the Android app, or a browser with the link proxy);
//   2. the recipe's own words ("makes about 5 dozen");
//   3. an estimate from a typical piece of that kind of dish (about 110 kcal a candy cluster), kept marked as a guess.
// The ingredients don't change: only the count, so calories and cost per piece come out right. Once per recipe a session.
import type { Recipe } from '../../types'
import { useData } from '../../store/data'
import { isNative } from '../platform'
import { TOO_MUCH, servingCheck, unknownCount, yieldFromText } from './yield'

const tried = new Set<string>()

export type Settled = { n: number; label: string; from: 'page' | 'text' | 'estimate' }

async function fromPage(r: Recipe): Promise<{ servings: number; label?: string } | null> {
  const url = r.sourceUrl
  if (!url || !/^https?:/i.test(url)) return null
  const proxy = useData.getState().settings.corsProxy
  if (!isNative && !proxy) return null
  if (/tiktok\.com|instagram\.com|youtube\.com|youtu\.be|facebook\.com/i.test(url)) return null
  try {
    const [{ fetchText }, { recipeFromHtml }] = await Promise.all([import('../platform'), import('../importRecipe')])
    const html = await fetchText(url, proxy ? { corsProxy: proxy } : undefined)
    const page = html ? recipeFromHtml(html, url) : null
    return page?.servings && page.servings > 0 ? { servings: Math.round(page.servings), label: page.servingsLabel } : null
  } catch {
    return null
  }
}

/** Works out and saves how many a recipe makes, when it never said. Null when it isn't one of those (or it ran). */
export async function settleServings(r: Recipe, perKcal: number | null | undefined): Promise<Settled | null> {
  if (tried.has(r.id) || !unknownCount(r)) return null
  const check = servingCheck(r, perKcal)
  if (!check) return null
  tried.add(r.id)
  const total = check.total
  const ok = (n: number) => n > 0 && total / n <= TOO_MUCH
  let out: Settled | null = null
  const page = await fromPage(r)
  if (page && ok(page.servings)) out = { n: page.servings, label: page.label || check.suggestions[0]?.label || 'servings', from: 'page' }
  if (!out) {
    const said = yieldFromText([r.description ?? '', r.notes ?? '', ...r.steps.map((s) => s.text)].join(' \n '))
    if (said && ok(said.n)) out = { n: said.n, label: check.suggestions[0]?.label ?? said.label, from: 'text' }
  }
  if (!out) {
    const best = check.suggestions.find((s) => !s.fromText) ?? check.suggestions[0]
    if (best) out = { n: best.n, label: best.label, from: 'estimate' }
  }
  if (!out) return null
  const now = useData.getState().recipes[r.id]
  // Changed meanwhile (the cook set it): leave it.
  if (!now || now.servings !== r.servings || now.madeYield) return null
  useData.getState().updateRecipe(r.id, {
    servings: out.n,
    servingsLabel: out.label && out.label !== 'servings' ? out.label : now.servingsLabel,
    // From the recipe itself: settled. An estimate stays a guess, so the card says so.
    servingsGuessed: out.from === 'estimate',
  })
  return out
}
