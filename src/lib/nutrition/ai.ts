// "Estimate with AI": Claude estimates the ingredient lines the food table couldn't match (or the cook asks about),
// with the user's own Anthropic key (Settings > Import). The answers become the cook's fixes of kind 'ai', marked as
// estimates everywhere they show. Loaded only when the cook asks, so the SDK stays out of the main bundle.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Ingredient, NutritionFix } from '../../types'
import { amountOf } from './grams'

const MODEL = 'claude-opus-5-5'

const Schema = z.object({
  items: z.array(
    z.object({
      id: z.string().describe('the id of the ingredient line, exactly as given'),
      grams: z.number().nullable().describe('estimated weight of the amount on the line, in grams; null if unknowable'),
      calories: z.number().describe('kcal for the whole amount on the line'),
      protein: z.number().describe('grams'),
      carbs: z.number().describe('grams of total carbohydrate'),
      fat: z.number().describe('grams'),
      fiber: z.number().describe('grams'),
      sugar: z.number().describe('grams'),
      sodium: z.number().describe('milligrams'),
      usd: z.number().nullable().describe('typical US supermarket cost of the amount used, in US dollars; null if unknowable'),
    }),
  ),
})

const SYSTEM = `You estimate nutrition and grocery cost for ingredient lines of a home recipe, for a calorie-tracking recipe app.

For each line, estimate for the WHOLE amount written on the line (not per serving, not per 100 g):
- its weight in grams, then calories (kcal), protein, total carbohydrate, fat, fiber and sugar in grams, and sodium in milligrams, using standard food composition values such as USDA FoodData Central. Count the food as it goes into the dish (raw meat, dry pasta) unless the line says it is cooked.
- the typical cost in US dollars at a mainstream US supermarket of the amount used (not the whole package).
If a line has no amount ("salt to taste"), estimate a typical amount for a recipe of this size. If a line names a product, use typical values for that kind of product. Never refuse: give your best estimate. Return one item per line, with its id exactly as given.`

export class NutritionAiError extends Error {}

export interface AiLine {
  ing: Ingredient
  /** the fix key the estimate is stored under */
  key: string
}

/** Asks Claude for estimates for these lines. Returns fixes by key. Throws NutritionAiError with a message to show. */
export async function estimateLines(input: {
  apiKey: string
  title: string
  servings: number
  lines: AiLine[]
  signal?: AbortSignal
}): Promise<Record<string, NutritionFix>> {
  const { apiKey, title, servings, lines, signal } = input
  if (!apiKey.trim()) throw new NutritionAiError('Add your Anthropic API key in Settings > Import to estimate with AI.')
  if (!lines.length) return {}
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 })
  const listed = lines.map((l, i) => `${i}: ${l.ing.raw || l.ing.name}`).join('\n')
  let message
  try {
    message = await client.beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'low', format: betaZodOutputFormat(Schema) },
        messages: [{ role: 'user', content: `Recipe: ${title} (makes ${servings} servings)\n\nIngredient lines (id: line):\n${listed}` }],
      },
      { signal },
    )
  } catch (e) {
    throw new NutritionAiError(friendlyError(e))
  }
  if (message.stop_reason === 'refusal') throw new NutritionAiError('Claude couldn’t estimate those. Try typing the values in.')
  const out = message.parsed_output
  if (!out) throw new NutritionAiError('The answer came back garbled. Please try again.')
  const fixes: Record<string, NutritionFix> = {}
  for (const item of out.items) {
    const line = lines[Number(item.id)]
    if (!line) continue
    const n = [item.calories, item.protein, item.carbs, item.fat, item.fiber, item.sugar, item.sodium].map((x) =>
      Number.isFinite(x) && x > 0 ? x : 0,
    ) as [number, number, number, number, number, number, number]
    fixes[line.key] = {
      k: 'ai',
      n,
      q: amountOf(line.ing),
      u: line.ing.unit ?? null,
      g: item.grams != null && item.grams > 0 ? item.grams : null,
      usd: item.usd != null && item.usd >= 0 ? Math.round(item.usd * 100) / 100 : null,
    }
  }
  if (!Object.keys(fixes).length) throw new NutritionAiError('Claude didn’t estimate any of them. Please try again.')
  return fixes
}

function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'That API key was not accepted. Check it in Settings > Import.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'That API key is not allowed to use this model.'
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests right now. Try again in a minute.'
  if (e instanceof Anthropic.BadRequestError) return 'Claude could not process that recipe.'
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError')) return 'Stopped.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Check your connection.'
  if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status ?? 'unknown'}).`
  return 'Something went wrong while estimating.'
}
