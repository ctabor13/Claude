// What Claude is told about the recipe when you ask about it: the whole recipe (title, servings, times, ingredients,
// steps) and, in cook mode, the step you are on. Pure, so it is tested without the network.
import type { Recipe } from '../../types'

export interface AskContext {
  /** servings being cooked, when not the recipe's own */
  servings?: number
  /** the step the cook is on (0-based), or the step asked about */
  step?: number | null
  /** where the cook is: reading the recipe, or in cook mode */
  where?: 'recipe' | 'cook'
}

const mins = (n: number | null | undefined) => (n && n > 0 ? (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`) : '')

/** The recipe as plain text, the way a cook would read it out. */
export function recipeContext(r: Recipe, ctx: AskContext = {}): string {
  const lines: string[] = []
  lines.push(`Title: ${r.title}`)
  if (r.cuisine) lines.push(`Cuisine: ${r.cuisine}`)
  if (r.sourceName || r.author) lines.push(`From: ${[r.sourceName, r.author].filter(Boolean).join(', ')}`)
  const label = r.servingsLabel || 'servings'
  if (r.servings) {
    const making = ctx.servings && ctx.servings !== r.servings ? ctx.servings : null
    lines.push(
      making
        ? `Makes: ${r.servings} ${label}. The cook is making ${making} ${label}, so every amount is scaled by ${round(making / r.servings)}.`
        : `Makes: ${r.servings} ${label}`,
    )
  }
  const times = [
    r.prepMinutes ? `prep ${mins(r.prepMinutes)}` : '',
    r.cookMinutes ? `cook ${mins(r.cookMinutes)}` : '',
    r.totalMinutes ? `total ${mins(r.totalMinutes)}` : '',
  ].filter(Boolean)
  if (times.length) lines.push(`Time: ${times.join(', ')}`)
  if (r.description?.trim()) lines.push(`Description: ${oneLine(r.description)}`)

  lines.push('', 'Ingredients:')
  let group: string | null | undefined
  for (const ing of r.ingredients) {
    if ((ing.group ?? null) !== (group ?? null)) {
      group = ing.group ?? null
      if (group) lines.push(`${group}:`)
    }
    lines.push(`- ${oneLine(ing.raw)}`)
  }
  if (!r.ingredients.length) lines.push('(none listed)')

  lines.push('', 'Steps:')
  group = undefined
  r.steps.forEach((s, i) => {
    if ((s.group ?? null) !== (group ?? null)) {
      group = s.group ?? null
      if (group) lines.push(`${group}:`)
    }
    lines.push(`${i + 1}. ${oneLine(s.text)}`)
  })
  if (!r.steps.length) lines.push('(none listed)')

  const step = ctx.step != null && r.steps[ctx.step] ? ctx.step : null
  const where =
    step != null
      ? ctx.where === 'cook'
        ? `The cook is in cook mode, on step ${step + 1} of ${r.steps.length}: "${oneLine(r.steps[step].text)}"`
        : `The question is about step ${step + 1} of ${r.steps.length}: "${oneLine(r.steps[step].text)}"`
      : ctx.where === 'cook'
        ? 'The cook is in cook mode, following the steps.'
        : 'The cook is reading the recipe.'
  return `<recipe>\n${lines.join('\n')}\n</recipe>\n\n${where}`
}

/** What "Explain step N" asks. */
export function explainPrompt(r: Recipe, step: number): string {
  const text = r.steps[step]?.text ?? ''
  return `Explain step ${step + 1} of this recipe in more detail: "${oneLine(text)}" Say what to do and how, what to look for (colour, texture, sound or smell, timing cues) to know it's right, and one useful substitution or fix if something goes wrong.`
}

/** Suggested questions for a recipe: the usual ones, made specific to it. */
export function suggestedQuestions(r: Recipe, step?: number | null): string[] {
  const out: string[] = []
  if (step != null && r.steps[step]) out.push(`What should step ${step + 1} look like when it’s done?`)
  out.push('Can I make this ahead?')
  const swap = swappable(r)
  if (swap) out.push(`What can I use instead of ${swap}?`)
  out.push('How do I know it’s done?')
  out.push((r.servings ?? 0) <= 2 ? 'Can I double it?' : 'Can I halve it?')
  out.push('How long does it keep, and how do I store it?')
  return out
}

/** The ingredient people most often need to swap: a dairy, an alcohol or a less common item, not salt or water. */
export function swappable(r: Pick<Recipe, 'ingredients'>): string | null {
  const names = r.ingredients.map((i) => (i.name || i.raw).toLowerCase().replace(/\s*\([^)]*\)/g, '').trim()).filter(Boolean)
  const PANTRY = /^(?:salt|kosher salt|sea salt|black pepper|pepper|salt and pepper|water|ice|oil|olive oil|vegetable oil|cooking spray)$/
  const LIKELY = /\b(?:cream|buttermilk|wine|sherry|brandy|rum|mascarpone|ricotta|parmesan|pecorino|gruyere|fish sauce|miso|tahini|gochujang|harissa|shallots?|creme fraiche|sour cream|yogurt|coconut milk|anchov|capers|saffron|pancetta|guanciale|buttermilk|cornstarch|self-raising|cake flour|bread flour|egg)\b/
  return names.find((n) => LIKELY.test(n) && !PANTRY.test(n)) ?? names.find((n) => !PANTRY.test(n) && n.split(' ').length <= 3) ?? null
}

function oneLine(s: string) {
  return s.replace(/\s+/g, ' ').trim()
}

function round(n: number) {
  return Math.round(n * 100) / 100
}
