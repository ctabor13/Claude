import { describe, expect, it } from 'vitest'
import type { Ingredient } from '../../types'
import {
  bestUsVolume,
  convertAmount,
  convertUnit,
  formatIngredient,
  matchUnit,
  normalizeUnit,
  scaleIngredient,
  splitAltMeasures,
  unitLabel,
} from './units'

const ing = (p: Partial<Ingredient>): Ingredient => ({
  id: 'x',
  raw: '',
  quantity: null,
  unit: null,
  name: '',
  ...p,
})

describe('normalizeUnit', () => {
  it('maps spellings, plurals and abbreviations', () => {
    const cases: [string, string][] = [
      ['tsp', 'tsp'], ['teaspoons', 'tsp'], ['Tsp.', 'tsp'], ['t', 'tsp'],
      ['tbsp', 'tbsp'], ['Tbsp.', 'tbsp'], ['T', 'tbsp'], ['tablespoons', 'tbsp'], ['TBS', 'tbsp'], ['tbl', 'tbsp'],
      ['cup', 'cup'], ['Cups', 'cup'], ['c.', 'cup'], ['C', 'cup'],
      ['fl oz', 'fl oz'], ['fl. oz.', 'fl oz'], ['fluid ounces', 'fl oz'], ['fl.oz', 'fl oz'],
      ['pint', 'pint'], ['qt', 'quart'], ['gallons', 'gallon'],
      ['ml', 'ml'], ['mL', 'ml'], ['millilitres', 'ml'], ['milliliters', 'ml'],
      ['l', 'l'], ['L', 'l'], ['litre', 'l'], ['liters', 'l'], ['dl', 'dl'], ['cl', 'cl'],
      ['g', 'g'], ['grams', 'g'], ['gr', 'g'], ['kg', 'kg'], ['kilos', 'kg'], ['mg', 'mg'],
      ['oz', 'oz'], ['ozs', 'oz'], ['ounces', 'oz'], ['lb', 'lb'], ['lbs', 'lb'], ['lb.', 'lb'], ['pounds', 'lb'],
      ['pinch', 'pinch'], ['pinches', 'pinch'], ['dash', 'dash'], ['cloves', 'clove'],
      ['can', 'can'], ['tins', 'can'], ['jar', 'jar'], ['packages', 'package'], ['pkg', 'package'], ['packet', 'packet'],
      ['sticks', 'stick'], ['slices', 'slice'], ['pieces', 'piece'], ['bunches', 'bunch'], ['sprigs', 'sprig'],
      ['heads', 'head'], ['handfuls', 'handful'], ['sheets', 'sheet'], ['bag', 'bag'], ['bottles', 'bottle'],
      ['boxes', 'box'], ['inches', 'inch'], ['cm', 'cm'], ['drops', 'drop'], ['leaves', 'leaf'], ['stalks', 'stalk'],
    ]
    for (const [input, key] of cases) expect([input, normalizeUnit(input)]).toEqual([input, key])
  })

  it('returns null for unknown words', () => {
    expect(normalizeUnit('large')).toBeNull()
    expect(normalizeUnit('eggs')).toBeNull()
    expect(normalizeUnit('')).toBeNull()
  })
})

describe('matchUnit', () => {
  it('needs a word boundary after the unit', () => {
    expect(matchUnit('g butter')).toEqual({ unit: 'g', end: 1 })
    expect(matchUnit('garlic')).toBeNull()
    expect(matchUnit('tomato')).toBeNull()
    expect(matchUnit('lemon')).toBeNull()
    expect(matchUnit('carrots')).toBeNull()
  })

  it('consumes a trailing dot and leading space', () => {
    expect(matchUnit(' lb. chicken')).toEqual({ unit: 'lb', end: 4 })
    expect(matchUnit('Tbsp. oil')).toEqual({ unit: 'tbsp', end: 5 })
    expect(matchUnit('fl. oz. cream')).toEqual({ unit: 'fl oz', end: 7 })
  })

  it('tells T from t', () => {
    expect(matchUnit('T butter')?.unit).toBe('tbsp')
    expect(matchUnit('t salt')?.unit).toBe('tsp')
  })
})

