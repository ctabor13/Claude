import { describe, expect, it } from 'vitest'
import type { Ingredient } from '../../types'
import { aggregateGroceries, cleanGroceryName, groceryKey } from './grocery'
import { parseIngredient } from './ingredient'

const ing = (line: string): Ingredient => ({ id: line, ...parseIngredient(line) })
const from = (recipeId: string, lines: string[], factor = 1) =>
  lines.map((l) => ({ ingredient: ing(l), factor, recipeId, title: `Recipe ${recipeId}` }))

describe('groceryKey', () => {
  it('normalises names', () => {
    expect(groceryKey('Large Eggs')).toBe('egg')
    expect(groceryKey('eggs, beaten')).toBe('egg')
    expect(groceryKey('finely chopped fresh parsley')).toBe('parsley')
    expect(groceryKey('yellow onions (about 2)')).toBe('yellow onion')
    expect(groceryKey('tomatoes')).toBe('tomato')
    expect(groceryKey('freshly ground black pepper')).toBe('black pepper')
    expect(groceryKey('pepper')).toBe('black pepper')
    expect(groceryKey('Scallions')).toBe('green onion')
    expect(groceryKey('spring onions')).toBe('green onion')
    expect(groceryKey('all-purpose flour')).toBe('flour')
    expect(groceryKey('extra-virgin olive oil')).toBe('olive oil')
    expect(groceryKey('extra virgin olive oil')).toBe('olive oil')
    expect(groceryKey('unsalted butter, softened')).toBe('butter')
    expect(groceryKey('boneless, skinless chicken breasts')).toBe('chicken breast')
    expect(groceryKey('boneless skinless chicken breasts')).toBe('chicken breast')
    expect(groceryKey('kosher salt')).toBe('salt')
    expect(groceryKey('jalapeños')).toBe('jalapeno')
    expect(groceryKey('chicken stock')).toBe('chicken broth')
  })

  it('keeps words that change the product', () => {
    expect(groceryKey('whole milk')).toBe('whole milk')
    expect(groceryKey('hot sauce')).toBe('hot sauce')
    expect(groceryKey('frozen peas')).toBe('frozen pea')
    expect(groceryKey('dried oregano')).toBe('dried oregano')
    expect(groceryKey('crushed tomatoes')).toBe('crushed tomato')
    expect(groceryKey('ground beef')).toBe('ground beef')
  })
})

describe('cleanGroceryName', () => {
  it('drops prep and size words, keeps the useful ones', () => {
    expect(cleanGroceryName('large eggs, beaten')).toBe('eggs')
    expect(cleanGroceryName('Yellow onion, finely chopped')).toBe('yellow onion')
    expect(cleanGroceryName('freshly grated Parmesan')).toBe('Parmesan')
    expect(cleanGroceryName('fresh thyme leaves')).toBe('fresh thyme leaves')
    expect(cleanGroceryName('freshly ground black pepper')).toBe('black pepper')
    expect(cleanGroceryName('unsalted butter (cold)')).toBe('unsalted butter')
    expect(cleanGroceryName('Salt and pepper')).toBe('salt and pepper')
    expect(cleanGroceryName('boneless, skinless chicken thighs')).toBe('boneless skinless chicken thighs')
    expect(cleanGroceryName('diced tomatoes', 'can')).toBe('diced tomatoes')
    expect(cleanGroceryName('diced tomatoes')).toBe('tomatoes')
  })
})

