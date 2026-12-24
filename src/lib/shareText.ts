// What Igloo Eats sends to other apps (the system share sheet, or the clipboard): one recipe, several, a cookbook, or
// the week's plan, as plain text that reads well in a message.
import type { MealSlot, PlanEntry, Recipe } from '../types'
import { fmtMonthDay, fmtWeekdayLong, fromKey } from './dates'
import { useData } from '../store/data'
import { nutritionPrefs, perServing } from './nutrition'
import { nutritionLine } from './nutrition/format'

type Shared = Pick<Recipe, 'title' | 'ingredients' | 'steps' | 'sourceUrl'> & Partial<Pick<Recipe, 'nutrition' | 'nutritionCalc' | 'servings'>>

/** "Per serving: about 520 kcal, ..." when the recipe has numbers and Settings > Nutrition shows them. */
function nutritionText(r: Shared): string {
  const prefs = nutritionPrefs(useData.getState().settings)
  if (!prefs.calories || (!r.nutritionCalc && !r.nutrition)) return ''
  const p = perServing({ nutrition: r.nutrition, nutritionCalc: r.nutritionCalc, servings: r.servings ?? 1 })
  return p ? `\n${nutritionLine(p.per, prefs.cost ? p.cost : null)}` : ''
}

/** A whole recipe: title, ingredients, steps, its numbers per serving, and its link. */
export function recipeText(r: Shared): string {
  const lines = [
    r.title,
    '',
    ...r.ingredients.map((i) => '• ' + i.raw),
    '',
    ...r.steps.map((s, n) => `${n + 1}. ${s.text}`),
    ...[nutritionText(r)].filter(Boolean),
    r.sourceUrl ? `\n${r.sourceUrl}` : '',
  ]
  return lines.join('\n').trim()
}

/** Past this many, a cookbook goes as a list of titles (with links) rather than every recipe in full. */
export const FULL_LIMIT = 8

/** Several recipes, one after another; a long set becomes a list of titles and links. */
export function recipesText(rs: Shared[], heading?: string): string {
  if (rs.length === 1 && !heading) return recipeText(rs[0])
  const head = heading ?? `${rs.length} recipes`
  if (rs.length > FULL_LIMIT) {
    return [head, '', ...rs.map((r) => `• ${r.title}${r.sourceUrl ? ` ${r.sourceUrl}` : ''}`)].join('\n')
  }
  return [head, ...rs.map((r) => `\n\n${recipeText(r)}`)].join('').trim()
}

const SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']
const SLOT_NAME: Record<MealSlot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' }

/** The plan for some days ("YYYY-MM-DD" keys, in order), day by day with each meal. Days with nothing are left out. */
export function planText(heading: string, days: string[], plan: PlanEntry[], recipes: Record<string, Pick<Recipe, 'title'>>): string {
  const out: string[] = [heading]
  for (const day of days) {
    const meals = plan
      .filter((p) => p.date === day && (p.recipeId ? recipes[p.recipeId] : p.note))
      .sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot) || a.order - b.order)
    if (!meals.length) continue
    const d = fromKey(day)
    out.push('', `${fmtWeekdayLong(d)}, ${fmtMonthDay(d)}`)
    for (const m of meals) out.push(`• ${SLOT_NAME[m.slot]}: ${m.recipeId ? recipes[m.recipeId].title : m.note}`)
  }
  return out.length > 1 ? out.join('\n') : ''
}