describe('unitLabel', () => {
  it('pluralises words but not abbreviations', () => {
    expect(unitLabel('cup', 1)).toBe('cup')
    expect(unitLabel('cup', 0.5)).toBe('cup')
    expect(unitLabel('cup', 2)).toBe('cups')
    expect(unitLabel('cup', 1.5)).toBe('cups')
    expect(unitLabel('tbsp', 3)).toBe('tbsp')
    expect(unitLabel('clove', 1)).toBe('clove')
    expect(unitLabel('clove', 3)).toBe('cloves')
    expect(unitLabel('g', 200)).toBe('g')
    expect(unitLabel('pinch', 2)).toBe('pinches')
    expect(unitLabel('leaf', 2)).toBe('leaves')
    expect(unitLabel('l', 2)).toBe('L')
    expect(unitLabel('cup', null)).toBe('cup')
    expect(unitLabel('mystery', 2)).toBe('mystery')
  })
})

describe('convertUnit', () => {
  it('converts within a dimension', () => {
    expect(convertUnit(16, 'tbsp', 'cup')).toBe(1)
    expect(convertUnit(3, 'tsp', 'tbsp')).toBe(1)
    expect(convertUnit(1, 'kg', 'g')).toBe(1000)
    expect(convertUnit(16, 'oz', 'lb')).toBeCloseTo(1, 3)
  })

  it('refuses across dimensions or for count units', () => {
    expect(convertUnit(1, 'cup', 'g')).toBeNull()
    expect(convertUnit(1, 'clove', 'g')).toBeNull()
  })
})

describe('convertAmount', () => {
  it('converts US volume to metric', () => {
    expect(convertAmount(1, 'cup', 'metric')).toEqual({ quantity: 240, unit: 'ml' })
    expect(convertAmount(0.5, 'cup', 'metric')).toEqual({ quantity: 120, unit: 'ml' })
    expect(convertAmount(5, 'cup', 'metric')).toEqual({ quantity: 1.2, unit: 'l' })
    expect(convertAmount(8, 'fl oz', 'metric')).toEqual({ quantity: 240, unit: 'ml' })
    expect(convertAmount(1, 'quart', 'metric')).toEqual({ quantity: 960, unit: 'ml' })
  })

  it('keeps small spoon measures in metric', () => {
    expect(convertAmount(1, 'tsp', 'metric')).toEqual({ quantity: 1, unit: 'tsp' })
    expect(convertAmount(3, 'tbsp', 'metric')).toEqual({ quantity: 3, unit: 'tbsp' })
    expect(convertAmount(4, 'tbsp', 'metric')).toEqual({ quantity: 60, unit: 'ml' })
    expect(convertAmount(15, 'tsp', 'metric')).toEqual({ quantity: 75, unit: 'ml' })
  })

  it('converts US mass to metric', () => {
    const lb = convertAmount(1, 'lb', 'metric')
    expect(lb.unit).toBe('g')
    expect(lb.quantity).toBeCloseTo(453.6, 1)
    expect(convertAmount(3, 'lb', 'metric').unit).toBe('kg')
    expect(convertAmount(8, 'oz', 'metric').quantity).toBeCloseTo(226.8, 1)
  })

  it('converts metric volume to the most readable US measure', () => {
    expect(convertAmount(15, 'ml', 'us')).toEqual({ quantity: 1, unit: 'tbsp' })
    expect(convertAmount(5, 'ml', 'us')).toEqual({ quantity: 1, unit: 'tsp' })
    expect(convertAmount(2.5, 'ml', 'us')).toEqual({ quantity: 0.5, unit: 'tsp' })
    expect(convertAmount(30, 'ml', 'us')).toEqual({ quantity: 2, unit: 'tbsp' })
    expect(convertAmount(60, 'ml', 'us')).toEqual({ quantity: 0.25, unit: 'cup' })
    expect(convertAmount(240, 'ml', 'us')).toEqual({ quantity: 1, unit: 'cup' })
    expect(convertAmount(250, 'ml', 'us')).toEqual({ quantity: 1, unit: 'cup' })
    expect(convertAmount(500, 'ml', 'us')).toEqual({ quantity: 2, unit: 'cup' })
    expect(convertAmount(150, 'ml', 'us').quantity).toBeCloseTo(2 / 3)
    expect(convertAmount(1, 'l', 'us')).toEqual({ quantity: 4.25, unit: 'cup' })
    expect(convertAmount(4, 'l', 'us').unit).toBe('quart')
  })

  it('converts metric mass to oz or lb', () => {
    const g200 = convertAmount(200, 'g', 'us')
    expect(g200.unit).toBe('oz')
    expect(g200.quantity).toBeCloseTo(7.05, 2)
    expect(convertAmount(450, 'g', 'us').unit).toBe('lb')
    expect(convertAmount(1, 'kg', 'us').quantity).toBeCloseTo(2.2, 2)
  })

  it('leaves count units, same-system amounts and milligrams alone', () => {
    expect(convertAmount(2, 'clove', 'metric')).toEqual({ quantity: 2, unit: 'clove' })
    expect(convertAmount(1, 'cup', 'us')).toEqual({ quantity: 1, unit: 'cup' })
    expect(convertAmount(200, 'g', 'metric')).toEqual({ quantity: 200, unit: 'g' })
    expect(convertAmount(500, 'mg', 'us')).toEqual({ quantity: 500, unit: 'mg' })
    expect(convertAmount(1, 'inch', 'metric')).toEqual({ quantity: 1, unit: 'inch' })
  })
})

