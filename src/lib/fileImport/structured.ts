// Building recipes from named fields (app exports, spreadsheets, Meal-Master...): whatever shape a field comes in
// (a string with newlines, an array of strings, an array of objects), it ends up as clean ingredients and steps.
import { courseFrom, parseDuration, parseServings, type ParsedRecipe } from '../parse'
import { toTags } from '../parse/meta'
import { textToIngredients, textToSteps } from '../importRecipe'
import { decodeHtmlEntities } from './decode'

export interface RecipeFields {
  title?: unknown
  description?: unknown
  ingredients?: unknown
  steps?: unknown
  servings?: unknown
  prep?: unknown
  cook?: unknown
  total?: unknown
  tags?: unknown
  course?: unknown
  cuisine?: unknown
  author?: unknown
  sourceUrl?: unknown
  sourceName?: unknown
  image?: unknown
}

const str = (v: unknown): string => {
  if (typeof v === 'string') return v
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return ''
}

/** Text from an HTML-ish field ("<p>Mix</p>", "&amp;"): tags become line breaks. */
export function plain(v: unknown): string {
  const s = str(v)
  if (!/[<&]/.test(s)) return s.replace(/\r\n?/g, '\n').trim()
  return decodeHtmlEntities(
    s
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** An ingredient written out from an app's object ({ quantity, unit, food, note } and friends). */
export function ingredientLine(v: unknown): string {
  if (typeof v === 'string' || typeof v === 'number') return plain(v)
  if (!v || typeof v !== 'object') return ''
  const o = v as Record<string, unknown>
  for (const k of ['display', 'originalText', 'original_text', 'raw', 'line', 'text', 'ingredient']) {
    const s = plain(o[k])
    if (s) return s
  }
  const name = (x: unknown) => (x && typeof x === 'object' ? plain((x as Record<string, unknown>).name) : plain(x))
  const amount = str(o.quantity ?? o.amount ?? o.qty)
  const parts = [amount && amount !== '0' ? amount : '', name(o.unit), name(o.food ?? o.name), plain(o.note) ? `, ${plain(o.note)}` : '']
  return parts.filter(Boolean).join(' ').replace(/\s+,/g, ',').trim()
}

/** A step from a string or an object ({ text }, { instruction }, HowToStep). */
function stepLine(v: unknown): string {
  if (typeof v === 'string') return plain(v)
  if (!v || typeof v !== 'object') return ''
  const o = v as Record<string, unknown>
  for (const k of ['text', 'instruction', 'instructions', 'description', 'body', 'step', 'name']) {
    const s = plain(o[k])
    if (s) return s
  }
  return ''
}

function lines(v: unknown, each: (x: unknown) => string): string {
  if (Array.isArray(v)) return v.map(each).filter(Boolean).join('\n')
  return plain(v)
}

function minutes(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : undefined
  const s = str(v).trim()
  if (!s) return undefined
  // "1:30" (hours:minutes) in MasterCook and spreadsheets
  const hm = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]) || undefined
  if (/^\d+$/.test(s)) return Number(s) || undefined
  return parseDuration(s) ?? undefined
}

function tagList(v: unknown): string[] {
  if (Array.isArray(v)) return toTags(v.map((x) => (x && typeof x === 'object' ? str((x as Record<string, unknown>).name) : str(x))))
  return toTags(str(v))
}

/** A recipe from loosely named fields, or null when there are no ingredients and no steps. */
export function recipeFromFields(f: RecipeFields): ParsedRecipe | null {
  const ingredientsText = lines(f.ingredients, ingredientLine)
  const stepsText = Array.isArray(f.steps) ? f.steps.map(stepLine).filter(Boolean).join('\n\n') : plain(f.steps)
  const ingredients = ingredientsText ? textToIngredients(ingredientsText).map(({ id: _id, ...rest }) => rest) : []
  const steps = stepsText ? textToSteps(stepsText).map(({ text, group }) => ({ text, group })) : []
  if (!ingredients.length && !steps.length) return null
  const out: ParsedRecipe = { ingredients, steps }
  const title = plain(f.title).split('\n')[0]?.trim()
  if (title) out.title = title.slice(0, 200)
  const description = plain(f.description)
  if (description) out.description = description.slice(0, 1200)
  const yields = parseServings(typeof f.servings === 'number' ? f.servings : str(f.servings))
  if (yields.servings) out.servings = yields.servings
  if (yields.label) out.servingsLabel = yields.label
  const prep = minutes(f.prep)
  const cook = minutes(f.cook)
  const total = minutes(f.total)
  if (prep) out.prepMinutes = prep
  if (cook) out.cookMinutes = cook
  if (total) out.totalMinutes = total
  else if (prep && cook) out.totalMinutes = prep + cook
  const tags = tagList(f.tags)
  if (tags.length) out.tags = tags
  const course = courseFrom([...tagList(f.course), ...tags])
  if (course) out.course = course
  const cuisine = plain(f.cuisine)
  if (cuisine) out.cuisine = cuisine
  const author = plain(f.author)
  if (author) out.author = author
  const url = str(f.sourceUrl).trim()
  if (/^https?:\/\//i.test(url)) out.sourceUrl = url
  const sourceName = plain(f.sourceName)
  if (sourceName && !/^https?:/i.test(sourceName)) out.sourceName = sourceName
  else if (/^https?:\/\//i.test(sourceName) && !out.sourceUrl) out.sourceUrl = sourceName
  const image = str(f.image).trim()
  if (/^https?:\/\//i.test(image)) out.image = image
  return out
}
