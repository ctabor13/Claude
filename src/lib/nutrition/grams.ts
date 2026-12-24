// How many grams an ingredient line is: weights directly, cups and spoons through the food's density, counts and
// cans through its portion weights ("3 large eggs", "2 cloves", "1 (14.5 oz) can"), and the sizes recipes write in
// the note ("4 (6 oz) salmon fillets", "about 1 1/2 lb", "(280 g)").
import type { Ingredient } from '../../types'
import { getUnit, parseQuantity, splitAltMeasures } from '../parse'
import type { Food } from './foods'

export interface Grams {
  /** grams counted */
  g: number
  /** grams as bought, before bones come off (for the price) */
  bought: number
  /** read from an exact weight or measure, or a typical size the table had to assume */
  sure: boolean
}

/** Units that are a container: their size comes from the note, the food, or a typical package. */
const CONTAINERS = new Set(['can', 'jar', 'bottle', 'package', 'packet', 'bag', 'box', 'carton', 'container', 'bar', 'block'])

/** A typical size when neither the note nor the food says: grams, or ml for drinks. */
const TYPICAL: Record<string, { g?: number; ml?: number }> = {
  can: { g: 400 }, jar: { g: 454 }, bottle: { ml: 355 }, package: { g: 454 }, packet: { g: 10 }, bag: { g: 340 },
  box: { g: 454 }, carton: { ml: 946 }, container: { g: 227 }, bar: { g: 45 }, block: { g: 227 },
  clove: { g: 3 }, slice: { g: 25 }, stick: { g: 113 }, head: { g: 500 }, bunch: { g: 100 }, sprig: { g: 1 },
  leaf: { g: 0.5 }, stalk: { g: 40 }, rib: { g: 40 }, ear: { g: 90 }, fillet: { g: 170 }, cube: { g: 15 },
  sheet: { g: 20 }, strip: { g: 28 }, rasher: { g: 28 }, square: { g: 28 }, wedge: { g: 7 }, loaf: { g: 454 },
  bulb: { g: 45 }, handful: { g: 30 }, piece: { g: 30 }, scoop: { ml: 60 }, knob: { ml: 15 },
  // spoon-sized amounts
  pinch: { ml: 0.31 }, dash: { ml: 0.62 }, smidgen: { ml: 0.16 }, drop: { ml: 0.05 }, splash: { ml: 7.5 },
  drizzle: { ml: 15 }, dollop: { ml: 30 }, shot: { ml: 44 },
}

/** Units that are a set measure, not a typical size. */
const MEASURES = new Set(['pinch', 'dash', 'smidgen', 'drop', 'shot'])

/** The food's own weight for a unit, trying the names recipes use for the same thing. */
function unitWeight(food: Food, unit: string): number | undefined {
  const u = food.u
  switch (unit) {
    case 'rib': return u.rib ?? u.stalk
    case 'strip': case 'rasher': return u[unit] ?? u.slice
    case 'piece': case 'fillet': case 'link': case 'patty': case 'cutlet': return u[unit] ?? u.each
    case 'spear': return u.spear ?? u.each
    case 'bulb': return u.bulb ?? u.head
    case 'stalk': return u.stalk ?? u.each
    case 'envelope': return u.envelope ?? u.packet
    case 'tin': return u.can
    default: return u[unit]
  }
}

