// Realistic recipes for the organizer's tests (and the browser seed used to look at it): the app's sample recipes
// plus a home cook's mixed box of imports, each with the default cookbooks a person would file it under. The
// expectations are a person's judgement, so a recipe may belong in several; any of them counts as right.
import type { Collection, Course, Recipe } from '../../types'
import { parseIngredient } from '../parse'
import { seedCollections, seedRecipes } from '../../data/seed'

export interface FixtureRecipe {
  key: string
  title: string
  description: string
  prep: number
  cook: number
  total?: number
  servings: number
  tags: string[]
  cuisine: string | null
  course: Course | null
  ingredients: string[]
  /** a line or two of the method (storage notes are a meal-prep tell) */
  steps?: string[]
  /** a bundled cover that looks like the dish, for the browser seed */
  cover: string
  color: string
  /** keys of the default cookbooks (seedCollections) it belongs in */
  expect: string[]
}

export const FIXTURE_RECIPES: FixtureRecipe[] = [
  {
    key: 'chicken-tikka-masala',
    title: 'Chicken Tikka Masala',
    description: 'Charred yogurt-marinated chicken in a silky, spiced tomato and cream sauce. Better than the takeaway.',
    prep: 20, cook: 40, servings: 4, tags: ['curry', 'chicken'], cuisine: 'Indian', course: 'dinner',
    ingredients: ['1 1/2 lb boneless chicken thighs', '1 cup plain yogurt', '2 tsp garam masala', '1 tsp ground turmeric', '1 tbsp grated ginger', '4 garlic cloves', '1 onion, diced', '1 (14 oz) can crushed tomatoes', '3/4 cup heavy cream', 'Cilantro, to serve'],
    cover: 'thai-green-curry', color: '#c8642c', expect: ['comfort'],
  },
  {
    key: 'beef-guinness-stew',
    title: 'Beef and Guinness Stew',
    description: 'Chuck braised low and slow with stout, carrots and potatoes until it falls apart. Freezes beautifully.',
    prep: 25, cook: 180, servings: 6, tags: ['freezer-friendly', 'hearty'], cuisine: 'Irish', course: 'dinner',
    ingredients: ['3 lb beef chuck, cut into chunks', '2 tbsp all-purpose flour', '1 (14.9 oz) can Guinness', '2 cups beef stock', '4 carrots', '1 1/2 lb potatoes', '1 onion', '2 tbsp tomato paste', '3 sprigs thyme'],
    steps: ['Cool, then freeze in portions for up to 3 months.'],
    cover: 'tomato-basil-soup', color: '#5a3a26', expect: ['comfort', 'meal-prep'],
  },
  {
    key: 'classic-lasagna',
    title: 'Classic Lasagna',
    description: 'Layers of meaty ragu, ricotta and molten mozzarella. The one everyone asks for at birthdays.',
    prep: 45, cook: 75, servings: 10, tags: ['family', 'make-ahead'], cuisine: 'Italian', course: 'dinner',
    ingredients: ['1 lb ground beef', '1/2 lb Italian sausage', '12 lasagna noodles', '15 oz ricotta', '1 lb mozzarella, shredded', '1 cup grated parmesan', '24 oz marinara sauce', '1 egg'],
    cover: 'spaghetti-carbonara', color: '#b5452c', expect: ['comfort', 'meal-prep'],
  },
  {
    key: 'seared-scallops',
    title: 'Pan-Seared Scallops with Brown Butter',
    description: 'Golden, sweet scallops in nutty brown butter with lemon and capers. Restaurant-worthy in 20 minutes.',
    prep: 5, cook: 15, servings: 2, tags: ['seafood', 'elegant'], cuisine: 'French', course: 'dinner',
    ingredients: ['12 large sea scallops', '3 tbsp unsalted butter', '1 lemon', '1 tbsp capers', '6 sage leaves', 'Flaky salt'],
    cover: 'lemon-garlic-salmon', color: '#d7a15a', expect: ['date-night', 'weeknight'],
  },
  {
    key: 'steak-frites',
    title: 'Steak Frites with Herb Butter',
    description: 'A proper bistro night in: crusty ribeye, crisp oven fries and a slab of garlicky herb butter.',
    prep: 15, cook: 45, servings: 2, tags: ['steak'], cuisine: 'French', course: 'dinner',
    ingredients: ['2 ribeye steaks', '1 1/2 lb russet potatoes', '4 tbsp butter, softened', '2 tbsp chopped parsley', '1 garlic clove', '2 tbsp vegetable oil'],
    cover: 'crispy-smashed-potatoes', color: '#7a3b26', expect: ['date-night'],
  },
  {
    key: 'mushroom-risotto',
    title: 'Wild Mushroom Risotto',
    description: 'Creamy arborio stirred with white wine, porcini and parmesan. Slow, soothing and worth every stir.',
    prep: 10, cook: 35, servings: 4, tags: ['vegetarian'], cuisine: 'Italian', course: 'dinner',
    ingredients: ['1 1/2 cups arborio rice', '1 lb mixed mushrooms', '1/2 oz dried porcini', '1/2 cup dry white wine', '6 cups vegetable stock', '1 shallot', '3 tbsp butter', '1 cup grated parmesan'],
    cover: 'creamy-tuscan-chicken', color: '#a07a4c', expect: ['date-night', 'vegetarian', 'comfort'],
  },
  {
    key: 'black-bean-tacos',
    title: 'Crispy Black Bean Tacos',
    description: 'Smashed spiced beans in crisp tortillas with avocado, pickled onion and cotija. Dinner in 25 minutes.',
    prep: 10, cook: 15, servings: 4, tags: ['vegetarian', 'quick'], cuisine: 'Mexican', course: 'dinner',
    ingredients: ['2 (15 oz) cans black beans, drained', '8 corn tortillas', '1 avocado', '1 lime', '1 tsp ground cumin', '1/2 red onion', '1/2 cup crumbled cotija', 'Cilantro'],
    cover: 'birria-tacos', color: '#3c2f2a', expect: ['weeknight', 'vegetarian'],
  },
  {
    key: 'chickpea-spinach-curry',
    title: 'Chickpea and Spinach Curry',
    description: 'A creamy coconut curry from the pantry, ready in half an hour. Even better the next day.',
    prep: 10, cook: 20, servings: 4, tags: ['vegan', 'one-pot'], cuisine: 'Indian', course: 'dinner',
    ingredients: ['2 (15 oz) cans chickpeas', '5 oz baby spinach', '1 (13.5 oz) can coconut milk', '1 (14 oz) can diced tomatoes', '1 onion', '2 tsp garam masala', '1 tbsp grated ginger', 'Basmati rice, to serve'],
    steps: ['Leftovers keep for 4 days in the fridge.'],
    cover: 'thai-green-curry', color: '#b8892e', expect: ['weeknight', 'vegetarian', 'meal-prep'],
  },
  {
    key: 'lemon-blueberry-muffins',
    title: 'Lemon Blueberry Muffins',
    description: 'Tall, tender muffins bursting with berries under a crackly lemon-sugar top.',
    prep: 15, cook: 22, servings: 12, tags: ['baking'], cuisine: 'American', course: 'breakfast',
    ingredients: ['2 cups all-purpose flour', '3/4 cup sugar', '2 tsp baking powder', '1 1/2 cups blueberries', '1 lemon, zested', '1/2 cup unsalted butter, melted', '2 eggs', '3/4 cup milk'],
    cover: 'banana-bread', color: '#c99a5b', expect: ['sweet', 'brunch'],
  },
  {
    key: 'fudgy-brownies',
    title: 'Fudgy Brownies',
    description: 'Dense, chewy, shiny-topped brownies with pools of melted chocolate.',
    prep: 15, cook: 30, servings: 16, tags: ['chocolate'], cuisine: 'American', course: 'dessert',
    ingredients: ['8 oz dark chocolate', '3/4 cup unsalted butter', '1 1/4 cups sugar', '3 eggs', '3/4 cup all-purpose flour', '1/4 cup cocoa powder', '1 tsp vanilla extract'],
    cover: 'chocolate-chip-cookies', color: '#3b2418', expect: ['sweet'],
  },
  {
    key: 'apple-crumble',
    title: 'Apple Crumble',
    description: 'Soft cinnamon apples under a buttery oat crumble. Serve warm with custard or ice cream.',
    prep: 20, cook: 40, servings: 6, tags: ['autumn'], cuisine: 'British', course: 'dessert',
    ingredients: ['6 apples, sliced', '1 cup all-purpose flour', '1 cup rolled oats', '3/4 cup brown sugar', '1/2 cup cold butter', '1 tsp ground cinnamon'],
    cover: 'banana-bread', color: '#b07a3e', expect: ['sweet', 'comfort'],
  },
  {
    key: 'tiramisu',
    title: 'Classic Tiramisu',
    description: 'Espresso-soaked ladyfingers and clouds of mascarpone cream. Make it the night before.',
    prep: 30, cook: 0, total: 390, servings: 8, tags: ['no-bake'], cuisine: 'Italian', course: 'dessert',
    ingredients: ['6 egg yolks', '3/4 cup sugar', '16 oz mascarpone', '1 1/2 cups heavy cream', '2 cups strong espresso', '24 ladyfingers', 'Cocoa powder, for dusting'],
    cover: 'chocolate-chip-cookies', color: '#8a6a4e', expect: ['sweet', 'date-night'],
  },
  {
    key: 'eggs-benedict',
    title: 'Eggs Benedict',
    description: 'Toasted English muffins, Canadian bacon, softly poached eggs and a foolproof blender hollandaise.',
    prep: 15, cook: 25, servings: 4, tags: ['weekend'], cuisine: 'American', course: 'breakfast',
    ingredients: ['4 English muffins, split', '8 slices Canadian bacon', '8 eggs', '1/2 cup unsalted butter', '3 egg yolks', '1 tbsp lemon juice', 'Chives'],
    cover: 'shakshuka', color: '#e8c770', expect: ['brunch'],
  },
  {
    key: 'avocado-toast',
    title: 'Avocado Toast with Jammy Eggs',
    description: 'Thick sourdough, smashed avocado, chili crisp and a six-and-a-half-minute egg.',
    prep: 5, cook: 10, servings: 2, tags: ['quick'], cuisine: null, course: 'breakfast',
    ingredients: ['2 slices sourdough', '1 ripe avocado', '2 eggs', '1 tsp chili crisp', '1/2 lemon', 'Flaky salt'],
    cover: 'shakshuka', color: '#8fa257', expect: ['brunch', 'vegetarian'],
  },
  {
    key: 'spinach-feta-frittata',
    title: 'Spinach and Feta Frittata',
    description: 'A fluffy oven frittata for a lazy brunch, or cut into squares for the week’s breakfasts.',
    prep: 10, cook: 20, servings: 6, tags: ['gluten-free'], cuisine: 'Greek', course: 'breakfast',
    ingredients: ['10 eggs', '5 oz baby spinach', '4 oz feta, crumbled', '1 small onion', '1/4 cup milk', '1 tbsp olive oil'],
    steps: ['Keeps 4 days in the fridge; reheat or eat cold.'],
    cover: 'shakshuka', color: '#d9c06a', expect: ['brunch', 'vegetarian', 'meal-prep'],
  },
  {
    key: 'turkey-chili',
    title: 'Turkey and Bean Chili',
    description: 'A big, smoky pot of chili with lean turkey and two kinds of beans. Doubles and freezes well.',
    prep: 15, cook: 45, servings: 8, tags: ['freezer-friendly', 'high-protein'], cuisine: 'American', course: 'dinner',
    ingredients: ['2 lb ground turkey', '1 (15 oz) can kidney beans', '1 (15 oz) can black beans', '1 (28 oz) can crushed tomatoes', '2 tbsp chili powder', '2 tsp ground cumin', '1 onion', '2 bell peppers'],
    cover: 'tomato-basil-soup', color: '#8e3a24', expect: ['comfort', 'meal-prep'],
  },
  {
    key: 'chicken-burrito-bowls',
    title: 'Chicken Burrito Bowls',
    description: 'Cumin-lime chicken over cilantro rice with beans, corn and salsa. Five lunches sorted.',
    prep: 15, cook: 20, servings: 5, tags: ['meal-prep', 'high-protein'], cuisine: 'Mexican', course: 'lunch',
    ingredients: ['1 1/2 lb chicken breast', '1 1/2 cups long-grain rice', '1 (15 oz) can black beans', '1 cup corn', '1 cup salsa', '2 limes', '1 tsp ground cumin', 'Cilantro'],
    cover: 'korean-beef-bowl', color: '#c58a3a', expect: ['meal-prep', 'weeknight'],
  },
  {
    key: 'sausage-sheet-pan',
    title: 'Sheet Pan Sausage and Vegetables',
    description: 'Smoked sausage, potatoes and broccoli roasted on one pan. Barely any washing up.',
    prep: 10, cook: 25, servings: 4, tags: ['sheet-pan', 'one-pan'], cuisine: 'American', course: 'dinner',
    ingredients: ['14 oz smoked sausage, sliced', '1 1/2 lb baby potatoes', '1 head broccoli', '1 red bell pepper', '2 tbsp olive oil', '1 tsp smoked paprika'],
    cover: 'greek-chicken-sheet-pan', color: '#a4562f', expect: ['weeknight', 'meal-prep'],
  },
  {
    key: 'garlic-shrimp-linguine',
    title: 'Garlic Butter Shrimp Linguine',
    description: 'Juicy shrimp in a lemony white wine and garlic butter sauce, tossed with linguine in 20 minutes.',
    prep: 5, cook: 15, servings: 4, tags: ['pasta', 'quick'], cuisine: 'Italian', course: 'dinner',
    ingredients: ['12 oz linguine', '1 lb shrimp, peeled', '4 tbsp butter', '5 garlic cloves', '1/2 cup dry white wine', '1 lemon', 'Parsley', 'Red pepper flakes'],
    cover: 'spaghetti-carbonara', color: '#e0a86a', expect: ['weeknight', 'date-night'],
  },
  {
    key: 'pad-thai',
    title: 'Shrimp Pad Thai',
    description: 'Sweet, sour and salty rice noodles with shrimp, egg, peanuts and lime, faster than delivery.',
    prep: 15, cook: 15, servings: 3, tags: ['noodles'], cuisine: 'Thai', course: 'dinner',
    ingredients: ['8 oz flat rice noodles', '1/2 lb shrimp', '2 eggs', '3 tbsp tamarind paste', '2 tbsp fish sauce', '2 tbsp brown sugar', '1/3 cup roasted peanuts', '2 cups bean sprouts'],
    cover: 'korean-beef-bowl', color: '#d18b45', expect: ['weeknight'],
  },
  {
    key: 'chicken-noodle-soup',
    title: 'Chicken Noodle Soup',
    description: 'The bowl you want when you’re under the weather: golden broth, tender chicken and egg noodles.',
    prep: 15, cook: 45, servings: 6, tags: ['soup', 'cozy'], cuisine: 'American', course: 'dinner',
    ingredients: ['1 1/2 lb chicken thighs', '8 cups chicken stock', '3 carrots', '3 celery stalks', '1 onion', '6 oz egg noodles', '2 bay leaves', 'Dill'],
    steps: ['Freeze the soup without the noodles for up to 3 months.'],
    cover: 'tomato-basil-soup', color: '#d8b35a', expect: ['comfort', 'meal-prep'],
  },
  {
    key: 'french-onion-soup',
    title: 'French Onion Soup',
    description: 'Deeply caramelized onions in rich beef broth under a lid of gruyere toast.',
    prep: 15, cook: 90, servings: 4, tags: ['soup'], cuisine: 'French', course: 'dinner',
    ingredients: ['3 lb yellow onions', '4 tbsp butter', '1/2 cup dry white wine', '6 cups beef broth', '1 baguette', '2 cups grated gruyere', '4 sprigs thyme'],
    cover: 'tomato-basil-soup', color: '#9a6a3a', expect: ['comfort', 'date-night'],
  },
  {
    key: 'mediterranean-quinoa-salad',
    title: 'Mediterranean Quinoa Salad',
    description: 'Quinoa, chickpeas, cucumber, olives and feta in a lemon-oregano dressing. Packs well for lunches.',
    prep: 15, cook: 15, servings: 6, tags: ['make-ahead', 'healthy'], cuisine: 'Mediterranean', course: 'lunch',
    ingredients: ['1 1/2 cups quinoa', '1 (15 oz) can chickpeas', '1 English cucumber', '1 cup cherry tomatoes', '1/2 cup kalamata olives', '4 oz feta', '1 lemon', '1 tsp dried oregano'],
    steps: ['Keeps for up to 5 days in an airtight container.'],
    cover: 'miso-glazed-eggplant', color: '#9bb36a', expect: ['meal-prep', 'vegetarian'],
  },
  {
    key: 'baked-mac-and-cheese',
    title: 'Baked Mac and Cheese',
    description: 'Ultra-creamy three-cheese sauce, a crunchy buttered crumb top. Pure nostalgia.',
    prep: 15, cook: 30, servings: 6, tags: ['kid-friendly'], cuisine: 'American', course: 'dinner',
    ingredients: ['1 lb elbow macaroni', '4 tbsp butter', '1/4 cup all-purpose flour', '3 cups whole milk', '3 cups sharp cheddar', '1 cup gruyere', '1 tsp mustard powder', '1/2 cup panko'],
    cover: 'spaghetti-carbonara', color: '#e2a93c', expect: ['comfort', 'vegetarian'],
  },
  {
    key: 'tofu-stir-fry',
    title: 'Crispy Tofu and Broccoli Stir-Fry',
    description: 'Crisp cornstarch-dusted tofu and broccoli in a glossy ginger-garlic sauce. On the table in 25 minutes.',
    prep: 10, cook: 15, servings: 3, tags: ['vegan', 'quick'], cuisine: 'Chinese', course: 'dinner',
    ingredients: ['14 oz extra-firm tofu', '1 head broccoli', '1 red bell pepper', '3 tbsp soy sauce', '1 tbsp grated ginger', '3 garlic cloves', '2 tbsp cornstarch', 'Steamed rice'],
    cover: 'miso-glazed-eggplant', color: '#c9a24a', expect: ['weeknight', 'vegetarian'],
  },
  {
    key: 'strawberry-banana-smoothie',
    title: 'Strawberry Banana Smoothie',
    description: 'Thick, creamy and naturally sweet. Breakfast in a glass in five minutes.',
    prep: 5, cook: 0, servings: 2, tags: ['quick'], cuisine: null, course: 'drink',
    ingredients: ['2 cups frozen strawberries', '1 banana', '1 cup Greek yogurt', '1 cup milk', '1 tbsp honey'],
    cover: 'matcha-latte', color: '#e46a7a', expect: ['brunch'],
  },
  {
    key: 'cinnamon-rolls',
    title: 'Overnight Cinnamon Rolls',
    description: 'Soft, gooey rolls with a cream cheese glaze. Shape them the night before and bake in the morning.',
    prep: 40, cook: 25, total: 600, servings: 12, tags: ['baking', 'weekend'], cuisine: 'American', course: 'breakfast',
    ingredients: ['4 cups all-purpose flour', '2 1/4 tsp instant yeast', '1 cup warm milk', '1/2 cup butter', '3/4 cup brown sugar', '2 tbsp ground cinnamon', '4 oz cream cheese', '1 cup powdered sugar'],
    cover: 'buttermilk-pancakes', color: '#c4874a', expect: ['sweet', 'brunch'],
  },
  {
    key: 'roast-chicken',
    title: 'Lemon Herb Roast Chicken',
    description: 'The Sunday roast: crisp, golden skin, lemony juices and potatoes roasted underneath.',
    prep: 15, cook: 80, servings: 4, tags: ['sunday'], cuisine: 'British', course: 'dinner',
    ingredients: ['1 (4 lb) whole chicken', '2 lemons', '1 head garlic', '4 sprigs thyme', '3 tbsp butter, softened', '2 lb potatoes'],
    cover: 'greek-chicken-sheet-pan', color: '#c9883e', expect: ['comfort'],
  },
  {
    key: 'salmon-poke-bowl',
    title: 'Salmon Poke Bowls',
    description: 'Sushi-grade salmon in a sesame-soy dressing over rice with avocado, cucumber and edamame.',
    prep: 20, cook: 0, servings: 2, tags: ['no-cook', 'healthy'], cuisine: 'Hawaiian', course: 'dinner',
    ingredients: ['10 oz sushi-grade salmon', '2 cups cooked sushi rice', '3 tbsp soy sauce', '1 tbsp sesame oil', '1 avocado', '1 cucumber', '1/2 cup shelled edamame'],
    cover: 'korean-beef-bowl', color: '#e2876a', expect: ['weeknight', 'date-night'],
  },
  {
    key: 'red-lentil-soup',
    title: 'Red Lentil Soup',
    description: 'Silky, lemony lentil soup with cumin. Costs pennies and freezes for months.',
    prep: 10, cook: 30, servings: 6, tags: ['vegan', 'freezer-friendly'], cuisine: 'Turkish', course: 'lunch',
    ingredients: ['1 1/2 cups red lentils', '1 onion', '2 carrots', '2 tsp ground cumin', '6 cups vegetable stock', '1 lemon', '2 tbsp olive oil'],
    cover: 'tomato-basil-soup', color: '#d77a3a', expect: ['vegetarian', 'meal-prep', 'comfort'],
  },
  {
    key: 'caprese-salad',
    title: 'Caprese Salad',
    description: 'Ripe tomatoes, creamy mozzarella and basil with good olive oil. Summer on a plate.',
    prep: 10, cook: 0, servings: 4, tags: ['no-cook', 'summer'], cuisine: 'Italian', course: 'side',
    ingredients: ['4 ripe tomatoes', '8 oz fresh mozzarella', '1 bunch basil', '3 tbsp extra-virgin olive oil', '1 tbsp balsamic glaze', 'Flaky salt'],
    cover: 'miso-glazed-eggplant', color: '#d6453a', expect: ['vegetarian'],
  },
  {
    key: 'beef-bourguignon',
    title: 'Beef Bourguignon',
    description: 'Beef slowly braised in red wine with bacon, mushrooms and pearl onions. A special-occasion stew.',
    prep: 30, cook: 180, servings: 6, tags: ['braise'], cuisine: 'French', course: 'dinner',
    ingredients: ['3 lb beef chuck', '6 oz bacon', '1 bottle dry red wine', '2 cups beef stock', '1 lb mushrooms', '12 pearl onions', '3 carrots', '2 tbsp tomato paste'],
    cover: 'creamy-tuscan-chicken', color: '#5e2a24', expect: ['comfort', 'date-night'],
  },
  {
    key: 'margherita-pizza',
    title: 'Margherita Pizza',
    description: 'Blistered homemade crust, bright tomato sauce, fresh mozzarella and basil. Friday night sorted.',
    prep: 20, cook: 10, total: 100, servings: 2, tags: ['pizza', 'kid-friendly'], cuisine: 'Italian', course: 'dinner',
    ingredients: ['3 cups bread flour', '1 tsp instant yeast', '1 cup warm water', '1 cup crushed tomatoes', '8 oz fresh mozzarella', 'Basil leaves', '2 tbsp olive oil'],
    cover: 'crispy-smashed-potatoes', color: '#c8553a', expect: ['vegetarian', 'comfort'],
  },
  {
    key: 'chocolate-lava-cakes',
    title: 'Chocolate Lava Cakes for Two',
    description: 'Molten-centred little chocolate cakes, ready in 25 minutes. A Valentine’s favourite.',
    prep: 10, cook: 14, servings: 2, tags: ['chocolate'], cuisine: 'French', course: 'dessert',
    ingredients: ['4 oz bittersweet chocolate', '1/4 cup butter', '2 eggs', '1/4 cup sugar', '2 tbsp all-purpose flour', 'Powdered sugar'],
    cover: 'chocolate-chip-cookies', color: '#3a2218', expect: ['sweet', 'date-night'],
  },
]

