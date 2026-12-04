import { describe, expect, it } from 'vitest'
import { isSectionHeader, parseIngredient } from './ingredient'

const p = (line: string) => {
  const r = parseIngredient(line)
  return { q: r.quantity, max: r.quantityMax, unit: r.unit, name: r.name, note: r.note, optional: r.optional }
}

describe('parseIngredient', () => {
  it('parses the classic "amount unit name, note"', () => {
    expect(parseIngredient('2 1/2 cups all-purpose flour, sifted')).toEqual({
      raw: '2 1/2 cups all-purpose flour, sifted',
      quantity: 2.5,
      quantityMax: null,
      unit: 'cup',
      name: 'all-purpose flour',
      note: 'sifted',
      group: null,
      optional: false,
    })
  })

  it('keeps raw trimmed and sets the group', () => {
    const r = parseIngredient('  1 cup sugar  ', 'For the cake')
    expect(r.raw).toBe('1 cup sugar')
    expect(r.group).toBe('For the cake')
  })

  it('handles can sizes', () => {
    expect(p('1 (14 oz) can diced tomatoes')).toMatchObject({ q: 1, unit: 'can', name: 'diced tomatoes', note: '14 oz' })
    expect(p('1 (15-ounce) can black beans, drained and rinsed')).toMatchObject({
      q: 1,
      unit: 'can',
      name: 'black beans',
      note: '15-ounce, drained and rinsed',
    })
    expect(p('2 14.5-oz cans fire-roasted tomatoes')).toMatchObject({ q: 2, unit: 'can', name: 'fire-roasted tomatoes', note: '14.5-oz' })
    expect(p('2 x 400g tins chopped tomatoes')).toMatchObject({ q: 2, unit: 'can', name: 'chopped tomatoes', note: '400g' })
    expect(p('1 package (8 oz) cream cheese, softened')).toMatchObject({ q: 1, unit: 'package', name: 'cream cheese', note: '8 oz, softened' })
    expect(p('2 (6-ounce) salmon fillets')).toMatchObject({ q: 2, unit: null, name: 'salmon fillets', note: '6-ounce' })
    expect(p('One 2-pound butternut squash')).toMatchObject({ q: 1, unit: null, name: 'butternut squash', note: '2-pound' })
    expect(p('2 6-oz salmon fillets, skin on')).toMatchObject({ q: 2, unit: null, name: 'salmon fillets' })
  })

  it('keeps size words with unitless items', () => {
    expect(p('3 large eggs')).toMatchObject({ q: 3, unit: null, name: 'large eggs', note: null })
    expect(p('1 medium yellow onion, diced')).toMatchObject({ q: 1, unit: null, name: 'medium yellow onion', note: 'diced' })
  })

  it('moves unit modifiers to the note', () => {
    expect(p('1 heaping tbsp cocoa powder')).toMatchObject({ q: 1, unit: 'tbsp', name: 'cocoa powder', note: 'heaping' })
    expect(p('2 large cloves garlic')).toMatchObject({ q: 2, unit: 'clove', name: 'garlic', note: 'large' })
    expect(p('1 cup packed brown sugar')).toMatchObject({ q: 1, unit: 'cup', name: 'packed brown sugar' })
  })

  it('handles no-amount lines', () => {
    expect(p('Salt and pepper to taste')).toMatchObject({ q: null, unit: null, name: 'Salt and pepper', note: 'to taste' })
    expect(p('Salt, to taste')).toMatchObject({ q: null, name: 'Salt', note: 'to taste' })
    expect(p('Fresh parsley for garnish')).toMatchObject({ q: null, name: 'Fresh parsley', note: 'for garnish' })
    expect(p('Cooking spray')).toMatchObject({ q: null, unit: null, name: 'Cooking spray', note: null })
  })

  it('handles notes after the name', () => {
    expect(p('1 tbsp. olive oil, plus more for drizzling')).toMatchObject({ q: 1, unit: 'tbsp', name: 'olive oil', note: 'plus more for drizzling' })
    expect(p('2 tbsp olive oil plus extra for frying')).toMatchObject({ name: 'olive oil', note: 'plus extra for frying' })
    expect(p('1 onion, finely chopped')).toMatchObject({ q: 1, unit: null, name: 'onion', note: 'finely chopped' })
    expect(p('1 large onion finely chopped')).toMatchObject({ name: 'large onion', note: 'finely chopped' })
    expect(p('2 carrots - peeled and diced')).toMatchObject({ q: 2, name: 'carrots', note: 'peeled and diced' })
    expect(p('4 tbsp butter (cold, cubed)')).toMatchObject({ unit: 'tbsp', name: 'butter', note: 'cold, cubed' })
    expect(p('1 lb boneless, skinless chicken breasts, cut into strips')).toMatchObject({
      unit: 'lb',
      name: 'boneless, skinless chicken breasts',
      note: 'cut into strips',
    })
    expect(p('1 large, ripe avocado')).toMatchObject({ q: 1, name: 'large, ripe avocado', note: null })
    expect(p('1 lb chicken breast cut into 1-inch pieces')).toMatchObject({ unit: 'lb', name: 'chicken breast', note: 'cut into 1-inch pieces' })
  })

  it('reads ranges', () => {
    expect(p('2-3 cloves garlic, minced')).toMatchObject({ q: 2, max: 3, unit: 'clove', name: 'garlic', note: 'minced' })
    expect(p('1 to 2 tsp chili flakes')).toMatchObject({ q: 1, max: 2, unit: 'tsp', name: 'chili flakes' })
  })

  it('keeps alternative measures as a bracketed note', () => {
    expect(p('½ cup (120 ml) milk')).toMatchObject({ q: 0.5, unit: 'cup', name: 'milk', note: '(120 ml)' })
    expect(p('1 cup (125g) flour, sifted')).toMatchObject({ unit: 'cup', name: 'flour', note: 'sifted (125g)' })
    expect(p('200g / 7oz butter')).toMatchObject({ q: 200, unit: 'g', name: 'butter', note: '(7oz)' })
    expect(p('1 cup butter (2 sticks), softened')).toMatchObject({ unit: 'cup', name: 'butter', note: 'softened (2 sticks)' })
  })

  it('reads units glued to the number', () => {
    expect(p('200g butter')).toMatchObject({ q: 200, unit: 'g', name: 'butter' })
    expect(p('500ml chicken stock')).toMatchObject({ q: 500, unit: 'ml', name: 'chicken stock' })
    expect(p('1.5kg potatoes')).toMatchObject({ q: 1.5, unit: 'kg', name: 'potatoes' })
    expect(p('1,5 l Milch')).toMatchObject({ q: 1.5, unit: 'l', name: 'Milch' })
  })

  it('reads abbreviations with dots', () => {
    expect(p('1 lb. boneless chicken thighs')).toMatchObject({ q: 1, unit: 'lb', name: 'boneless chicken thighs' })
    expect(p('2 Tbsp. soy sauce')).toMatchObject({ unit: 'tbsp', name: 'soy sauce' })
    expect(p('1 T butter')).toMatchObject({ unit: 'tbsp', name: 'butter' })
    expect(p('1 t salt')).toMatchObject({ unit: 'tsp', name: 'salt' })
    expect(p('3 c. flour')).toMatchObject({ unit: 'cup', name: 'flour' })
    expect(p('8 fl. oz. cream')).toMatchObject({ unit: 'fl oz', name: 'cream' })
  })

  it('handles juice and zest of', () => {
    expect(p('Juice of 1 lemon')).toMatchObject({ q: 1, unit: null, name: 'lemon', note: 'juiced' })
    expect(p('Zest and juice of 1 orange')).toMatchObject({ q: 1, name: 'orange', note: 'zested and juiced' })
    expect(p('juice of half a lime')).toMatchObject({ q: 0.5, name: 'lime', note: 'juiced' })
    expect(p('Finely grated zest of 2 lemons')).toMatchObject({ q: 2, name: 'lemons', note: 'zested' })
  })

  it('detects optional ingredients', () => {
    expect(p('optional: 1 tsp chili flakes')).toMatchObject({ q: 1, unit: 'tsp', name: 'chili flakes', optional: true })
    expect(p('1 tsp chili flakes (optional)')).toMatchObject({ name: 'chili flakes', note: null, optional: true })
    expect(p('Fresh cilantro, for garnish (optional)')).toMatchObject({ name: 'Fresh cilantro', note: 'for garnish', optional: true })
    expect(p('1/4 cup walnuts, optional')).toMatchObject({ name: 'walnuts', optional: true })
    expect(p('(Optional) 2 tbsp honey')).toMatchObject({ q: 2, unit: 'tbsp', name: 'honey', optional: true })
    expect(p('2 cups flour').optional).toBe(false)
  })

  it('strips bullets, checkboxes, emoji and list numbers', () => {
    expect(p('- 2 cups flour')).toMatchObject({ q: 2, unit: 'cup', name: 'flour' })
    expect(p('• 1 tsp salt')).toMatchObject({ q: 1, unit: 'tsp', name: 'salt' })
    expect(p('* 3 eggs')).toMatchObject({ q: 3, name: 'eggs' })
    expect(p('▢ 1 cup sugar')).toMatchObject({ q: 1, unit: 'cup', name: 'sugar' })
    expect(p('🧄 4 cloves garlic')).toMatchObject({ q: 4, unit: 'clove', name: 'garlic' })
    expect(p('1. 2 cups flour')).toMatchObject({ q: 2, unit: 'cup', name: 'flour' })
    expect(p('2) 1 cup milk')).toMatchObject({ q: 1, unit: 'cup', name: 'milk' })
    expect(p('1.5 cups flour')).toMatchObject({ q: 1.5, unit: 'cup' })
  })

  it('strips "of" after the unit', () => {
    expect(p('2 cups of milk')).toMatchObject({ q: 2, unit: 'cup', name: 'milk' })
    expect(p('a pinch of salt')).toMatchObject({ q: 1, unit: 'pinch', name: 'salt' })
    expect(p('A handful of basil leaves')).toMatchObject({ q: 1, unit: 'handful', name: 'basil leaves' })
  })

  it('implies one for lone pinch / handful', () => {
    expect(p('Pinch of salt')).toMatchObject({ q: 1, unit: 'pinch', name: 'salt' })
    expect(p('Handful fresh basil')).toMatchObject({ q: 1, unit: 'handful', name: 'fresh basil' })
  })

  it('reads word amounts', () => {
    expect(p('one onion')).toMatchObject({ q: 1, name: 'onion' })
    expect(p('An avocado, sliced')).toMatchObject({ q: 1, name: 'avocado', note: 'sliced' })
    expect(p('half a cup sugar')).toMatchObject({ q: 0.5, unit: 'cup', name: 'sugar' })
    expect(p('a dozen eggs')).toMatchObject({ q: 12, name: 'eggs' })
    expect(p('A few sprigs thyme')).toMatchObject({ q: null, name: 'A few sprigs thyme' })
  })

  it('adds compound measures', () => {
    expect(p('1 cup + 2 tbsp flour')).toMatchObject({ q: 1.125, unit: 'cup', name: 'flour' })
    expect(p('1 cup plus 2 tablespoons milk')).toMatchObject({ q: 1.125, unit: 'cup', name: 'milk' })
  })

  it('reads amounts written after the name', () => {
    expect(p('Flour: 2 cups')).toMatchObject({ q: 2, unit: 'cup', name: 'Flour' })
    expect(p('Butter - 100g, softened')).toMatchObject({ q: 100, unit: 'g', name: 'Butter', note: 'softened' })
    expect(p('Sugar 100g')).toMatchObject({ q: 100, unit: 'g', name: 'Sugar' })
    expect(p('Chicken thighs (500g)')).toMatchObject({ q: 500, unit: 'g', name: 'Chicken thighs' })
    expect(p('Eggs x 3')).toMatchObject({ q: 3, unit: null, name: 'Eggs' })
  })

  it('does not mistake numbers in names for amounts', () => {
    expect(p('00 flour')).toMatchObject({ q: null, name: '00 flour' })
    expect(p('5-spice powder')).toMatchObject({ q: null, name: '5-spice powder' })
    expect(p('1 tsp Chinese 5-spice')).toMatchObject({ q: 1, unit: 'tsp', name: 'Chinese 5-spice' })
  })

  it('handles length units', () => {
    expect(p('1-inch piece fresh ginger, grated')).toMatchObject({ q: 1, unit: 'inch', name: 'fresh ginger', note: 'grated' })
    expect(p('2 inch piece of ginger')).toMatchObject({ q: 2, unit: 'inch', name: 'ginger' })
  })

  it('treats a lone count word as the name', () => {
    expect(p('6 cloves')).toMatchObject({ q: 6, unit: null, name: 'cloves' })
    expect(p('2 cups')).toMatchObject({ q: 2, unit: 'cup', name: '' })
  })

  it('does not take letters of the name as units', () => {
    expect(p('2 garlic cloves')).toMatchObject({ q: 2, unit: null, name: 'garlic cloves' })
    expect(p('3 tomatoes')).toMatchObject({ q: 3, unit: null, name: 'tomatoes' })
    expect(p('1 lemon')).toMatchObject({ unit: null, name: 'lemon' })
    expect(p('4 carrots')).toMatchObject({ unit: null, name: 'carrots' })
  })

  it('copes with HTML-ish whitespace', () => {
    expect(p('1\u00a0cup\u00a0sugar')).toMatchObject({ q: 1, unit: 'cup', name: 'sugar' })
  })
})