describe('bestUsVolume', () => {
  it('prefers tablespoons for amounts that are not measuring-cup sizes', () => {
    expect(bestUsVolume(90)).toEqual({ quantity: 6, unit: 'tbsp' })
    expect(bestUsVolume(75)).toEqual({ quantity: 5, unit: 'tbsp' })
    expect(bestUsVolume(120)).toEqual({ quantity: 0.5, unit: 'cup' })
  })

  it('keeps 4 or 5 tsp in teaspoons', () => {
    expect(bestUsVolume(20)).toEqual({ quantity: 4, unit: 'tsp' })
    expect(bestUsVolume(22.5)).toEqual({ quantity: 1.5, unit: 'tbsp' })
  })
})

describe('scaleIngredient', () => {
  it('scales quantity and range', () => {
    const s = scaleIngredient(ing({ quantity: 2, quantityMax: 3, unit: 'clove', name: 'garlic' }), 2)
    expect(s.quantity).toBe(4)
    expect(s.quantityMax).toBe(6)
    expect(s.unit).toBe('clove')
  })

  it('returns an unchanged copy for factor 1', () => {
    const orig = ing({ quantity: 8, unit: 'tbsp', name: 'butter' })
    const s = scaleIngredient(orig, 1)
    expect(s).toEqual(orig)
    expect(s).not.toBe(orig)
  })

  it('steps spoon measures up', () => {
    expect(scaleIngredient(ing({ quantity: 8, unit: 'tbsp', name: 'butter' }), 2)).toMatchObject({ quantity: 1, unit: 'cup' })
    expect(scaleIngredient(ing({ quantity: 1, unit: 'tsp', name: 'salt' }), 3)).toMatchObject({ quantity: 1, unit: 'tbsp' })
    expect(scaleIngredient(ing({ quantity: 2, unit: 'tbsp', name: 'oil' }), 2)).toMatchObject({ quantity: 0.25, unit: 'cup' })
    expect(scaleIngredient(ing({ quantity: 3, unit: 'tbsp', name: 'oil' }), 2)).toMatchObject({ quantity: 6, unit: 'tbsp' })
    expect(scaleIngredient(ing({ quantity: 1, unit: 'tsp', name: 'salt' }), 4)).toMatchObject({ quantity: 4, unit: 'tsp' })
    expect(scaleIngredient(ing({ quantity: 0.75, unit: 'cup', name: 'milk' }), 1.5)).toMatchObject({ quantity: 1.125, unit: 'cup' })
  })

  it('steps cups down', () => {
    expect(scaleIngredient(ing({ quantity: 0.25, unit: 'cup', name: 'oil' }), 0.5)).toMatchObject({ quantity: 2, unit: 'tbsp' })
    const third = scaleIngredient(ing({ quantity: 1 / 3, unit: 'cup', name: 'sugar' }), 0.5)
    expect(third.unit).toBe('tbsp')
    expect(third.quantity).toBeCloseTo(8 / 3, 4)
    expect(scaleIngredient(ing({ quantity: 1, unit: 'tbsp', name: 'oil' }), 0.5)).toMatchObject({ quantity: 1.5, unit: 'tsp' })
  })

  it('steps metric and pounds', () => {
    expect(scaleIngredient(ing({ quantity: 750, unit: 'ml', name: 'stock' }), 2)).toMatchObject({ quantity: 1.5, unit: 'l' })
    expect(scaleIngredient(ing({ quantity: 1, unit: 'kg', name: 'flour' }), 0.5)).toMatchObject({ quantity: 500, unit: 'g' })
    expect(scaleIngredient(ing({ quantity: 12, unit: 'oz', name: 'pasta' }), 2)).toMatchObject({ quantity: 1.5, unit: 'lb' })
    expect(scaleIngredient(ing({ quantity: 0.5, unit: 'lb', name: 'beef' }), 0.5)).toMatchObject({ unit: 'oz' })
  })

  it('pluralises unitless names when crossing one', () => {
    expect(scaleIngredient(ing({ quantity: 1, name: 'large egg' }), 3).name).toBe('large eggs')
    expect(scaleIngredient(ing({ quantity: 2, name: 'lemons' }), 0.5).name).toBe('lemon')
    expect(scaleIngredient(ing({ quantity: 1, name: 'tomato' }), 2).name).toBe('tomatoes')
    expect(scaleIngredient(ing({ quantity: 1, name: 'bay leaf' }), 2).name).toBe('bay leaves')
    expect(scaleIngredient(ing({ quantity: 3, name: 'eggs' }), 2).name).toBe('eggs')
  })

  it('leaves null quantities alone', () => {
    expect(scaleIngredient(ing({ name: 'salt' }), 2).quantity).toBeNull()
  })
})