/** The default cookbooks (the app's first-launch set), with fixed ids "c_<key>". */
export function fixtureCollections(now = 1_700_000_000_000): Record<string, Collection> {
  const out: Record<string, Collection> = {}
  seedCollections.forEach((c, i) => {
    out['c_' + c.key] = { id: 'c_' + c.key, name: c.name, color: c.color, icon: c.icon, order: i, createdAt: now - i }
  })
  return out
}

export interface FixtureLibrary {
  recipes: Record<string, Recipe>
  collections: Record<string, Collection>
  /** recipe id -> the cookbook ids a person would file it under */
  expect: Record<string, string[]>
}

/**
 * The sample recipes and the fixture recipes as app data. `filed(key, index)` says which recipes keep their cookbooks
 * (the rest are in none, as after the update that lost them); by default none do.
 */
export function fixtureLibrary(filed: (key: string, index: number) => boolean = () => false, now = 1_700_000_000_000): FixtureLibrary {
  const collections = fixtureCollections(now)
  const recipes: Record<string, Recipe> = {}
  const expect: Record<string, string[]> = {}
  const base = (id: string, i: number) => ({ id, favorite: false, timesCooked: 0, createdAt: now - i * 3_600_000, updatedAt: now - i * 3_600_000 })
  let i = 0
  for (const s of seedRecipes) {
    const id = 'r_' + s.key
    const want = s.collections.map((k) => 'c_' + k)
    expect[id] = want
    recipes[id] = {
      ...base(id, i),
      title: s.title,
      description: s.description,
      image: 'cover:' + s.key,
      imageColor: s.imageColor,
      sourceName: s.sourceName,
      servings: s.servings,
      servingsLabel: s.servingsLabel,
      prepMinutes: s.prepMinutes,
      cookMinutes: s.cookMinutes,
      totalMinutes: s.totalMinutes,
      ingredients: s.ingredients.filter((l): l is string => typeof l === 'string').map((l, n) => ({ ...parseIngredient(l), id: `${id}_i${n}` })),
      steps: s.steps.filter((l): l is string => typeof l === 'string').map((text, n) => ({ id: `${id}_s${n}`, text })),
      tags: s.tags,
      cuisine: s.cuisine,
      course: s.course,
      collectionIds: filed(s.key, i) ? want : [],
      favorite: !!s.favorite,
      rating: s.rating ?? null,
      nutrition: s.nutrition,
    }
    i++
  }
  for (const f of FIXTURE_RECIPES) {
    const id = 'r_' + f.key
    const want = f.expect.map((k) => 'c_' + k)
    expect[id] = want
    recipes[id] = {
      ...base(id, i),
      title: f.title,
      description: f.description,
      image: 'cover:' + f.cover,
      imageColor: f.color,
      servings: f.servings,
      prepMinutes: f.prep,
      cookMinutes: f.cook,
      totalMinutes: f.total ?? f.prep + f.cook,
      ingredients: f.ingredients.map((l, n) => ({ ...parseIngredient(l), id: `${id}_i${n}` })),
      steps: (f.steps ?? []).map((text, n) => ({ id: `${id}_s${n}`, text })),
      tags: f.tags,
      cuisine: f.cuisine,
      course: f.course,
      collectionIds: filed(f.key, i) ? want : [],
    }
    i++
  }
  return { recipes, collections, expect }
}

