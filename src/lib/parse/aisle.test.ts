import { describe, expect, it } from 'vitest'
import { AISLE_LABELS, AISLE_ORDER, aisleFor } from './aisle'

describe('aisleFor', () => {
  const cases: [string, string][] = [
    ['yellow onion', 'produce'], ['garlic', 'produce'], ['cilantro', 'produce'], ['lemons', 'produce'],
    ['baby spinach', 'produce'], ['cherry tomatoes', 'produce'], ['red bell pepper', 'produce'],
    ['jalapeño pepper', 'produce'], ['sweet potatoes', 'produce'], ['avocados', 'produce'], ['lemon juice', 'produce'],
    ['fresh ginger', 'produce'], ['shiitake mushrooms', 'produce'], ['scallions', 'produce'], ['tofu', 'produce'],
    ['boneless skinless chicken thighs', 'meat'], ['ground beef', 'meat'], ['bacon', 'meat'], ['Italian sausage', 'meat'],
    ['pork tenderloin', 'meat'], ['lamb shanks', 'meat'], ['prosciutto', 'meat'],
    ['salmon fillets', 'seafood'], ['large shrimp', 'seafood'], ['mussels', 'seafood'], ['cod', 'seafood'],
    ['tuna steak', 'seafood'], ['scallops', 'seafood'],
    ['whole milk', 'dairy'], ['large eggs', 'dairy'], ['unsalted butter', 'dairy'], ['heavy cream', 'dairy'],
    ['sharp cheddar cheese', 'dairy'], ['Greek yogurt', 'dairy'], ['cream cheese', 'dairy'], ['buttermilk', 'dairy'],
    ['parmigiano-reggiano', 'dairy'], ['crème fraîche', 'dairy'], ['almond milk', 'dairy'], ['sour cream', 'dairy'],
    ['sourdough bread', 'bakery'], ['hamburger buns', 'bakery'], ['flour tortillas', 'bakery'], ['baguette', 'bakery'],
    ['all-purpose flour', 'pantry'], ['granulated sugar', 'pantry'], ['brown sugar', 'pantry'], ['baking powder', 'pantry'],
    ['olive oil', 'pantry'], ['extra-virgin olive oil', 'pantry'], ['spaghetti', 'pantry'], ['jasmine rice', 'pantry'],
    ['peanut butter', 'pantry'], ['rolled oats', 'pantry'], ['chocolate chips', 'pantry'], ['vanilla extract', 'pantry'],
    ['panko breadcrumbs', 'pantry'], ['walnuts', 'pantry'], ['honey', 'pantry'], ['dried apricots', 'pantry'],
    ['milk chocolate', 'pantry'], ['cornstarch', 'pantry'], ['cream of tartar', 'pantry'], ['egg noodles', 'pantry'],
    ['kosher salt', 'spices'], ['black pepper', 'spices'], ['ground cumin', 'spices'], ['smoked paprika', 'spices'],
    ['garlic powder', 'spices'], ['ground ginger', 'spices'], ['red pepper flakes', 'spices'], ['dried oregano', 'spices'],
    ['bay leaves', 'spices'], ['cinnamon', 'spices'], ['crushed red pepper', 'spices'], ['salt and pepper', 'spices'],
    ['cayenne pepper', 'spices'], ['dried basil', 'spices'],
    ['coconut milk', 'canned'], ['chicken broth', 'canned'], ['tomato paste', 'canned'], ['black beans', 'canned'],
    ['chickpeas', 'canned'], ['canned tomatoes', 'canned'], ['crushed tomatoes', 'canned'], ['kalamata olives', 'canned'],
    ['sweetened condensed milk', 'canned'], ['chipotle peppers in adobo', 'canned'], ['vegetable stock', 'canned'],
    ['soy sauce', 'condiments'], ['dijon mustard', 'condiments'], ['mayonnaise', 'condiments'], ['fish sauce', 'condiments'],
    ['apple cider vinegar', 'condiments'], ['sriracha', 'condiments'], ['sesame oil', 'condiments'], ['ketchup', 'condiments'],
    ['worcestershire sauce', 'condiments'], ['hot sauce', 'condiments'], ['miso paste', 'condiments'], ['capers', 'condiments'],
    ['frozen peas', 'frozen'], ['puff pastry', 'frozen'], ['vanilla ice cream', 'frozen'], ['frozen mixed berries', 'frozen'],
    ['dry white wine', 'beverages'], ['beer', 'beverages'], ['orange juice', 'beverages'], ['bourbon', 'beverages'],
    ['coffee', 'beverages'], ['club soda', 'beverages'],
    ['parchment paper', 'household'], ['aluminum foil', 'household'], ['wooden skewers', 'household'],
    ['unobtainium', 'other'], ['', 'other'],
  ]
  for (const [name, aisle] of cases) {
    it(`${name || '(empty)'} -> ${aisle}`, () => expect(aisleFor(name)).toBe(aisle))
  }

  it('prefers specific phrases over single words', () => {
    expect(aisleFor('coconut milk')).toBe('canned')
    expect(aisleFor('peanut butter')).toBe('pantry')
    expect(aisleFor('garlic powder')).toBe('spices')
    expect(aisleFor('frozen peas')).toBe('frozen')
    expect(aisleFor('butternut squash')).toBe('produce')
  })

  it('uses fresh / dried and the unit for herbs', () => {
    expect(aisleFor('thyme')).toBe('spices')
    expect(aisleFor('fresh thyme')).toBe('produce')
    expect(aisleFor('thyme', 'sprig')).toBe('produce')
    expect(aisleFor('rosemary', 'sprig')).toBe('produce')
    expect(aisleFor('basil')).toBe('produce')
    expect(aisleFor('dried parsley')).toBe('spices')
    expect(aisleFor('coriander')).toBe('spices')
    expect(aisleFor('fresh coriander')).toBe('produce')
  })

  it('uses the can unit', () => {
    expect(aisleFor('diced tomatoes', 'can')).toBe('canned')
    expect(aisleFor('tuna', 'can')).toBe('canned')
    expect(aisleFor('beer', 'can')).toBe('beverages')
    expect(aisleFor('diced tomatoes')).toBe('produce')
  })

  it('ignores notes and brackets', () => {
    expect(aisleFor('onion (about 200g), diced')).toBe('produce')
  })
})

describe('aisle constants', () => {
  it('orders every aisle once, produce first', () => {
    expect(AISLE_ORDER[0]).toBe('produce')
    expect(new Set(AISLE_ORDER).size).toBe(AISLE_ORDER.length)
    expect(AISLE_ORDER.length).toBe(Object.keys(AISLE_LABELS).length)
    for (const a of AISLE_ORDER) expect(AISLE_LABELS[a]).toBeTruthy()
  })
})
