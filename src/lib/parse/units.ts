// Units: canonical keys, aliases, display labels, conversion, scaling and the
// one-stop `formatIngredient` the UI calls for each ingredient row.

import type { Ingredient, UnitSystem } from '../../types'
import { formatDecimal, formatMetric, formatQuantity, parseQuantity } from './quantity'
import { escapeRegExp, setPhrasePlural } from './util'

export type UnitKind = 'volume' | 'mass' | 'count' | 'length'

export interface UnitDef {
  /** Canonical key stored in `Ingredient.unit`. */
  key: string
  kind: UnitKind
  /** Measurement system for volume/mass units. */
  system?: 'us' | 'metric'
  /** Size in base units: millilitres for volume, grams for mass. */
  base?: number
  singular: string
  plural: string
  /** Case-insensitive spellings (plurals, abbreviations). Dots are optional when matching. */
  aliases: string[]
  /** Case-sensitive spellings: "t" is a teaspoon, "T" a tablespoon. */
  exact?: string[]
}

/*
 * Volumes use the kitchen conventions printed on US recipes and nutrition labels
 * (1 tsp = 5 ml, 1 tbsp = 15 ml, 1 cup = 240 ml) instead of the exact 236.59 ml
 * cup, so "1 cup" converts to "240 ml" and "60 ml" back to "¼ cup".
 * Masses are exact (1 oz = 28.35 g, 1 lb = 453.59 g).
 */
const U = (
  key: string,
  kind: UnitKind,
  singular: string,
  plural: string,
  aliases: string[],
  extra: Partial<Pick<UnitDef, 'system' | 'base' | 'exact'>> = {},
): UnitDef => ({ key, kind, singular, plural, aliases, ...extra })