describe('splitAltMeasures', () => {
  it('pulls bracketed measures out of a note', () => {
    expect(splitAltMeasures('(120 ml)')).toEqual({ measures: [{ quantity: 120, max: undefined, unit: 'ml' }], note: null })
    const r = splitAltMeasures('sifted (4 oz / 113 g)')
    expect(r.note).toBe('sifted')
    expect(r.measures.map((m) => m.unit)).toEqual(['oz', 'g'])
    expect(splitAltMeasures('(about 2 lb whole)')).toEqual({ measures: [], note: '(about 2 lb whole)' })
  })
})

describe('formatIngredient', () => {
  it('formats the original amount', () => {
    expect(formatIngredient(ing({ quantity: 2.5, unit: 'cup', name: 'flour', note: 'sifted' }))).toEqual({
      amount: '2½',
      unit: 'cups',
      name: 'flour',
      note: 'sifted',
    })
    expect(formatIngredient(ing({ quantity: null, unit: null, name: 'salt', note: 'to taste' }))).toEqual({
      amount: '',
      unit: '',
      name: 'salt',
      note: 'to taste',
    })
    expect(formatIngredient(ing({ quantity: 2, quantityMax: 3, unit: 'clove', name: 'garlic' }))).toMatchObject({ amount: '2–3', unit: 'cloves' })
  })

  it('keeps alternative measures in the note when nothing changes', () => {
    const milk = ing({ quantity: 0.5, unit: 'cup', name: 'milk', note: '(120 ml)' })
    expect(formatIngredient(milk)).toMatchObject({ amount: '½', unit: 'cup', note: '(120 ml)' })
  })

  it('scales and drops stale alternative measures', () => {
    const milk = ing({ quantity: 0.5, unit: 'cup', name: 'milk', note: '(120 ml)' })
    expect(formatIngredient(milk, { factor: 2 })).toEqual({ amount: '1', unit: 'cup', name: 'milk', note: null })
  })

  it('uses the author-given metric measure when converting', () => {
    const flour = ing({ quantity: 1, unit: 'cup', name: 'flour', note: 'sifted (125 g)' })
    expect(formatIngredient(flour, { system: 'metric' })).toEqual({ amount: '125', unit: 'g', name: 'flour', note: 'sifted' })
    expect(formatIngredient(flour, { system: 'metric', factor: 2 })).toMatchObject({ amount: '250', unit: 'g' })
    const butter = ing({ quantity: 200, unit: 'g', name: 'butter', note: '(7 oz)' })
    expect(formatIngredient(butter, { system: 'us' })).toMatchObject({ amount: '7', unit: 'oz', note: null })
  })

  it('converts to metric', () => {
    expect(formatIngredient(ing({ quantity: 1, unit: 'cup', name: 'milk' }), { system: 'metric' })).toMatchObject({ amount: '240', unit: 'ml' })
    expect(formatIngredient(ing({ quantity: 1, unit: 'lb', name: 'beef' }), { system: 'metric' })).toMatchObject({ amount: '455', unit: 'g' })
    expect(formatIngredient(ing({ quantity: 2, unit: 'tbsp', name: 'oil' }), { system: 'metric' })).toMatchObject({ amount: '2', unit: 'tbsp' })
    expect(formatIngredient(ing({ quantity: 6, unit: 'cup', name: 'stock' }), { system: 'metric' })).toMatchObject({ amount: '1.44', unit: 'L' })
    expect(formatIngredient(ing({ quantity: 1, quantityMax: 2, unit: 'cup', name: 'stock' }), { system: 'metric' })).toMatchObject({ amount: '240–480', unit: 'ml' })
  })

  it('converts sticks of butter to grams in metric only', () => {
    const b = ing({ quantity: 1, unit: 'stick', name: 'unsalted butter' })
    expect(formatIngredient(b, { system: 'metric' })).toMatchObject({ amount: '115', unit: 'g' })
    expect(formatIngredient(b, { system: 'us' })).toMatchObject({ amount: '1', unit: 'stick' })
    expect(formatIngredient(ing({ quantity: 1, unit: 'stick', name: 'cinnamon' }), { system: 'metric' })).toMatchObject({ unit: 'stick' })
  })

  it('converts to US', () => {
    expect(formatIngredient(ing({ quantity: 200, unit: 'g', name: 'sugar' }), { system: 'us' })).toMatchObject({ amount: '7', unit: 'oz' })
    expect(formatIngredient(ing({ quantity: 250, unit: 'ml', name: 'milk' }), { system: 'us' })).toMatchObject({ amount: '1', unit: 'cup' })
    expect(formatIngredient(ing({ quantity: 15, unit: 'ml', name: 'oil' }), { system: 'us' })).toMatchObject({ amount: '1', unit: 'tbsp' })
    expect(formatIngredient(ing({ quantity: 500, unit: 'g', name: 'beef' }), { system: 'us' })).toMatchObject({ amount: '1.1', unit: 'lb' })
  })

  it('formats metric amounts without fractions', () => {
    expect(formatIngredient(ing({ quantity: 1.5, unit: 'kg', name: 'potatoes' }))).toMatchObject({ amount: '1.5', unit: 'kg' })
    expect(formatIngredient(ing({ quantity: 2.5, unit: 'g', name: 'yeast' }))).toMatchObject({ amount: '2.5', unit: 'g' })
    expect(formatIngredient(ing({ quantity: 454, unit: 'g', name: 'butter' }))).toMatchObject({ amount: '454', unit: 'g' })
  })

  it('scales unitless counts and fixes the plural', () => {
    expect(formatIngredient(ing({ quantity: 1, name: 'onion', note: 'diced' }), { factor: 2 })).toEqual({
      amount: '2',
      unit: '',
      name: 'onions',
      note: 'diced',
    })
    expect(formatIngredient(ing({ quantity: 3, name: 'eggs' }), { factor: 0.5 })).toMatchObject({ amount: '1½', name: 'eggs' })
  })

  it('leaves size notes like "14 oz" alone', () => {
    const can = ing({ quantity: 1, unit: 'can', name: 'diced tomatoes', note: '14 oz' })
    expect(formatIngredient(can, { factor: 2, system: 'metric' })).toEqual({ amount: '2', unit: 'cans', name: 'diced tomatoes', note: '14 oz' })
  })
})