/**
 * Another cook's shelf for the same recipes, organised by type and cuisine rather than by occasion, with what they
 * would file where (written before tuning, to check the synonym map on names it wasn't built around). An empty list
 * means none of these cookbooks really fits.
 */
export const ALT_COLLECTIONS: Record<string, string> = {
  italian: 'Italian',
  chicken: 'Chicken',
  seafood: 'Seafood',
  soups: 'Soups & stews',
  quick: 'Quick & easy',
  desserts: 'Desserts',
  baking: 'Baking',
  brunch: 'Breakfast & brunch',
  veg: 'Vegetarian',
  mexican: 'Mexican',
  drinks: 'Drinks',
  salads: 'Salads',
  asian: 'Asian',
}

export const ALT_EXPECT: Record<string, string[]> = {
  shakshuka: ['brunch', 'veg'],
  'crispy-smashed-potatoes': ['veg'],
  'thai-green-curry': ['asian', 'chicken'],
  'lemon-garlic-salmon': ['seafood', 'quick'],
  'chocolate-chip-cookies': ['desserts', 'baking'],
  'creamy-tuscan-chicken': ['chicken', 'italian', 'quick'],
  'overnight-oats': ['brunch', 'veg'],
  'birria-tacos': ['mexican'],
  'miso-glazed-eggplant': ['veg', 'asian'],
  'spaghetti-carbonara': ['italian', 'quick'],
  'korean-beef-bowl': ['asian', 'quick'],
  'banana-bread': ['baking', 'desserts', 'brunch'],
  'greek-chicken-sheet-pan': ['chicken'],
  'tomato-basil-soup': ['soups', 'veg'],
  'matcha-latte': ['drinks', 'brunch'],
  'buttermilk-pancakes': ['brunch'],
  'chicken-tikka-masala': ['chicken'],
  'beef-guinness-stew': ['soups'],
  'classic-lasagna': ['italian'],
  'seared-scallops': ['seafood', 'quick'],
  'steak-frites': [],
  'mushroom-risotto': ['italian', 'veg'],
  'black-bean-tacos': ['mexican', 'veg', 'quick'],
  'chickpea-spinach-curry': ['veg', 'quick'],
  'lemon-blueberry-muffins': ['baking', 'brunch'],
  'fudgy-brownies': ['desserts', 'baking'],
  'apple-crumble': ['desserts', 'baking'],
  tiramisu: ['desserts', 'italian'],
  'eggs-benedict': ['brunch'],
  'avocado-toast': ['brunch', 'veg', 'quick'],
  'spinach-feta-frittata': ['brunch', 'veg'],
  'turkey-chili': ['soups'],
  'chicken-burrito-bowls': ['mexican', 'chicken', 'quick'],
  'sausage-sheet-pan': ['quick'],
  'garlic-shrimp-linguine': ['seafood', 'italian', 'quick'],
  'pad-thai': ['asian', 'seafood', 'quick'],
  'chicken-noodle-soup': ['soups', 'chicken'],
  'french-onion-soup': ['soups'],
  'mediterranean-quinoa-salad': ['salads', 'veg'],
  'baked-mac-and-cheese': ['veg'],
  'tofu-stir-fry': ['asian', 'veg', 'quick'],
  'strawberry-banana-smoothie': ['drinks', 'brunch'],
  'cinnamon-rolls': ['baking', 'brunch'],
  'roast-chicken': ['chicken'],
  'salmon-poke-bowl': ['seafood', 'quick'],
  'red-lentil-soup': ['soups', 'veg'],
  'caprese-salad': ['salads', 'veg', 'italian'],
  'beef-bourguignon': ['soups'],
  'margherita-pizza': ['italian', 'veg'],
  'chocolate-lava-cakes': ['desserts', 'baking'],
}