export const UNITS: UnitDef[] = [
  // US volume
  U('tsp', 'volume', 'tsp', 'tsp', ['tsp', 'tsps', 'teaspoon', 'teaspoons', 'tea spoon', 'tea spoons', 'tspn', 'tspns', 'ts'], { system: 'us', base: 5, exact: ['t'] }),
  U('tbsp', 'volume', 'tbsp', 'tbsp', ['tbsp', 'tbsps', 'tbs', 'tbl', 'tbls', 'tblsp', 'tblsps', 'tbspn', 'tablespoon', 'tablespoons', 'table spoon', 'table spoons', 'tb'], { system: 'us', base: 15, exact: ['T'] }),
  U('cup', 'volume', 'cup', 'cups', ['cup', 'cups', 'c', 'cp'], { system: 'us', base: 240 }),
  U('fl oz', 'volume', 'fl oz', 'fl oz', ['fl oz', 'fl ozs', 'floz', 'fluid ounce', 'fluid ounces', 'fl ounce', 'fl ounces'], { system: 'us', base: 30 }),
  U('pint', 'volume', 'pint', 'pints', ['pint', 'pints', 'pt', 'pts'], { system: 'us', base: 480 }),
  U('quart', 'volume', 'quart', 'quarts', ['quart', 'quarts', 'qt', 'qts'], { system: 'us', base: 960 }),
  U('gallon', 'volume', 'gallon', 'gallons', ['gallon', 'gallons', 'gal', 'gals'], { system: 'us', base: 3840 }),
  // Metric volume
  U('ml', 'volume', 'ml', 'ml', ['ml', 'mls', 'millilitre', 'millilitres', 'milliliter', 'milliliters', 'cc'], { system: 'metric', base: 1 }),
  U('cl', 'volume', 'cl', 'cl', ['cl', 'centilitre', 'centilitres', 'centiliter', 'centiliters'], { system: 'metric', base: 10 }),
  U('dl', 'volume', 'dl', 'dl', ['dl', 'decilitre', 'decilitres', 'deciliter', 'deciliters'], { system: 'metric', base: 100 }),
  U('l', 'volume', 'L', 'L', ['l', 'litre', 'litres', 'liter', 'liters', 'lt', 'ltr', 'ltrs'], { system: 'metric', base: 1000 }),
  // Mass
  U('mg', 'mass', 'mg', 'mg', ['mg', 'milligram', 'milligrams', 'milligramme', 'milligrammes'], { system: 'metric', base: 0.001 }),
  U('g', 'mass', 'g', 'g', ['g', 'gr', 'grs', 'gm', 'gms', 'grm', 'gram', 'grams', 'gramme', 'grammes'], { system: 'metric', base: 1 }),
  U('kg', 'mass', 'kg', 'kg', ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes'], { system: 'metric', base: 1000 }),
  U('oz', 'mass', 'oz', 'oz', ['oz', 'ozs', 'ounce', 'ounces'], { system: 'us', base: 28.3495 }),
  U('lb', 'mass', 'lb', 'lb', ['lb', 'lbs', 'pound', 'pounds'], { system: 'us', base: 453.592 }),
  // Length
  U('inch', 'length', 'inch', 'inches', ['inch', 'inches', '"', '″']),
  U('cm', 'length', 'cm', 'cm', ['cm', 'cms', 'centimetre', 'centimetres', 'centimeter', 'centimeters']),
  U('mm', 'length', 'mm', 'mm', ['mm', 'millimetre', 'millimetres', 'millimeter', 'millimeters']),
  // Count-ish
  U('pinch', 'count', 'pinch', 'pinches', ['pinch', 'pinches']),
  U('dash', 'count', 'dash', 'dashes', ['dash', 'dashes']),
  U('smidgen', 'count', 'smidgen', 'smidgens', ['smidgen', 'smidgens', 'smidge']),
  U('drop', 'count', 'drop', 'drops', ['drop', 'drops']),
  U('splash', 'count', 'splash', 'splashes', ['splash', 'splashes']),
  U('drizzle', 'count', 'drizzle', 'drizzles', ['drizzle']),
  U('dollop', 'count', 'dollop', 'dollops', ['dollop', 'dollops']),
  U('knob', 'count', 'knob', 'knobs', ['knob', 'knobs']),
  U('handful', 'count', 'handful', 'handfuls', ['handful', 'handfuls', 'handsful']),
  U('scoop', 'count', 'scoop', 'scoops', ['scoop', 'scoops']),
  U('shot', 'count', 'shot', 'shots', ['shot', 'shots']),
  U('clove', 'count', 'clove', 'cloves', ['clove', 'cloves']),
  U('head', 'count', 'head', 'heads', ['head', 'heads']),
  U('bulb', 'count', 'bulb', 'bulbs', ['bulb', 'bulbs']),
  U('bunch', 'count', 'bunch', 'bunches', ['bunch', 'bunches']),
  U('sprig', 'count', 'sprig', 'sprigs', ['sprig', 'sprigs']),
  U('leaf', 'count', 'leaf', 'leaves', ['leaf', 'leaves']),
  U('stalk', 'count', 'stalk', 'stalks', ['stalk', 'stalks', 'stem', 'stems']),
  U('rib', 'count', 'rib', 'ribs', ['rib', 'ribs']),
  U('ear', 'count', 'ear', 'ears', ['ear', 'ears']),
  U('can', 'count', 'can', 'cans', ['can', 'cans', 'tin', 'tins']),
  U('jar', 'count', 'jar', 'jars', ['jar', 'jars']),
  U('bottle', 'count', 'bottle', 'bottles', ['bottle', 'bottles']),
  U('package', 'count', 'package', 'packages', ['package', 'packages', 'pkg', 'pkgs', 'pack', 'packs', 'pk']),
  U('packet', 'count', 'packet', 'packets', ['packet', 'packets', 'sachet', 'sachets', 'envelope', 'envelopes']),
  U('bag', 'count', 'bag', 'bags', ['bag', 'bags']),
  U('box', 'count', 'box', 'boxes', ['box', 'boxes']),
  U('carton', 'count', 'carton', 'cartons', ['carton', 'cartons']),
  U('container', 'count', 'container', 'containers', ['container', 'containers', 'tub', 'tubs', 'punnet', 'punnets']),
  U('stick', 'count', 'stick', 'sticks', ['stick', 'sticks']),
  U('bar', 'count', 'bar', 'bars', ['bar', 'bars']),
  U('block', 'count', 'block', 'blocks', ['block', 'blocks']),
  U('square', 'count', 'square', 'squares', ['square', 'squares']),
  U('slice', 'count', 'slice', 'slices', ['slice', 'slices']),
  U('piece', 'count', 'piece', 'pieces', ['piece', 'pieces', 'pc', 'pcs']),
  U('sheet', 'count', 'sheet', 'sheets', ['sheet', 'sheets']),
  U('strip', 'count', 'strip', 'strips', ['strip', 'strips']),
  U('rasher', 'count', 'rasher', 'rashers', ['rasher', 'rashers']),
  U('fillet', 'count', 'fillet', 'fillets', ['fillet', 'fillets', 'filet', 'filets']),
  U('cube', 'count', 'cube', 'cubes', ['cube', 'cubes']),
  U('wedge', 'count', 'wedge', 'wedges', ['wedge', 'wedges']),
  U('loaf', 'count', 'loaf', 'loaves', ['loaf', 'loaves']),
]

const BY_KEY = new Map(UNITS.map((u) => [u.key, u]))
const BY_ALIAS = new Map<string, UnitDef>()
const BY_EXACT = new Map<string, UnitDef>()
for (const u of UNITS) {
  for (const a of [u.key, ...u.aliases]) BY_ALIAS.set(a.toLowerCase(), u)
  for (const e of u.exact ?? []) BY_EXACT.set(e, u)
}

/** Units that are containers or packs, used for "1 (14 oz) can" style sizes. */
export const CONTAINER_UNITS = new Set<string | null>(['can', 'jar', 'bottle', 'package', 'packet', 'bag', 'box', 'carton', 'container', 'bar', 'block'])

/** Look up a canonical unit key. */
export function getUnit(key: string | null | undefined): UnitDef | undefined {
  return key ? BY_KEY.get(key) : undefined
}

/**
 * Canonical key for a unit spelling, or null when unknown.
 * "Tbsp." -> "tbsp", "T" -> "tbsp", "t" -> "tsp", "lbs" -> "lb", "millilitres" -> "ml", "fl. oz." -> "fl oz".
 */
export function normalizeUnit(s: string): string | null {
  const t = s.trim().replace(/\.+$/, '').replace(/\s+/g, ' ')
  if (!t) return null
  const exact = BY_EXACT.get(t)
  if (exact) return exact.key
  const lower = t.toLowerCase()
  const hit = BY_ALIAS.get(lower) ?? BY_ALIAS.get(lower.replace(/\./g, '').replace(/\s+/g, ' ')) ?? BY_ALIAS.get(lower.replace(/[.\s]/g, ''))
  return hit ? hit.key : null
}

// One regex for every alias: longest first, dots and spaces optional ("fl. oz.", "fl.oz").
const aliasPattern = (a: string) =>
  a
    .split(' ')
    .map((part) => escapeRegExp(part))
    .join(String.raw`\.?\s*`)
const ALL_ALIASES = [...BY_ALIAS.keys()].sort((a, b) => b.length - a.length)
const UNIT_RE = new RegExp(String.raw`(${ALL_ALIASES.map(aliasPattern).join('|')})\.?(?![\p{L}\p{N}])`, 'iuy')
const EXACT_RE = new RegExp(String.raw`(${[...BY_EXACT.keys()].map(escapeRegExp).join('|')})\.?(?![\p{L}\p{N}])`, 'uy')

/**
 * Match a unit at `pos` in `s` (after optional whitespace). Returns the canonical
 * key and the end offset, or null. The unit must end at a word boundary, so
 * "g" matches in "200g butter" but not in "garlic".
 */
export function matchUnit(s: string, pos = 0): { unit: string; end: number } | null {
  let p = pos
  while (p < s.length && /\s/.test(s[p])) p++
  EXACT_RE.lastIndex = p
  const exact = EXACT_RE.exec(s)
  if (exact) return { unit: BY_EXACT.get(exact[1])!.key, end: p + exact[0].length }
  UNIT_RE.lastIndex = p
  const m = UNIT_RE.exec(s)
  if (!m) return null
  const key = normalizeUnit(m[1])
  return key ? { unit: key, end: p + m[0].length } : null
}

/**
 * Display label for a unit: "cup"/"cups", "clove"/"cloves"; abbreviations
 * ("tbsp", "g", "oz") never change. Plural when the quantity is above 1.
 * Unknown units are returned unchanged.
 */
export function unitLabel(unit: string, quantity: number | null): string {
  const def = BY_KEY.get(unit)
  if (!def) return unit
  return quantity != null && quantity > 1 ? def.plural : def.singular
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

export interface Amount {
  quantity: number
  unit: string
}

/** Convert between two units of the same dimension, or null if impossible. */
export function convertUnit(quantity: number, from: string, to: string): number | null {
  if (from === to) return quantity
  const a = BY_KEY.get(from)
  const b = BY_KEY.get(to)
  if (!a?.base || !b?.base || a.kind !== b.kind) return null
  return (quantity * a.base) / b.base
}

/** Nearest multiple of ¼ or ⅓ cup within `relTol` (a measuring-cup amount), or null. */
function measurableCups(cups: number, relTol: number): number | null {
  let best: number | null = null
  for (const step of [1 / 4, 1 / 3]) {
    const n = Math.round(cups / step)
    const v = n * step
    if (n > 0 && Math.abs(cups - v) <= cups * relTol + 1e-9 && (best === null || Math.abs(cups - v) < Math.abs(cups - best))) best = v
  }
  return best
}

/**
 * Pick the most readable US spoon/cup measure for a volume in ml.
 *
 * Exact mode (scaling a US recipe):
 * - 1 cup and up: cups.
 * - ¼ cup and up: cups when it is a measuring-cup amount (¼, ⅓, ½, ⅔, ¾),
 *   otherwise tablespoons ("6 tbsp", not "⅜ cup").
 * - 1 tbsp and up: tablespoons, except 4 or 5 tsp stay teaspoons (no "1⅓ tbsp").
 * - Smaller: teaspoons.
 *
 * `loose` mode (converting from metric, already approximate): amounts from ¼ cup
 * snap to the nearest measuring-cup amount within 8% (150 ml -> ⅔ cup,
 * 500 ml -> 2 cups), anything from ½ cup is shown in cups, and 4 litres and
 * more in quarts.
 */
export function bestUsVolume(ml: number, loose = false): Amount {
  const cups = ml / 240
  const tbsp = ml / 15
  const tsp = ml / 5
  if (loose) {
    if (cups >= 16) return { quantity: ml / 960, unit: 'quart' }
    if (cups >= 0.25 - 1e-9) {
      const snapped = measurableCups(cups, 0.08)
      if (snapped != null) return { quantity: snapped, unit: 'cup' }
      if (cups >= 0.5) return { quantity: cups, unit: 'cup' }
    }
  } else {
    if (cups >= 1 - 1e-9) return { quantity: cups, unit: 'cup' }
    if (cups >= 0.25 - 1e-9 && measurableCups(cups, 0.02) != null) return { quantity: cups, unit: 'cup' }
  }
  if (tbsp >= 1 - 1e-9) {
    const halfTbsp = Math.abs(tbsp * 2 - Math.round(tbsp * 2)) < 0.05
    if (tbsp >= 2 - 1e-9 || halfTbsp) return { quantity: tbsp, unit: 'tbsp' }
  }
  return { quantity: tsp, unit: 'tsp' }
}

/** Metric volume in ml -> ml or L. */
function bestMetricVolume(ml: number): Amount {
  return ml >= 1000 ? { quantity: ml / 1000, unit: 'l' } : { quantity: ml, unit: 'ml' }
}

/** Metric mass in g -> g or kg. */
function bestMetricMass(g: number): Amount {
  return g >= 1000 ? { quantity: g / 1000, unit: 'kg' } : { quantity: g, unit: 'g' }
}

/** US mass in g -> oz below ~1 lb, else lb. */
function bestUsMass(g: number): Amount {
  const lb = g / 453.592
  return lb >= 0.95 ? { quantity: lb, unit: 'lb' } : { quantity: g / 28.3495, unit: 'oz' }
}

const SPOONS = new Set(['tsp', 'tbsp'])

/**
 * Convert an amount to US or metric units. Only volume and mass convert;
 * count, length and unknown units are returned unchanged, as are amounts
 * already in the target system.
 *
 * To metric: volume -> ml (L from 1000 ml), mass -> g (kg from 1000 g).
 * Teaspoons and tablespoons below ¼ cup (60 ml) are kept as they are: measuring
 * spoons are universal and "1 tsp" reads better than "5 ml" for a cook. 4 tbsp
 * and more become ml.
 *
 * To US: ml -> tsp / tbsp / cups (see `bestUsVolume`), g -> oz (lb from ~1 lb).
 * Milligrams are left alone.
 */
export function convertAmount(quantity: number, unit: string, system: 'us' | 'metric'): Amount {
  const def = BY_KEY.get(unit)
  if (!def?.base || (def.kind !== 'volume' && def.kind !== 'mass') || def.system === system) return { quantity, unit }
  const base = quantity * def.base
  if (system === 'metric') {
    if (def.kind === 'volume') {
      if (SPOONS.has(unit) && base < 60 - 1e-9) return { quantity, unit }
      return bestMetricVolume(base)
    }
    return bestMetricMass(base)
  }
  if (unit === 'mg') return { quantity, unit }
  return def.kind === 'volume' ? bestUsVolume(base, true) : bestUsMass(base)
}

// ---------------------------------------------------------------------------
// Scaling
// ---------------------------------------------------------------------------

const US_SPOON_CUP = new Set(['tsp', 'tbsp', 'cup'])

/** Re-pick a readable unit after scaling, within the same family. */
function stepUnit(quantity: number, unit: string): string {
  const def = BY_KEY.get(unit)
  if (!def?.base) return unit
  const base = quantity * def.base
  if (US_SPOON_CUP.has(unit)) return bestUsVolume(base).unit
  if (unit === 'ml' || unit === 'l') return bestMetricVolume(base).unit
  if (unit === 'g' || unit === 'kg') return bestMetricMass(base).unit
  if (unit === 'oz' && quantity >= 16 - 1e-9) return 'lb'
  if (unit === 'lb' && quantity < 0.5 - 1e-9) return 'oz'
  return unit
}

function roundQty(n: number): number {
  return Math.round(n * 1e6) / 1e6
}

/**
 * Multiply an ingredient's amount (and range upper bound) by `factor`.
 * When the scaled amount reads badly in its unit it steps to a neighbour:
 * 16 tbsp -> 1 cup, 3 tsp -> 1 tbsp, ⅛ cup -> 2 tbsp, 1500 ml -> 1.5 L, 24 oz -> 1½ lb.
 * Unitless names follow the count: "1 egg" x 3 -> "3 eggs".
 * A factor of 1 returns an unchanged copy.
 */
export function scaleIngredient(ing: Ingredient, factor: number): Ingredient {
  if (factor === 1 || ing.quantity == null || !Number.isFinite(factor) || factor <= 0) return { ...ing }
  let quantity = ing.quantity * factor
  let quantityMax = ing.quantityMax != null ? ing.quantityMax * factor : ing.quantityMax
  let unit = ing.unit
  let name = ing.name
  if (unit) {
    const next = stepUnit(quantity, unit)
    if (next !== unit) {
      quantity = convertUnit(quantity, unit, next) ?? quantity
      if (quantityMax != null) quantityMax = convertUnit(quantityMax, unit, next) ?? quantityMax
      unit = next
    }
  } else if (name) {
    const before = (ing.quantityMax ?? ing.quantity) > 1
    const after = (quantityMax ?? quantity) > 1
    if (before !== after) name = setPhrasePlural(name, after)
  }
  return {
    ...ing,
    quantity: roundQty(quantity),
    quantityMax: quantityMax != null ? roundQty(quantityMax) : quantityMax,
    unit,
    name,
  }
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/** A parenthesised alternative measure inside a note: "(120 ml)", "(4 oz / 113 g)". */
const PAREN_RE = /\s*\(([^()]*)\)/g

interface Measure {
  quantity: number
  max?: number
  unit: string
}

/** Parse "120 ml", "about 4 oz", "1 stick" -> measure, or null if the text is anything else. */
export function parseMeasure(text: string): Measure | null {
  const t = text.trim().replace(/^(?:about|approx\.?|approximately|around|roughly|~|≈)\s*/i, '')
  const q = parseQuantity(t)
  if (!q || q.value <= 0) return null
  let pos = q.length
  if (t[pos] === '-') pos++
  const u = matchUnit(t, pos)
  if (!u) return null
  if (t.slice(u.end).trim()) return null
  return { quantity: q.value, max: q.max, unit: u.unit }
}

function measuresIn(group: string): Measure[] | null {
  const parts = group.split(/\s*(?:\/|\bor\b|,|;|=)\s*/i).filter(Boolean)
  const out: Measure[] = []
  for (const p of parts) {
    const m = parseMeasure(p)
    if (!m) return null
    out.push(m)
  }
  return out.length ? out : null
}

/** Pull alternative measures out of a note. Returns them and the note without them. */
export function splitAltMeasures(note: string | null | undefined): { measures: Measure[]; note: string | null } {
  if (!note) return { measures: [], note: note ?? null }
  const measures: Measure[] = []
  const rest = note.replace(PAREN_RE, (whole, inner: string) => {
    const ms = measuresIn(inner)
    if (!ms) return whole
    measures.push(...ms)
    return ''
  })
  const cleaned = rest.replace(/\s{2,}/g, ' ').replace(/^[\s,;]+|[\s,;]+$/g, '').trim()
  return { measures, note: cleaned || null }
}

const BUTTER_STICK_G = 113.4

/**
 * Grams per US cup (240 ml) for solids that metric recipes weigh rather than measure. First match wins;
 * a 0 marks a lookalike that must stay a volume ("peanut butter", "rice vinegar", "sugar snap peas").
 */
const GRAMS_PER_CUP: [RegExp, number][] = [
  [/\b(peanut|almond|cashew|nut|seed|sunflower|apple|cocoa|shea)\s+butter\b|\bbutter\s+(beans?|lettuce)\b/i, 0],
  [/\bsugar\s+snap\b|\brice\s+(vinegar|wine|milk|noodles?|paper)\b|\bcocoa\s+butter\b/i, 0],
  [/\b(butter|margarine)\b/i, 227],
  [/\balmond\s+(flour|meal)\b/i, 96],
  [/\b(whole[- ]?wheat|wholemeal|rye|spelt)\s+flour\b/i, 120],
  [/\b(cake|pastry)\s+flour\b/i, 115],
  [/\b(corn\s*starch|cornflour)\b/i, 120],
  [/\bflour\b/i, 125],
  [/\b(brown|muscovado|demerara)\s+sugar\b/i, 220],
  [/\b(powdered|icing|confectioners'?)\s+sugar\b/i, 120],
  [/\bsugar\b/i, 200],
  [/\bcocoa\b/i, 85],
  [/\boats\b/i, 90],
  [/\bchocolate\s+chips?\b/i, 170],
  [/\bpanko\b/i, 50],
  [/\b(bread\s*crumbs|breadcrumbs)\b/i, 110],
  [/\b(parmesan|parmigiano|pecorino)\b/i, 100],
  [/\b(cheddar|mozzarella|gruy[eè]re)\b/i, 113],
  [/\bcream\s+cheese\b/i, 230],
  [/\b(rice|quinoa|couscous|lentils)\b/i, 190],
]

/** Grams per ml for an ingredient that is weighed in metric kitchens, or null. */
function gramsPerMl(name: string): number | null {
  for (const [re, perCup] of GRAMS_PER_CUP) {
    if (re.test(name)) return perCup ? perCup / 240 : null
  }
  return null
}

export interface FormattedIngredient {
  /** "2½", "2–3", "455", or '' when the line has no amount. */
  amount: string
  /** Display unit label ("cups", "tbsp", "g"), or ''. */
  unit: string
  name: string
  note: string | null
}

export interface FormatOptions {
  /** Scale factor (target servings / recipe servings). Default 1. */
  factor?: number
  /** Unit system. "original" (default) shows units as written. */
  system?: UnitSystem
}

function formatAmountFor(quantity: number, max: number | null | undefined, unit: string | null, approximate: boolean): string {
  if (unit === 'g' || unit === 'ml' || unit === 'mg') {
    const a = formatMetric(quantity, approximate)
    const b = max != null && max > quantity ? formatMetric(max, approximate) : null
    return b && b !== a ? `${a}–${b}` : a
  }
  if (unit === 'kg' || unit === 'l' || unit === 'dl' || unit === 'cl') {
    const a = formatDecimal(quantity, 2)
    const b = max != null && max > quantity ? formatDecimal(max, 2) : null
    return b && b !== a ? `${a}–${b}` : a
  }
  return formatQuantity(quantity, max)
}

/**
 * Everything the UI needs to render one ingredient row, scaled and converted.
 *
 * - `factor` scales the amount (with unit stepping, see `scaleIngredient`).
 * - `system` "us" / "metric" converts volume and mass (see `convertAmount`); when
 *   the line carried the other system in brackets ("½ cup (120 ml) milk") that
 *   author-given measure is used instead of a computed one. Sticks of butter, and
 *   cups of solids metric cooks weigh (flour, sugar, butter, oats...), become grams in metric.
 * - Bracketed alternative measures are dropped from the note whenever the amount
 *   was scaled or converted, since they would no longer match.
 */
export function formatIngredient(ing: Ingredient, opts: FormatOptions = {}): FormattedIngredient {
  const factor = opts.factor ?? 1
  const system = opts.system ?? 'original'
  const scaled = scaleIngredient(ing, factor)
  let quantity = scaled.quantity
  let max = scaled.quantityMax ?? null
  let unit = scaled.unit
  let note = scaled.note ?? null
  let approximate = false

  const changed = factor !== 1 || system !== 'original'
  const alt = changed ? splitAltMeasures(note) : { measures: [], note }
  if (changed) note = alt.note

  if (system !== 'original' && quantity != null && unit) {
    const def = BY_KEY.get(unit)
    const isButterStick = unit === 'stick' && /\b(butter|margarine)\b/i.test(ing.name)
    if (isButterStick && system === 'metric') {
      unit = 'g'
      quantity *= BUTTER_STICK_G
      if (max != null) max *= BUTTER_STICK_G
      approximate = true
    } else if (def?.base && def.system && def.system !== system && (def.kind === 'volume' || def.kind === 'mass')) {
      const converted = convertAmount(quantity, unit, system)
      const keptSpoon = converted.unit === unit
      const given = keptSpoon ? undefined : alt.measures.find((m) => BY_KEY.get(m.unit)?.system === system)
      if (given) {
        // The author's own measure, scaled; re-step in case scaling pushed it past a boundary.
        const q = given.quantity * factor
        const stepped = stepUnit(q, given.unit)
        quantity = convertUnit(q, given.unit, stepped) ?? q
        max = given.max != null ? convertUnit(given.max * factor, given.unit, stepped) : null
        unit = stepped
      } else if (!keptSpoon) {
        const density = system === 'metric' && def.kind === 'volume' ? gramsPerMl(ing.name) : null
        if (density) {
          // Cups of butter, flour, sugar...: metric cooks weigh these.
          const grams = quantity * def.base * density
          const stepped = stepUnit(grams, 'g')
          quantity = convertUnit(grams, 'g', stepped) ?? grams
          max = max != null ? (convertUnit(max * def.base * density, 'g', stepped) ?? null) : null
          unit = stepped
        } else {
          if (max != null) max = convertUnit(max, unit, converted.unit)
          quantity = converted.quantity
          unit = converted.unit
        }
        approximate = true
      }
    }
  }

  const amount = quantity == null ? '' : formatAmountFor(quantity, max, unit, approximate)
  const label = unit ? unitLabel(unit, max ?? quantity) : ''
  return { amount, unit: label, name: scaled.name, note }
}