describe('isSectionHeader', () => {
  it('detects colon headings', () => {
    expect(isSectionHeader('For the sauce:')).toBe('For the sauce')
    expect(isSectionHeader('Make the dough:')).toBe('Make the dough')
    expect(isSectionHeader('Toppings (optional):')).toBe('Toppings (optional)')
    expect(isSectionHeader('Dough:')).toBe('Dough')
  })

  it('detects "For the" headings', () => {
    expect(isSectionHeader('For the topping')).toBe('For the topping')
    expect(isSectionHeader('for the glaze')).toBe('For the glaze')
  })

  it('detects all-caps headings and cleans them', () => {
    expect(isSectionHeader('SAUCE')).toBe('Sauce')
    expect(isSectionHeader('FOR THE CRUST')).toBe('For the crust')
    expect(isSectionHeader('GARLIC BREAD', { allowAllCaps: false })).toBeNull()
    expect(isSectionHeader('GARLIC BREAD')).toBe('Garlic bread')
  })

  it('detects markdown and decorated headings', () => {
    expect(isSectionHeader('## Dough')).toBe('Dough')
    expect(isSectionHeader('**Filling**')).toBe('Filling')
    expect(isSectionHeader('--- Frosting ---')).toBe('Frosting')
    expect(isSectionHeader('🍋 Lemon glaze:')).toBe('Lemon glaze')
  })

  it('detects lone component words', () => {
    expect(isSectionHeader('Dough')).toBe('Dough')
    expect(isSectionHeader('Frosting')).toBe('Frosting')
    expect(isSectionHeader('To serve')).toBe('To serve')
  })

  it('rejects ingredients and sentences', () => {
    expect(isSectionHeader('Salt')).toBeNull()
    expect(isSectionHeader('2 cups flour')).toBeNull()
    expect(isSectionHeader('½ cup sugar:')).toBeNull()
    expect(isSectionHeader('Preheat the oven to 350°F.')).toBeNull()
    expect(isSectionHeader('In a large bowl, whisk together:')).toBeNull()
    expect(isSectionHeader('Whisk together the following:')).toBeNull()
    expect(isSectionHeader('Note: use fresh basil')).toBeNull()
    expect(isSectionHeader('Salsa, for serving')).toBeNull()
    expect(isSectionHeader('')).toBeNull()
  })
})
