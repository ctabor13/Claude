// TheMealDB source: a free, documented recipe API (themealdb.com/api.php) with the public test key "1".
//   search.php?s=<name>    whole meals whose name contains the text
//   filter.php?c=<Category> / ?a=<Area> / ?i=<ingredient>    { strMeal, strMealThumb, idMeal } only
//   lookup.php?i=<id>      one whole meal
// A whole meal has its ingredients in strIngredient1..20 with amounts in strMeasure1..20, the method in strInstructions,
// a photo, category, area and tags, so it maps straight to a recipe with no page to read.
import type { Course } from '../../types'
import { courseFrom, parseIngredient, type ParsedRecipe } from '../parse'
import type { DiscoverResult } from './types'
import { canonicalUrl } from './merge'

export const MEALDB_API = 'https://www.themealdb.com/api/json/v1/1'
export const MEALDB_NAME = 'TheMealDB'
export const MEALDB_SITE = 'themealdb'
/** At most this many meals per search (filters can list dozens). */
export const MEALDB_MAX = 16

const CATEGORIES: Record<string, string> = {
  beef: 'Beef', breakfast: 'Breakfast', chicken: 'Chicken', dessert: 'Dessert', goat: 'Goat', lamb: 'Lamb',
  pasta: 'Pasta', pork: 'Pork', seafood: 'Seafood', fish: 'Seafood', side: 'Side', 'side dish': 'Side',
  starter: 'Starter', appetizer: 'Starter', appetiser: 'Starter', vegan: 'Vegan', vegetarian: 'Vegetarian', veggie: 'Vegetarian',
}
const AREAS = [
  'American', 'British', 'Canadian', 'Chinese', 'Croatian', 'Dutch', 'Egyptian', 'Filipino', 'French', 'Greek', 'Indian',
  'Irish', 'Italian', 'Jamaican', 'Japanese', 'Kenyan', 'Malaysian', 'Mexican', 'Moroccan', 'Polish', 'Portuguese',
  'Russian', 'Spanish', 'Thai', 'Tunisian', 'Turkish', 'Ukrainian', 'Uruguayan', 'Vietnamese',
]

/** "Vegan recipes", "desserts", "italian food" -> the bare word. */
function bareQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s+(?:recipes?|food|dishes|dish|meals?|ideas|cuisine|cooking)$/, '')
    .trim()
}

/**
 * The requests for one search: always the name search; plus the category, area or main-ingredient list when the
 * query is one ("vegan", "italian", "salmon"), since the name search alone misses those.
 */
export function mealdbSearchUrls(query: string): string[] {
  const q = query.trim()
  if (!q) return []
  const urls = [`${MEALDB_API}/search.php?s=${encodeURIComponent(q)}`]
  const bare = bareQuery(q)
  const single = bare.replace(/(?:es|s)$/, '')
  const category = CATEGORIES[bare] ?? CATEGORIES[single] ?? CATEGORIES[bare.replace(/s$/, '')]
  const area = AREAS.find((a) => a.toLowerCase() === bare)
  if (category) urls.push(`${MEALDB_API}/filter.php?c=${encodeURIComponent(category)}`)
  else if (area) urls.push(`${MEALDB_API}/filter.php?a=${encodeURIComponent(area)}`)
  else if (bare.split(' ').length <= 3 && /^[a-z][a-z ]+$/.test(bare)) {
    urls.push(`${MEALDB_API}/filter.php?i=${encodeURIComponent(bare.replace(/ /g, '_'))}`)
  }
  return urls
}

export function mealLookupUrl(id: string): string {
  return `${MEALDB_API}/lookup.php?i=${encodeURIComponent(id)}`
}

/** The meal's page on TheMealDB's website. */
export function mealPageUrl(id: string): string {
  return `https://www.themealdb.com/meal/${encodeURIComponent(id)}`
}

type Meal = Record<string, unknown>

/** The meals in an answer ({ meals: [...] }; { meals: null } when nothing matched). */
export function parseMeals(body: unknown): Meal[] {
  let data = body
  if (typeof body === 'string') {
    try {
      data = JSON.parse(body.replace(/^﻿/, ''))
    } catch {
      return []
    }
  }
  const meals = typeof data === 'object' && data !== null ? (data as { meals?: unknown }).meals : null
  return Array.isArray(meals) ? meals.filter((m): m is Meal => typeof m === 'object' && m !== null && !!str(m.idMeal) && !!str(m.strMeal)) : []
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
}

function httpsUrl(v: unknown): string | undefined {
  const s = str(v)
  if (!s) return undefined
  try {
    const u = new URL(s)
    if (u.protocol === 'http:') u.protocol = 'https:'
    return u.protocol === 'https:' ? u.href : undefined
  } catch {
    return undefined
  }
}

/** A whole meal (from search.php or lookup.php) has its method; filter.php gives only name, photo and id. */
export function isWholeMeal(m: Meal): boolean {
  return !!str(m.strInstructions)
}

export function mealToResult(m: Meal): DiscoverResult {
  const id = str(m.idMeal)
  const url = mealPageUrl(id)
  const image = httpsUrl(m.strMealThumb)
  const whole = isWholeMeal(m)
  const video = httpsUrl(m.strYoutube)
  const original = httpsUrl(m.strSource)
  return {
    key: canonicalUrl(url),
    kind: 'mealdb',
    site: MEALDB_SITE,
    siteName: MEALDB_NAME,
    url,
    title: str(m.strMeal),
    mealId: id,
    ...(image ? { image } : {}),
    ...(whole ? { recipe: mealToRecipe(m) } : {}),
    ...(video ? { video } : {}),
    ...(original ? { original } : {}),
  }
}