describe('metric conversion weighs solids', () => {
  const ingOf = (quantity: number, unit: string, name: string): Ingredient => ({ id: 'x', raw: '', quantity, unit, name })

  it('turns cups of butter, flour and sugar into grams', () => {
    expect(formatIngredient(ingOf(1, 'cup', 'butter, softened'), { system: 'metric' })).toMatchObject({ amount: '225', unit: 'g' })
    expect(formatIngredient(ingOf(2, 'cup', 'all-purpose flour'), { system: 'metric' })).toMatchObject({ amount: '250', unit: 'g' })
    expect(formatIngredient(ingOf(0.75, 'cup', 'packed brown sugar'), { system: 'metric' })).toMatchObject({ amount: '165', unit: 'g' })
    expect(formatIngredient(ingOf(1, 'cup', 'granulated sugar'), { system: 'metric' })).toMatchObject({ amount: '200', unit: 'g' })
  })

  it('scales before weighing', () => {
    expect(formatIngredient(ingOf(1, 'cup', 'rolled oats'), { system: 'metric', factor: 2 })).toMatchObject({ amount: '180', unit: 'g' })
  })

  it('keeps small spoon amounts as spoons', () => {
    expect(formatIngredient(ingOf(2, 'tbsp', 'butter'), { system: 'metric' })).toMatchObject({ amount: '2', unit: 'tbsp' })
  })

  it('leaves liquids and lookalikes as volumes', () => {
    expect(formatIngredient(ingOf(1, 'cup', 'milk'), { system: 'metric' })).toMatchObject({ unit: 'ml' })
    expect(formatIngredient(ingOf(0.5, 'cup', 'peanut butter'), { system: 'metric' })).toMatchObject({ unit: 'ml' })
    expect(formatIngredient(ingOf(0.5, 'cup', 'rice vinegar'), { system: 'metric' })).toMatchObject({ unit: 'ml' })
    expect(formatIngredient(ingOf(1, 'cup', 'sugar snap peas'), { system: 'metric' })).toMatchObject({ unit: 'ml' })
    expect(formatIngredient(ingOf(1, 'cup', 'buttermilk'), { system: 'metric' })).toMatchObject({ unit: 'ml' })
  })

  it('does not change US or original display', () => {
    expect(formatIngredient(ingOf(1, 'cup', 'flour'), { system: 'us' })).toMatchObject({ amount: '1', unit: 'cup' })
    expect(formatIngredient(ingOf(1, 'cup', 'flour'))).toMatchObject({ amount: '1', unit: 'cup' })
  })
})
