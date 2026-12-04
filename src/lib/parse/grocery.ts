// Turn recipe ingredients into a merged shopping list.

import type { GroceryItem, Ingredient } from '../../types'
import { aisleFor } from './aisle'
import { CONTAINER_UNITS, getUnit } from './units'
import { collapseSpaces, setPhrasePlural, singularize, splitAtNote, stripAccents } from './util'

/** Words that describe preparation or size, not what you buy. */
const PREP_WORDS = new Set([
  'chopped', 'finely', 'roughly', 'coarsely', 'thinly', 'thickly', 'minced', 'diced', 'sliced', 'grated', 'shredded',
  'julienned', 'cubed', 'halved', 'quartered', 'peeled', 'deveined', 'seeded', 'deseeded', 'cored', 'trimmed',
  'rinsed', 'drained', 'softened', 'melted', 'chilled', 'cold', 'warm', 'warmed', 'beaten', 'lightly', 'whisked',
  'packed', 'firmly', 'loosely', 'sifted', 'divided', 'fresh', 'freshly', 'large', 'small', 'medium', 'big',
  'extra-large', 'jumbo', 'ripe', 'organic', 'good-quality', 'quality', 'good', 'about', 'approximately',
  'optional', 'cooked', 'uncooked', 'leftover', 'raw', 'mashed', 'pitted', 'toasted', 'boneless', 'skinless',
  'bone-in', 'skin-on', 'room', 'temperature', 'room-temperature', 'plus', 'more', 'extra', 'virgin',
  'extra-virgin', 'all-purpose', 'unsalted', 'salted', 'kosher', 'cut', 'into', 'pieces', 'piece', 'bite-sized',
  'bite-size', 'crumbled', 'zested', 'juiced', 'squeezed', 'freshly-ground', 'heaping', 'level', 'scant',
  'generous', 'thick-cut', 'thin', 'thick', 'hot', 'boiling', 'lukewarm', 'tepid', 'filtered', 'ice-cold',
  'store-bought', 'homemade', 'prepared', 'and', 'of', 'the', 'a', 'an', 'for', 'to', 'taste', 'serving',
  'garnish', 'needed', 'if', 'desired', 'or', 'more', 'whole', 'very',
])

/** Words kept in the display name even though they are prep-ish (they change what you buy). */
const KEEP_IN_NAME = new Set(['fresh', 'whole', 'hot', 'thick-cut', 'thin', 'extra-virgin', 'unsalted', 'salted', 'kosher', 'boneless', 'skinless', 'bone-in', 'skin-on', 'all-purpose', 'cooked', 'toasted', 'virgin', 'extra', 'and', 'or', 'of', 'a', 'an', 'the', 'thick'])

/** Canonical names so synonyms merge ("scallions" + "green onions"). Keys and values are normalised keys. */
const SYNONYMS: Record<string, string> = {
  scallion: 'green onion',
  'spring onion': 'green onion',
  'garlic clove': 'garlic',
  'clove garlic': 'garlic',
  'clove of garlic': 'garlic',
  pepper: 'black pepper',
  'ground black pepper': 'black pepper',
  'ground pepper': 'black pepper',
  'black peppercorn': 'black peppercorn',
  'confectioner sugar': 'powdered sugar',
  "confectioner' sugar": 'powdered sugar',
  'icing sugar': 'powdered sugar',
  'white sugar': 'sugar',
  'granulated sugar': 'sugar',
  'caster sugar': 'superfine sugar',
  'heavy whipping cream': 'heavy cream',
  'whipping cream': 'heavy cream',
  'double cream': 'heavy cream',
  'corn starch': 'cornstarch',
  cornflour: 'cornstarch',
  'bicarbonate of soda': 'baking soda',
  bicarb: 'baking soda',
  'garbanzo bean': 'chickpea',
  aubergine: 'eggplant',
  courgette: 'zucchini',
  capsicum: 'bell pepper',
  rocket: 'arugula',
  'plain flour': 'flour',
  'chicken stock': 'chicken broth',
  'beef stock': 'beef broth',
  'vegetable stock': 'vegetable broth',
  'veggie broth': 'vegetable broth',
  evoo: 'olive oil',
  chilli: 'chili',
  yoghurt: 'yogurt',
  'greek yoghurt': 'greek yogurt',
  'parmigiano reggiano': 'parmesan',
  'parmigiano-reggiano': 'parmesan',
  'parmesan cheese': 'parmesan',
  'cilantro leaf': 'cilantro',
  'coriander leaf': 'cilantro',
  'fresh coriander': 'cilantro',
  'egg yolk': 'egg',
  'egg white': 'egg',
  'lemon juice': 'lemon',
  'lime juice': 'lime',
  'lemon zest': 'lemon',
  'lime zest': 'lime',
  'orange zest': 'orange',
}

/** Words that are kept in the merge key (they change the product) even though they look like prep. */
const KEY_KEEPS = new Set(['whole', 'hot', 'cooked'])