/** Amounts that read as a note after the ingredient: "Salt, to taste", not "To taste Salt". */
const NOTE_MEASURE = /^(?:to taste|to serve|for serving|to garnish|for garnish|garnish|as (?:required|needed)|dusting|for dusting|for frying|for greasing|to glaze|drizzle|splash|sprinkling|sprinkle|topping|optional)$/i

/** Words that keep their capital in an ingredient name. */
const PROPER = /^(?:parmesan|parmigiano|reggiano|worcestershire|dijon|greek|italian|french|thai|chinese|mexican|cajun|tabasco|sriracha|gruy[eè]re|camembert|brie|stilton|mozzarella|cheddar|madras|garam|basmati|jasmine|arborio|bramley|maris|piper|demerara|muscovado|kalamata|english|spanish|japanese|korean|chipotle)$/i

/** TheMealDB writes "Chicken Thighs", "Olive Oil": lower-case, like a recipe would, keeping cheeses and place names. */
function ingredientName(name: string): string {
  const parts = name.split(/(\s+)/)
  const titleCase = parts.filter((p) => /\S/.test(p)).every((w) => /^[A-Z][a-z'’-]*$/.test(w) || !/[a-z]/i.test(w))
  if (!titleCase) return name
  return parts.map((w) => (PROPER.test(w) ? w : w.toLowerCase())).join('')
}

function ingredientLine(measure: string, name: string): string {
  const m = measure.replace(/\s+/g, ' ').trim()
  if (!m) return name
  if (NOTE_MEASURE.test(m)) return `${name}, ${m.toLowerCase()}`
  // "Handful", "Pinch": a word, not an amount, reads lower-case before the name
  return `${/\d/.test(m) ? m : m.toLowerCase()} ${name}`
}

/** "STEP 1", "1.", "Step 2:" lines and leading numbers are not part of a step. */
const STEP_LABEL = /^\s*(?:step\s*\d+\s*[:.)-]?|\d{1,2}\s*[.):-]|\d{1,2}$)\s*/i

/**
 * TheMealDB's method is one text: lines separated by \r\n, sometimes with "STEP 1" lines, sometimes one long
 * paragraph. One step per line; a long paragraph is cut into steps of a few sentences.
 */
export function splitInstructions(text: string): string[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[​-‍﻿]/g, '').trim())
    .filter((l) => l && !/^\s*step\s*\d+\s*[:.)-]?\s*$/i.test(l) && !/^\d{1,2}[.)]?$/.test(l))
    .map((l) => l.replace(STEP_LABEL, '').replace(/^[-•*▪]\s*/, '').trim())
    .filter(Boolean)
  const out: string[] = []
  for (const line of lines) {
    if (line.length <= 320) {
      out.push(line)
      continue
    }
    // A wall of text: about two sentences per step.
    const sentences = line.match(/[^.!?]+(?:[.!?]+["”’)]?|$)/g)?.map((s) => s.trim()).filter(Boolean) ?? [line]
    let cur = ''
    for (const s of sentences) {
      if (cur && cur.length + s.length > 240) {
        out.push(cur)
        cur = s
      } else cur = cur ? `${cur} ${s}` : s
    }
    if (cur) out.push(cur)
  }
  return out
}

const MEAT_CATEGORIES = /^(?:beef|chicken|goat|lamb|pork|seafood|pasta|vegan|vegetarian|miscellaneous)$/i

/** A whole meal as a recipe, credited to TheMealDB. */
export function mealToRecipe(m: Meal): ParsedRecipe {
  const ingredients: ParsedRecipe['ingredients'] = []
  for (let i = 1; i <= 20; i++) {
    const name = str(m[`strIngredient${i}`])
    if (!name) continue
    const line = ingredientLine(str(m[`strMeasure${i}`]), ingredientName(name))
    try {
      const ing = parseIngredient(line)
      ingredients.push({ ...ing, raw: line })
    } catch {
      ingredients.push({ raw: line, quantity: null, unit: null, name: line })
    }
  }
  const steps = splitInstructions(str(m.strInstructions)).map((text) => ({ text }))
  const category = str(m.strCategory)
  const area = str(m.strArea)
  const tags = [category, area !== 'Unknown' ? area : '', ...str(m.strTags).split(',')]
    .map((t) => t.trim().toLowerCase())
    .filter((t, i, all) => t && t.length <= 30 && all.indexOf(t) === i)
  const course: Course | undefined = courseFrom([category]) ?? (MEAT_CATEGORIES.test(category) ? 'dinner' : undefined)
  const image = httpsUrl(m.strMealThumb)
  const out: ParsedRecipe = {
    title: str(m.strMeal),
    ingredients,
    steps,
    sourceUrl: mealPageUrl(str(m.idMeal)),
    sourceName: MEALDB_NAME,
    tags,
  }
  if (image) out.image = image
  if (area && area !== 'Unknown') out.cuisine = area
  if (course) out.course = course
  return out
}

/**
 * One search's answers (one per request in mealdbSearchUrls) as results: whole meals first, then the ones a filter
 * listed, without repeats, at most MEALDB_MAX.
 */
export function mealResults(bodies: unknown[]): DiscoverResult[] {
  const seen = new Set<string>()
  const meals = bodies.flatMap(parseMeals)
  const ordered = [...meals.filter(isWholeMeal), ...meals.filter((m) => !isWholeMeal(m))]
  const out: DiscoverResult[] = []
  for (const m of ordered) {
    const id = str(m.idMeal)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(mealToResult(m))
    if (out.length >= MEALDB_MAX) break
  }
  return out
}