describe('aggregateGroceries', () => {
  it('merges the same ingredient across recipes', () => {
    const items = aggregateGroceries([...from('a', ['2 large eggs', '1 cup milk']), ...from('b', ['3 eggs, beaten', '1/2 cup milk'])])
    expect(items).toHaveLength(2)
    expect(items[0]).toEqual({
      name: 'eggs',
      quantity: 5,
      unit: null,
      aisle: 'dairy',
      sources: [{ recipeId: 'a', title: 'Recipe a' }, { recipeId: 'b', title: 'Recipe b' }],
    })
    expect(items[1]).toMatchObject({ name: 'milk', quantity: 1.5, unit: 'cup', aisle: 'dairy' })
  })

  it('applies the scale factor', () => {
    const items = aggregateGroceries([...from('a', ['2 cups flour'], 2), ...from('b', ['1 cup flour'], 0.5)])
    expect(items).toEqual([expect.objectContaining({ name: 'flour', quantity: 4.5, unit: 'cup', aisle: 'pantry' })])
  })

  it('sums compatible units', () => {
    const vol = aggregateGroceries([...from('a', ['1 cup sugar']), ...from('b', ['4 tbsp sugar'])])
    expect(vol).toEqual([expect.objectContaining({ quantity: 1.25, unit: 'cup' })])
    const tsp = aggregateGroceries([...from('a', ['1 tbsp cumin']), ...from('b', ['1 tsp cumin'])])
    expect(tsp[0]).toMatchObject({ unit: 'tbsp' })
    expect(tsp[0].quantity).toBeCloseTo(4 / 3, 3)
    const metric = aggregateGroceries([...from('a', ['500 g flour']), ...from('b', ['1 kg flour'])])
    expect(metric).toEqual([expect.objectContaining({ quantity: 1.5, unit: 'kg' })])
    const lb = aggregateGroceries([...from('a', ['8 oz ground beef']), ...from('b', ['1 lb ground beef'])])
    expect(lb).toEqual([expect.objectContaining({ quantity: 1.5, unit: 'lb', aisle: 'meat' })])
    const same = aggregateGroceries([...from('a', ['2 cloves garlic']), ...from('b', ['3 cloves garlic, minced'])])
    expect(same).toEqual([expect.objectContaining({ name: 'garlic', quantity: 5, unit: 'clove', aisle: 'produce' })])
  })

  it('shows mixed systems in the dominant one', () => {
    const items = aggregateGroceries([...from('a', ['200 g butter']), ...from('b', ['2 oz butter'])])
    expect(items[0].unit).toBe('g')
    expect(items[0].quantity).toBeCloseTo(256.7, 1)
  })

  it('keeps incompatible units apart', () => {
    const items = aggregateGroceries([...from('a', ['2 cloves garlic']), ...from('b', ['1 tsp garlic'])])
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.unit)).toEqual(['clove', 'tsp'])
  })

  it('uses the upper bound of ranges', () => {
    const items = aggregateGroceries(from('a', ['2-3 cloves garlic']))
    expect(items[0]).toMatchObject({ quantity: 3, unit: 'clove' })
  })

  it('merges amount-less lines into an amount line', () => {
    const items = aggregateGroceries([...from('a', ['Olive oil, for drizzling']), ...from('b', ['2 tbsp olive oil'])])
    expect(items).toEqual([
      expect.objectContaining({ name: 'olive oil', quantity: 2, unit: 'tbsp', sources: [{ recipeId: 'a', title: 'Recipe a' }, { recipeId: 'b', title: 'Recipe b' }] }),
    ])
    const none = aggregateGroceries([...from('a', ['Salt, to taste']), ...from('b', ['1 tsp kosher salt'])])
    expect(none).toEqual([expect.objectContaining({ name: 'salt', quantity: 1, unit: 'tsp' })])
  })

  it('skips water but keeps salt and pepper, split in two', () => {
    const items = aggregateGroceries(from('a', ['1 cup warm water', 'Water', '2 cups ice water', 'Salt and pepper to taste']))
    expect(items.map((i) => [i.name, i.quantity, i.aisle])).toEqual([
      ['salt', null, 'spices'],
      ['pepper', null, 'spices'],
    ])
  })

  it('pluralises unitless totals', () => {
    const items = aggregateGroceries([...from('a', ['1 onion, diced']), ...from('b', ['1 yellow onion'])])
    expect(items.map((i) => [i.name, i.quantity])).toEqual([
      ['onion', 1],
      ['yellow onion', 1],
    ])
    const two = aggregateGroceries([...from('a', ['1 lemon']), ...from('b', ['Juice of 1 lemon'])])
    expect(two).toEqual([expect.objectContaining({ name: 'lemons', quantity: 2 })])
  })

  it('merges synonyms', () => {
    const items = aggregateGroceries([...from('a', ['3 scallions, sliced']), ...from('b', ['2 green onions'])])
    expect(items).toEqual([expect.objectContaining({ name: 'scallions', quantity: 5, aisle: 'produce' })])
  })

  it('lists one source per recipe', () => {
    const items = aggregateGroceries(from('a', ['1 tbsp butter', '2 tbsp butter']))
    expect(items[0].sources).toEqual([{ recipeId: 'a', title: 'Recipe a' }])
    expect(items[0].quantity).toBe(3)
  })

  it('classifies with the unit and fresh herbs', () => {
    const items = aggregateGroceries(from('a', ['1 (14 oz) can diced tomatoes', '4 sprigs thyme', '1 tsp dried thyme']))
    expect(items.map((i) => [i.name, i.aisle])).toEqual([
      ['diced tomatoes', 'canned'],
      ['thyme', 'produce'],
      ['dried thyme', 'spices'],
    ])
  })

  it('ignores empty names', () => {
    expect(aggregateGroceries(from('a', ['2 cups']))).toEqual([])
  })
})