/** The same recipes on the other cook's shelf (`filed` as in fixtureLibrary). */
export function altLibrary(filed: (key: string, index: number) => boolean = () => false): FixtureLibrary {
  const base = fixtureLibrary()
  const collections: Record<string, Collection> = {}
  Object.entries(ALT_COLLECTIONS).forEach(([key, name], i) => {
    collections['a_' + key] = { id: 'a_' + key, name, color: '#9d7fff', order: i, createdAt: 1_700_000_000_000 - i }
  })
  const recipes: Record<string, Recipe> = {}
  const expect: Record<string, string[]> = {}
  Object.values(base.recipes).forEach((r, i) => {
    const key = r.id.slice(2)
    const want = (ALT_EXPECT[key] ?? []).map((k) => 'a_' + k)
    expect[r.id] = want
    recipes[r.id] = { ...r, collectionIds: filed(key, i) ? want : [] }
  })
  return { recipes, collections, expect }
}

/** The default shelf with names that say nothing ("Shelf A"...): only what is filed in them can teach the organizer. */
export function opaqueLibrary(filed: (key: string, index: number) => boolean): FixtureLibrary {
  const lib = fixtureLibrary(filed)
  const collections: Record<string, Collection> = {}
  Object.values(lib.collections).forEach((c, i) => {
    collections[c.id] = { ...c, name: `Shelf ${String.fromCharCode(65 + i)}` }
  })
  return { ...lib, collections }
}
