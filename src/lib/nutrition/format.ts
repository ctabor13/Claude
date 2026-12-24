// Calories, grams and money as the app shows them.
import type { Nutrition, Recipe } from '../../types'

const INT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 1240 -> "1,240" */
export function kcal(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? '–' : INT.format(Math.round(n))
}

/** Grams: whole numbers from 10, one decimal below ("0.4 g", "12 g"). */
export function grams(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '–'
  if (n >= 10 || n === 0) return INT.format(Math.round(n))
  return (Math.round(n * 10) / 10).toString()
}

/** "$2.40"; under a cent "<$0.01". */
export function money(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return '–'
  if (usd > 0 && usd < 0.01) return '<$0.01'
  return USD.format(usd)
}

/** Share of calories from protein, carbs and fat (4, 4 and 9 kcal a gram), as fractions that add up to 1. */
export function macroSplit(n: Nutrition): { protein: number; carbs: number; fat: number } {
  const p = (n.protein ?? 0) * 4
  const c = (n.carbs ?? 0) * 4
  const f = (n.fat ?? 0) * 9
  const t = p + c + f
  return t > 0 ? { protein: p / t, carbs: c / t, fat: f / t } : { protein: 0, carbs: 0, fat: 0 }
}

/** A nutrition summary line for shared text: "Per serving: about 520 kcal, 32 g protein, 40 g carbs, 18 g fat". */
export function nutritionLine(n: Nutrition, costPerServing?: number | null): string {
  const parts = [`about ${kcal(n.calories)} kcal`]
  if (n.protein != null) parts.push(`${grams(n.protein)} g protein`)
  if (n.carbs != null) parts.push(`${grams(n.carbs)} g carbs`)
  if (n.fat != null) parts.push(`${grams(n.fat)} g fat`)
  let line = `Per serving: ${parts.join(', ')}`
  if (costPerServing != null) line += `; about ${money(costPerServing)}`
  return line + ' (estimate)'
}

/** Servings as a cook says them: 0.5 -> "½", 1.5 -> "1½". */
export function servingsLabel(n: number): string {
  const whole = Math.floor(n)
  const frac = n - whole
  const f = Math.abs(frac - 0.5) < 0.01 ? '½' : Math.abs(frac - 0.25) < 0.01 ? '¼' : Math.abs(frac - 0.75) < 0.01 ? '¾' : frac > 0.01 ? String(Math.round(frac * 100) / 100).slice(1) : ''
  return whole === 0 && f ? f : `${whole}${f}`
}

/** What one serving is called: "serving", or the recipe's own word ("cookie", "slice"). */
export function servingWord(r: Pick<Recipe, 'servingsLabel'>, n: number): string {
  const label = r.servingsLabel?.trim().toLowerCase()
  const many = label && label !== 'servings' ? label : 'servings'
  if (n !== 1) return many
  return many.replace(/(\S+)$/, (w) => ONE[w] ?? (/[^aeiou]ies$/.test(w) ? w.slice(0, -3) + 'y' : /(ch|sh|x)es$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, '')))
}

const ONE: Record<string, string> = { cookies: 'cookie', brownies: 'brownie', pies: 'pie', smoothies: 'smoothie', loaves: 'loaf', halves: 'half', people: 'person' }

/** "a serving", "a cookie", "an egg roll" */
export function aServing(r: Pick<Recipe, 'servingsLabel'>): string {
  const w = servingWord(r, 1)
  return (/^[aeiou]/.test(w) ? 'an ' : 'a ') + w
}