function normalizeName(name: string): string {
  let s = stripAccents(name.toLowerCase())
  s = s.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ')
  s = splitAtNote(s)[0].replace(/,/g, ' ')
  s = s.replace(/[’`]/g, "'").replace(/[^a-z0-9'&%\s-]+/g, ' ')
  return collapseSpaces(s)
}

/**
 * The merge key for a grocery name: lowercase, singular, without prep and size
 * words, with common synonyms folded together.
 * "2 Large Eggs, beaten" -> "egg", "Scallions, sliced" -> "green onion",
 * "freshly ground black pepper" -> "black pepper".
 */
export function groceryKey(name: string): string {
  const words = normalizeName(name)
    .split(' ')
    .filter(Boolean)
    .filter((w) => !PREP_WORDS.has(w) || KEY_KEEPS.has(w))
    .map((w) => singularize(w.replace(/^'+|'+$/g, '')))
  // "freshly ground black pepper": "ground" only matters for meat and spices that come whole.
  let key = words.join(' ').replace(/\bground (black|white) pepper\b/, '$1 pepper')
  key = key.replace(/^whole (?!milk|wheat|grain|bean|clove|chicken|fish|nutmeg|spice|peppercorn)/, '')
  return SYNONYMS[key] ?? key
}

/** Prep words that are part of a packaged product's name ("1 can diced tomatoes", "1 bag shredded mozzarella"). */
const PRODUCT_PREP = new Set(['diced', 'chopped', 'sliced', 'shredded', 'grated', 'minced', 'cubed', 'mashed', 'pitted', 'halved', 'quartered', 'cooked', 'peeled', 'whole'])

/**
 * A tidy display name for the shopping list: no amounts, notes, brackets, prep
 * or size words. "large eggs, beaten" -> "eggs", "yellow onion, finely chopped"
 * -> "yellow onion", "freshly grated Parmesan" -> "Parmesan". With a container
 * unit the product's own prep words stay: ("diced tomatoes", "can") -> "diced tomatoes".
 */
export function cleanGroceryName(name: string, unit?: string | null): string {
  let s = name.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ')
  s = splitAtNote(s)[0].replace(/,/g, ' ')
  const packaged = CONTAINER_UNITS.has(unit ?? null)
  const words = collapseSpaces(s).split(' ').filter(Boolean)
  const kept: string[] = []
  for (const w of words) {
    const lw = stripAccents(w.toLowerCase())
    if (PREP_WORDS.has(lw) && !KEEP_IN_NAME.has(lw) && !(packaged && PRODUCT_PREP.has(lw))) continue
    kept.push(w)
  }
  // Trim dangling connectors: "salt and" -> "salt"
  while (kept.length && /^(and|or|of|a|an|the|&)$/i.test(kept[kept.length - 1])) kept.pop()
  while (kept.length && /^(and|or|of|a|an|the|&)$/i.test(kept[0])) kept.shift()
  let out = kept.join(' ').replace(/\bground (black|white) pepper\b/i, '$1 pepper')
  if (!out) out = collapseSpaces(s)
  // Lowercase a capitalised first word ("Yellow onion" -> "yellow onion") unless it looks like a proper noun or acronym.
  if (/^[A-Z][a-z]/.test(out) && !/^(Parmesan|Parmigiano|Dijon|Greek|Italian|French|Thai|Mexican|Chinese|Japanese|Korean|Indian|Swiss|Cajun|Worcestershire|Tabasco|Sriracha|Kalamata|Gruyere|Gruyère|Roma|Yukon|Granny|Honeycrisp|Medjool|San|Old|Brussels)\b/.test(out)) {
    out = out[0].toLowerCase() + out.slice(1)
  }
  return out
}

export interface GroceryInput {
  ingredient: Ingredient
  /** Scale factor for this recipe (planned servings / recipe servings). */
  factor: number
  recipeId: string
  title: string
}

export type AggregatedGrocery = Omit<GroceryItem, 'id' | 'order' | 'createdAt' | 'checked' | 'manual'>

/** Items people never shop for. */
const SKIP_KEYS = new Set(['water', 'ice water', 'tap water', 'cold water', 'warm water', 'hot water', 'boiling water'])

type Bucket = 'volume' | 'mass' | 'none' | `count:${string}`

interface Acc {
  key: string
  name: string
  /** First name as written, for aisle classification ("fresh thyme" vs "thyme"). */
  rawName: string
  bucket: Bucket
  /** Sum in base units (ml / g) for volume and mass, else in the unit itself. */
  total: number
  hasQuantity: boolean
  /** Base-unit amounts per system, to choose the display system. */
  usBase: number
  metricBase: number
  units: Set<string>
  unit: string | null
  sources: { recipeId: string; title: string }[]
}

function bucketOf(unit: string | null): Bucket {
  if (!unit) return 'none'
  const def = getUnit(unit)
  if (def?.base && (def.kind === 'volume' || def.kind === 'mass')) return def.kind
  return `count:${unit}`
}

function pickVolume(ml: number, us: boolean): { quantity: number; unit: string } {
  if (!us) return ml >= 1000 ? { quantity: ml / 1000, unit: 'l' } : { quantity: ml, unit: 'ml' }
  if (ml >= 240 - 1e-9) return { quantity: ml / 240, unit: 'cup' }
  if (ml >= 15 - 1e-9) return { quantity: ml / 15, unit: 'tbsp' }
  return { quantity: ml / 5, unit: 'tsp' }
}

function pickMass(g: number, us: boolean): { quantity: number; unit: string } {
  if (!us) return g >= 1000 ? { quantity: g / 1000, unit: 'kg' } : { quantity: g, unit: 'g' }
  return g >= 453.592 - 1e-6 ? { quantity: g / 453.592, unit: 'lb' } : { quantity: g / 28.3495, unit: 'oz' }
}

const round = (n: number) => Math.round(n * 1000) / 1000

/** "Salt and pepper" / "kosher salt & freshly ground black pepper" -> two items. */
function splitSaltAndPepper(name: string): string[] | null {
  const m = /^(.*\bsalt)\s*(?:and|&|\+)\s*(.*\bpepper)$/i.exec(cleanGroceryName(name))
  return m ? [m[1].trim(), m[2].trim()] : null
}

/**
 * Merge ingredients from several recipes into shopping-list lines.
 *
 * - Lines merge when their `groceryKey` matches and the units are compatible:
 *   any two volumes (tbsp + cup -> cups), any two masses (g + kg, oz + lb), the
 *   same count unit (2 cloves + 3 cloves), or both unitless (2 eggs + 1 egg).
 *   Incompatible units stay as separate lines ("2 cloves garlic" and
 *   "1 tsp garlic").
 * - Ranges count their upper bound (buy enough).
 * - Mixed US and metric amounts are shown in the system that contributed most.
 * - A line without an amount ("salt to taste") merges into a line with one.
 * - Water (any temperature) is skipped; salt and pepper are kept and "salt and
 *   pepper" splits into two lines.
 * - Output keeps first-appearance order; `aisle` comes from `aisleFor`.
 */
export function aggregateGroceries(inputs: GroceryInput[]): AggregatedGrocery[] {
  const accs: Acc[] = []
  const byKey = new Map<string, Acc[]>()

  const add = (ing: Ingredient, displayName: string, factor: number, recipeId: string, title: string) => {
    const key = groceryKey(displayName)
    if (!key || SKIP_KEYS.has(key)) return
    const f = Number.isFinite(factor) && factor > 0 ? factor : 1
    const amount = ing.quantity != null ? (ing.quantityMax ?? ing.quantity) * f : null
    const unit = amount != null ? ing.unit : null
    const bucket = bucketOf(unit)
    const list = byKey.get(key) ?? []

    let acc: Acc | undefined
    if (amount == null) {
      // No amount: attach to any existing line for this item.
      acc = list[0]
    } else {
      acc = list.find((a) => a.bucket === bucket) ?? list.find((a) => !a.hasQuantity)
    }

    if (!acc) {
      acc = {
        key,
        name: cleanGroceryName(displayName, unit),
        rawName: displayName,
        bucket,
        total: 0,
        hasQuantity: false,
        usBase: 0,
        metricBase: 0,
        units: new Set(),
        unit,
        sources: [],
      }
      accs.push(acc)
      list.push(acc)
      byKey.set(key, list)
    }

    if (amount != null) {
      if (!acc.hasQuantity) {
        acc.bucket = bucket
        acc.unit = unit
      }
      acc.hasQuantity = true
      const def = getUnit(unit)
      if (def?.base && (bucket === 'volume' || bucket === 'mass')) {
        const base = amount * def.base
        acc.total += base
        if (def.system === 'us') acc.usBase += base
        else acc.metricBase += base
      } else {
        acc.total += amount
      }
      if (unit) acc.units.add(unit)
    }
    if (!acc.sources.some((s) => s.recipeId === recipeId)) acc.sources.push({ recipeId, title })
  }

  for (const { ingredient, factor, recipeId, title } of inputs) {
    if (!ingredient?.name?.trim()) continue
    const parts = ingredient.quantity == null ? splitSaltAndPepper(ingredient.name) : null
    if (parts) for (const part of parts) add(ingredient, part, factor, recipeId, title)
    else add(ingredient, ingredient.name, factor, recipeId, title)
  }

  return accs.map((acc) => {
    let quantity: number | null = null
    let unit: string | null = null
    if (acc.hasQuantity) {
      if (acc.bucket === 'volume' || acc.bucket === 'mass') {
        if (acc.units.size === 1) {
          unit = [...acc.units][0]
          quantity = acc.total / getUnit(unit)!.base!
        } else {
          const us = acc.usBase >= acc.metricBase
          const picked = acc.bucket === 'volume' ? pickVolume(acc.total, us) : pickMass(acc.total, us)
          quantity = picked.quantity
          unit = picked.unit
        }
      } else {
        quantity = acc.total
        unit = acc.unit
      }
      quantity = round(quantity)
    }
    let name = acc.name
    if (unit == null && quantity != null) name = setPhrasePlural(name, quantity > 1)
    return {
      name,
      quantity,
      unit,
      aisle: aisleFor(acc.rawName, unit),
      sources: acc.sources,
    }
  })
}
