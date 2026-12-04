// Recipe metadata helpers shared by the text and HTML importers.

import type { Course, Nutrition } from '../../types'
import { NUMBER_WORDS, collapseSpaces } from './util'

/** One step of an imported recipe. */
export interface ParsedStep {
  text: string
  group?: string | null
}

const GENERIC_SERVING_WORDS = /^(?:servings?|serves|people|persons?|portions?|adults?|guests?|individuals?|plates?|bowls?)$/i

/**
 * Read servings from a yield: 4, "4", "4 servings", "Serves 4-6", "Makes 12 cookies",
 * "Yield: 2 loaves", "two dozen cookies". The label is kept only when it names
 * something other than servings ("cookies", "loaves", "slices").
 */
export function parseServings(value: unknown): { servings?: number; label?: string } {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? { servings: value } : {}
  if (typeof value !== 'string') return {}
  const s = collapseSpaces(value)
    .replace(/^(?:serves|servings?|serving size|yields?|makes|portions?|feeds|for)\s*[:\-–]?\s*/i, '')
    .replace(/^(?:about|approx\.?|approximately|up to|around)\s+/i, '')
  const m =
    /^(\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a)(?:\s*(?:-|–|—|to|or)\s*(\d+))?\s*(?:x\s+)?(dozen\b\s*)?(.*)$/iu.exec(s)
  if (!m) return {}
  const [, num, , dozen, rest] = m
  let n = /^\d/.test(num) ? parseFloat(num.replace(',', '.')) : num.toLowerCase() === 'a' ? 1 : NUMBER_WORDS[num.toLowerCase()]
  if (!n || !Number.isFinite(n) || n <= 0) return {}
  if (dozen) n *= 12
  const out: { servings?: number; label?: string } = { servings: n }
  const word = /^\(?([\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*)?)/u.exec(rest.replace(/^[\s(]*(?:x\s+)?/, ''))
  if (word) {
    const first = word[1].split(/\s+/)[0]
    if (!GENERIC_SERVING_WORDS.test(first) && !/^(?:of|per|and|or|to|with|as|in|depending|each)$/i.test(first)) {
      out.label = first.toLowerCase()
    }
  }
  return out
}

const COURSES: [RegExp, Course][] = [
  [/breakfast|brunch/i, 'breakfast'],
  [/dessert|sweet|cake|cookie|baking|pie|pudding|treat/i, 'dessert'],
  [/drink|beverage|cocktail|smoothie|mocktail|juice/i, 'drink'],
  [/side|salad|vegetable side/i, 'side'],
  [/snack|appetizer|appetiser|starter|finger food|dip|hors d/i, 'snack'],
  [/lunch|sandwich/i, 'lunch'],
  [/dinner|main|entree|entrée|supper|course/i, 'dinner'],
]

/** Map recipeCategory / "Course:" values to the app's Course. */
export function courseFrom(values: string[]): Course | undefined {
  for (const v of values) {
    for (const [re, course] of COURSES) if (re.test(v)) return course
  }
  return undefined
}

/** Split keywords / categories into clean lowercase tags. */
export function toTags(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;|#\n]/) : []
  const out: string[] = []
  for (const v of list) {
    if (typeof v !== 'string') continue
    const t = collapseSpaces(v).toLowerCase().replace(/^#/, '')
    if (t && t.length <= 40 && !out.includes(t)) out.push(t)
  }
  return out
}

const NUTRIENTS: [RegExp, keyof Nutrition][] = [
  [/^(?:calories|energy|kcal|cal)/i, 'calories'],
  [/^protein/i, 'protein'],
  [/^(?:total\s+)?carb(?:ohydrate)?s?/i, 'carbs'],
  [/^(?:dietary\s+)?fib(?:er|re)/i, 'fiber'],
  [/^(?:total\s+)?sugars?/i, 'sugar'],
  [/^sodium/i, 'sodium'],
  [/^(?:total\s+)?fat/i, 'fat'],
]

/** Map a nutrient label ("proteinContent", "Total Fat", "Carbohydrates") to a Nutrition key. */
export function nutrientKey(label: string): keyof Nutrition | null {
  const l = label.replace(/Content$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  if (/saturated|trans|unsaturated|cholesterol|potassium|calcium|iron|vitamin|serving/i.test(l)) return null
  for (const [re, key] of NUTRIENTS) if (re.test(l)) return key
  return null
}

/**
 * Read a nutrient amount: "250 kcal" -> 250, "12.5 g" -> 12.5. Sodium is returned
 * in milligrams ("0.3 g" -> 300) and energy in kcal ("1046 kJ" -> 250).
 */
export function nutrientValue(key: keyof Nutrition, value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  if (typeof value !== 'string') return null
  const m = /(\d+(?:[.,]\d+)?)\s*(mg|g|kcal|kj|cal|calories)?/i.exec(value.replace(/,(?=\d{3}\b)/g, ''))
  if (!m) return null
  let n = parseFloat(m[1].replace(',', '.'))
  const unit = (m[2] ?? '').toLowerCase()
  if (key === 'sodium' && unit === 'g') n *= 1000
  if (key !== 'sodium' && key !== 'calories' && unit === 'mg') n /= 1000
  if (key === 'calories' && unit === 'kj') n /= 4.184
  return Math.round(n * 10) / 10
}

/** Title-case an ALL CAPS title: "CREAMY GARLIC PASTA" -> "Creamy Garlic Pasta". */
export function fixShouting(s: string): string {
  const letters = s.replace(/[^\p{L}]/gu, '')
  if (letters.length < 4 || letters !== letters.toUpperCase() || letters === letters.toLowerCase()) return s
  const small = new Set(['a', 'an', 'and', 'or', 'the', 'of', 'in', 'on', 'with', 'for', 'to', 'at', 'by'])
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && small.has(w) ? w : w.replace(/^(\P{L}*)(\p{L})/u, (_, pre: string, c: string) => pre + c.toUpperCase())))
    .join(' ')
}