const SIZE_RE = /(?:^|[\s(,/])((?:about|approx\.?|approximately|roughly|around|~)\s*)?(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)\s*-?\s*(ounces?|oz|pounds?|lbs?|grams?|g|kg|kilos?|kilograms?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|fl\.?\s*oz)\b\.?(\s+(?:each|apiece))?/i

/** A size written in the note: per item ("6 oz", "1 lb each", "28 oz" for a can) or a total ("about 1 1/2 lb"). */
export function noteSize(note: string | null | undefined): { grams?: number; ml?: number; each: boolean; about: boolean } | null {
  if (!note) return null
  const m = SIZE_RE.exec(note)
  if (!m) return null
  const q = parseQuantity(m[2].replace(',', '.'))
  if (!q || q.value <= 0) return null
  const v = q.value
  const unit = m[3].toLowerCase().replace(/\s+/g, ' ')
  const out = { each: !!m[4], about: !!m[1] }
  if (/^(ounces?|oz)$/.test(unit)) return { ...out, grams: v * 28.3495 }
  if (/^(pounds?|lbs?)$/.test(unit)) return { ...out, grams: v * 453.592 }
  if (/^(grams?|g)$/.test(unit)) return { ...out, grams: v }
  if (/^(kg|kilos?|kilograms?)$/.test(unit)) return { ...out, grams: v * 1000 }
  if (/^(ml|millilit)/.test(unit)) return { ...out, ml: v }
  if (/^(l|lit)/.test(unit)) return { ...out, ml: v * 1000 }
  if (/^fl/.test(unit)) return { ...out, ml: v * 30 }
  return null
}

/** Grams per ml: the food's own, else water's (marked unsure by the caller). */
function density(food: Food): number {
  return food.d ?? 1
}

/** The amount: a range counts as its middle ("2-3 cloves" is 2.5). */
export function amountOf(ing: Pick<Ingredient, 'quantity' | 'quantityMax'>): number | null {
  if (ing.quantity == null || !Number.isFinite(ing.quantity) || ing.quantity <= 0) return null
  return ing.quantityMax && ing.quantityMax > ing.quantity ? (ing.quantity + ing.quantityMax) / 2 : ing.quantity
}

/**
 * Grams for an ingredient line of this food, or null when the line has no amount. `size` is a size word from the
 * name ("large"), `unitNoun` a counting word that ended it ("garlic cloves" -> clove).
 */
export function gramsFor(ing: Ingredient, food: Food, opts: { size?: string; unitNoun?: string } = {}): Grams | null {
  const q = amountOf(ing)
  if (q == null) return null
  const note = ing.note ?? ''
  const unit = ing.unit
  const def = getUnit(unit)
  const done = (g: number, sure: boolean, bone = false): Grams => {
    const bought = g
    return { g: bone && food.r ? g * (1 - food.r) : g, bought, sure }
  }

  // A weight: as written. Bones come off a bone-in weight.
  if (def?.kind === 'mass' && def.base) return done(q * def.base, true, true)

  const alt = splitAltMeasures(note).measures
  const altMass = alt.find((m) => getUnit(m.unit)?.kind === 'mass')
  const mid = (m: { quantity: number; max?: number }) => (m.max && m.max > m.quantity ? (m.quantity + m.max) / 2 : m.quantity)

  // Cups and spoons: the author's own weight when there is one ("1 cup (125 g) flour"), else the food's density.
  if (def?.kind === 'volume' && def.base) {
    if (altMass) return done(mid(altMass) * getUnit(altMass.unit)!.base!, true, true)
    return done(q * def.base * density(food), food.d != null)
  }

  const size = noteSize(note)
  const sizeGrams = size ? (size.grams ?? (size.ml ?? 0) * density(food)) : 0

  // Cans, jars, packages: the size on the label, the food's usual one, or a typical package.
  if (unit && CONTAINERS.has(unit)) {
    if (sizeGrams) {
      const drained = food.dr && /drain/i.test(note) ? food.dr : 1
      return done(q * sizeGrams * drained, true)
    }
    if (altMass && q === 1) return done(mid(altMass) * getUnit(altMass.unit)!.base!, true)
    const own = unitWeight(food, unit)
    if (own) return done(q * own, true)
    const t = TYPICAL[unit]
    return done(q * (t.g ?? (t.ml ?? 0) * density(food)), false)
  }

  // Inches of ginger or cinnamon.
  if (def?.kind === 'length') {
    const perInch = food.u.inch ?? (food.u.cm ? food.u.cm * 2.54 : 5)
    const inches = unit === 'cm' ? q / 2.54 : unit === 'mm' ? q / 25.4 : q
    return done(inches * perInch, !!food.u.inch)
  }

  // Counting units: cloves, slices, sprigs, pinches...
  if (unit) {
    const own = unitWeight(food, unit)
    if (own) return done(q * own, true)
    if (unit === 'handful' && food.u.each) return done(q * 30, false)
    const t = TYPICAL[unit]
    // a pinch is a measure (1/16 tsp); a bunch or a head is a typical size
    if (t) return done(q * (t.g ?? (t.ml ?? 0) * density(food)), !!t.ml && MEASURES.has(unit) && food.d != null)
    const each = food.u.each ?? food.u.medium
    return each ? done(q * each, false) : null
  }

  // No unit: "3 large eggs", "4 (6 oz) salmon fillets", "4 chicken breasts (about 1 1/2 lb)".
  if (sizeGrams) {
    // "about 1 1/2 lb" after several things is their total; "6 oz", "1 lb each" is one of them
    const total = size!.about && !size!.each && q > 1
    return done(total ? sizeGrams : q * sizeGrams, true, true)
  }
  if (altMass) return done(mid(altMass) * getUnit(altMass.unit)!.base!, true, true)
  const altVol = alt.find((m) => getUnit(m.unit)?.kind === 'volume')
  if (altVol) return done(mid(altVol) * getUnit(altVol.unit)!.base! * density(food), food.d != null)
  if (opts.unitNoun) {
    const own = unitWeight(food, opts.unitNoun)
    if (own) return done(q * own, true)
  }
  if (opts.size && food.u[opts.size]) return done(q * food.u[opts.size], true)
  const each = food.u.each ?? food.u.medium
  if (each) return done(q * each, true)
  return null
}
