import { describe, expect, it } from 'vitest'
import type { Ingredient, Recipe } from '../../types'
import { parseIngredient } from '../parse'
import { buildSeed } from '../../data/load'
import { defaultSettings } from '../../store/data'
import { foodDb, searchFoods } from './foods'
import { gramsFor, noteSize } from './grams'
import { matchIngredient } from './match'
import { computeNutrition, gramsPerPriceUnit, perGram, workLine, workLines } from './compute'
import { inputsHash, nameKey, nutritionPrefs } from './key'
import { eatenCsv, entryTotals, mealAt, nutritionCsv } from './log'
import { isFresh, needsLook, perServing } from './index'

const db = foodDb()
const prefs = nutritionPrefs(defaultSettings)
let n = 0
const ing = (line: string): Ingredient => ({ ...parseIngredient(line), id: `i${n++}` })
// the whole path a recipe line takes: match, weigh, juice and zest, what counts
const food = (line: string) => workLine(ing(line), undefined, prefs, db).f ?? null
const g = (line: string) => Math.round(workLine(ing(line), undefined, prefs, db).g ?? NaN)

function recipe(title: string, servings: number, lines: string[]): Recipe {
  return {
    id: title, title, servings, ingredients: lines.map(ing), steps: [], tags: [], collectionIds: [], favorite: false, timesCooked: 0,
    createdAt: 0, updatedAt: 0,
  }
}

describe('the food table', () => {
  it('has every name pointing at one food', () => {
    const clashes: string[] = []
    for (const f of db.foods) for (const name of f.names) {
      const hit = db.byKey.get(name.key)!
      if (hit.food !== f && !name.loose) clashes.push(`${name.key}: ${f.id} / ${hit.food.id}`)
    }
    expect(clashes).toEqual([])
  })

  it('points cooked forms, juices and zests at foods that exist', () => {
    for (const f of db.foods) for (const ref of [f.ck, f.j?.[0], f.z?.[0]]) if (ref) expect(db.byId.has(ref), `${f.id} -> ${ref}`).toBe(true)
  })

  it('has sane values per 100 g', () => {
    for (const f of db.foods) {
      const [kcal, p, c, fat, fiber, sugar] = f.v
      expect(kcal, f.id).toBeGreaterThanOrEqual(0)
      expect(kcal, f.id).toBeLessThan(910)
      expect(fiber + sugar, f.id).toBeLessThanOrEqual(c + 2)
      // our own estimates: energy follows the macros (fiber counts about 2 kcal a gram)
      if (f.est && !/mirin|msg|flavoring/.test(f.id)) {
        expect(Math.abs(kcal - (p * 4 + (c - fiber) * 4 + fiber * 2 + fat * 9)), f.id).toBeLessThan(Math.max(25, kcal * 0.2))
      }
    }
  })

  it('finds foods by name in the fix-the-match search', () => {
    expect(searchFoods('butter')[0].food.id).toMatch(/^butter/)
    expect(searchFoods('chicken thigh').map((h) => h.food.id)).toContain('chicken-thigh')
    expect(searchFoods('gochu').map((h) => h.food.id)).toContain('gochujang')
  })
})

describe('name keys', () => {
  it('lowercases, singularises and drops prep and size words', () => {
    expect(nameKey('3 Large Eggs, beaten').key).toBe('3 egg')
    expect(nameKey('large eggs')).toEqual({ key: 'egg', size: 'large' })
    expect(nameKey('Boneless, Skinless Chicken Thighs').key).toBe('boneless skinless chicken thigh')
    expect(nameKey('finely chopped fresh cilantro').key).toBe('fresh cilantro')
    expect(nameKey('Jalapeños').key).toBe('jalapeno')
    expect(nameKey('red chillies').key).toBe('red chili')
    expect(nameKey('bay leaves').key).toBe('bay leaf')
  })
})

describe('matching ingredients', () => {
  it.each([
    ['2 1/4 cups all-purpose flour', 'flour'],
    ['1 cup (2 sticks) unsalted butter, softened', 'butter-unsalted'],
    ['1/2 cup butter, melted', 'butter'],
    ['3 large eggs', 'egg'],
    ['2 egg yolks', 'egg-yolk'],
    ['3/4 cup packed light brown sugar', 'sugar-brown'],
    ['1 cup powdered sugar', 'sugar-powdered'],
    ['2 cups semi-sweet chocolate morsels', 'chocolate-chips'],
    ['1 1/2 lb boneless, skinless chicken thighs', 'chicken-thigh'],
    ['2 lbs chicken thighs, boneless', 'chicken-thigh'],
    ['6 bone-in, skin-on chicken thighs', 'chicken-thigh-bonein'],
    ['2 lb ground beef (85/15)', 'beef-ground'],
    ['1 lb 93% lean ground turkey', 'turkey-ground'],
    ['1 (15 oz) can kidney beans, drained and rinsed', 'kidney-beans'],
    ['1 (28 oz) can crushed tomatoes', 'tomatoes-canned'],
    ['1 (14.5 oz) can diced tomatoes', 'tomatoes-canned'],
    ['2 Roma tomatoes, diced', 'tomato-roma'],
    ['1 tbsp chili powder', 'chili-powder'],
    ['2 tsp ground cumin', 'cumin'],
    ['1/2 tsp crushed red pepper', 'cayenne'],
    ['1 red pepper, diced', 'bell-pepper-red'],
    ['1/2 tsp freshly ground black pepper', 'black-pepper'],
    ['2 green peppers, sliced', 'bell-pepper-green'],
    ['2 peppers, sliced', 'bell-pepper-red'],
    ['4 cloves garlic, minced', 'garlic'],
    ['3 garlic cloves', 'garlic'],
    ['3 whole cloves', 'cloves'],
    ['1 tsp kosher salt', 'salt-kosher'],
    ['1/4 tsp salt', 'salt'],
    ['2 cups chicken broth', 'chicken-broth'],
    ['1 cup low-sodium beef stock', 'beef-broth'],
    ['2 tbsp extra-virgin olive oil', 'olive-oil'],
    ['1 tbsp toasted sesame oil', 'sesame-oil'],
    ['1 cup shredded sharp cheddar cheese', 'cheddar'],
    ['1/2 cup freshly grated Parmesan', 'parmesan'],
    ['1 cup unsweetened almond milk', 'almond-milk'],
    ['1 cup whole milk', 'milk'],
    ['1/2 cup heavy whipping cream', 'heavy-cream'],
    ['1/2 cup sour cream', 'sour-cream'],
    ['1 (13.5 oz) can full-fat coconut milk', 'coconut-milk'],
    ['2 cups cooked white rice', 'rice-cooked'],
    ['1 cup long-grain white rice', 'rice'],
    ['12 oz spaghetti', 'pasta'],
    ['Juice of 1 lemon', 'lemon-juice'],
    ['Zest of 2 limes', 'lime-zest'],
    ['1 medium yellow onion, diced', 'onion'],
    ['2 scallions, sliced', 'green-onion'],
    ['1 bunch cilantro, chopped', 'cilantro'],
    ['2 tbsp fresh parsley', 'parsley'],
    ['1 tsp dried thyme', 'thyme-dried'],
    ['4 sprigs fresh thyme', 'thyme'],
    ['2 bay leaves', 'bay-leaf'],
    ['1 tbsp Dijon mustard', 'mustard'],
    ['2 tbsp honey', 'honey'],
    ['1 tbsp soy sauce', 'soy-sauce'],
    ['1 avocado, diced', 'avocado'],
    ['8 corn tortillas', 'tortilla-corn'],
    ['1 tbsp gochujang', 'gochujang'],
  ])('%s -> %s', (line, id) => {
    expect(food(line)).toBe(id)
  })

  it('calls a match with another food in front a guess', () => {
    const m = matchIngredient(ing('1 cup cashew cream'), db)
    expect(m.food?.id).toBe('heavy-cream')
    expect(m.loose).toBe(true)
  })

  it('leaves what it does not know unmatched', () => {
    expect(food('2 tbsp za-za-zing sauce xyz')).toBeNull()
  })

  it('uses the cook’s remembered match first', () => {
    const i = ing('1 cup mystery stock')
    expect(matchIngredient(i, db, { 'mystery stock': 'beef-broth' }).food?.id).toBe('beef-broth')
  })
})

describe('grams', () => {
  it.each([
    ['1 cup all-purpose flour', 125],
    ['2 1/4 cups all-purpose flour (280 g)', 280],
    ['2 sticks butter', 227],
    ['1 cup butter', 227],
    ['1 tbsp olive oil', 14],
    ['3 large eggs', 150],
    ['2 eggs', 100],
    ['4 cloves garlic', 12],
    ['1 medium onion', 110],
    ['1 large carrot', 72],
    ['1/2 tsp salt', 3],
    ['1 tsp kosher salt', 3],
    ['4 (6 oz) salmon fillets', 680],
    ['2 (6-ounce) salmon fillets', 340],
    ['4 small chicken breasts (about 1 1/2 lb)', 680],
    ['2 medium eggplants (about 1 lb each)', 907],
    ['1 (28 oz) can crushed tomatoes', 794],
    ['1 (15 oz) can black beans, drained and rinsed', 255],
    ['1 can black beans', 255],
    ['Juice of 1 lemon', 47],
    ['2 lb bone-in, skin-on chicken thighs', 717],
    ['1 lb boneless skinless chicken thighs', 454],
    ['1 pint cherry tomatoes', 298],
    ['2-3 cloves garlic', 8],
    ['1 inch piece fresh ginger', 10],
    ['Pinch of salt', 0],
  ])('%s -> %d g', (line, grams) => {
    expect(g(line)).toBeCloseTo(grams, -0.5)
  })

  it('has no amount for "salt to taste"', () => {
    const i = ing('Salt and pepper to taste')
    const m = matchIngredient(i, db)
    expect(m.food?.id).toBe('salt')
    expect(gramsFor(i, m.food!)).toBeNull()
  })

  it('reads sizes in a note: each, about, per container', () => {
    expect(noteSize('6 oz')).toMatchObject({ each: false, about: false })
    expect(noteSize('about 1 1/2 lb')?.grams).toBeCloseTo(680.4, 0)
    expect(noteSize('about 1 lb each')).toMatchObject({ each: true, about: true })
    expect(noteSize('15-ounce, drained and rinsed')?.grams).toBeCloseTo(425.2, 0)
    expect(noteSize('400g')?.grams).toBe(400)
    expect(noteSize('cut into wedges')).toBeNull()
  })
})

describe('prices', () => {
  it('turns a price per pound, piece, dozen or gallon into dollars a gram', () => {
    const butter = db.byId.get('butter')!
    const egg = db.byId.get('egg')!
    const milk = db.byId.get('milk')!
    expect(perGram([4.54, 'lb'], butter)).toBeCloseTo(0.01, 3)
    expect(gramsPerPriceUnit('dozen', egg)).toBe(600)
    expect(perGram([3.84, 'gal'], milk)! * 244).toBeCloseTo(0.24, 1)
  })

  it('uses the cook’s own price over the typical one', () => {
    const r = recipe('Butter toast', 1, ['1 lb butter'])
    const typical = computeNutrition(r, prefs).cost!
    const mine = computeNutrition(r, { ...prefs, prices: { butter: [10, 'lb'] } }).cost!
    expect(typical).toBeCloseTo(4.8, 1)
    expect(mine).toBeCloseTo(10, 1)
  })
})

describe('whole recipes', () => {
  const cookies = recipe('Chocolate chip cookies', 60, [
    '2 1/4 cups all-purpose flour',
    '1 teaspoon baking soda',
    '1 teaspoon salt',
    '1 cup (2 sticks) butter, softened',
    '3/4 cup granulated sugar',
    '3/4 cup packed brown sugar',
    '1 teaspoon vanilla extract',
    '2 large eggs',
    '2 cups (12-oz. pkg.) semi-sweet chocolate morsels',
    '1 cup chopped nuts',
  ])

  const chili = recipe('Beef and bean chili', 8, [
    '1 tbsp olive oil',
    '2 lb ground beef (85/15)',
    '1 large onion, diced',
    '1 green bell pepper, diced',
    '4 cloves garlic, minced',
    '3 tbsp chili powder',
    '2 tsp ground cumin',
    '1 tsp dried oregano',
    '1 tsp smoked paprika',
    '1/2 tsp cayenne pepper',
    '2 tsp kosher salt',
    '1 tsp black pepper',
    '1 (28 oz) can crushed tomatoes',
    '1 (15 oz) can tomato sauce',
    '1 (6 oz) can tomato paste',
    '2 (15 oz) cans kidney beans, drained and rinsed',
    '1 cup beef broth',
    'Shredded cheddar, sour cream and sliced green onions, for serving',
  ])

  const thighs = recipe('Honey mustard chicken thighs', 4, [
    '8 bone-in, skin-on chicken thighs (about 3 lb)',
    '2 tbsp olive oil',
    '1 tsp garlic powder',
    '1 tsp smoked paprika',
    '1/2 tsp dried thyme',
    '1 1/2 tsp kosher salt',
    '1/2 tsp freshly ground black pepper',
    '3 tbsp honey',
    '2 tbsp Dijon mustard',
    'Juice of 1 lemon',
  ])

  it('adds up cookies like the bag says (about 110 kcal each)', () => {
    const c = computeNutrition(cookies, prefs)
    expect(c.per.calories).toBeGreaterThan(95)
    expect(c.per.calories).toBeLessThan(120)
    // "chopped nuts" is the one best guess (walnuts? pecans?)
    expect(needsLook(c)).toEqual({ miss: 0, guess: 1 })
    expect(c.lines.find((l) => l.s === 'guess')?.f).toBe('peanuts')
    expect(c.cost! / 60).toBeLessThan(0.3)
  })

  it('adds up a pot of chili', () => {
    const c = computeNutrition(chili, prefs)
    // 2 lb of 85% beef, two cans of beans and the tomatoes, for 8
    expect(c.per.calories).toBeGreaterThan(330)
    expect(c.per.calories).toBeLessThan(430)
    expect(c.per.protein).toBeGreaterThan(25)
    expect(c.per.sodium).toBeGreaterThan(500)
    expect(c.lines.filter((l) => l.s === 'miss')).toEqual([])
    expect(c.lines.at(-1)?.s).toBe('none')
    expect(c.cost! / 8).toBeGreaterThan(1)
    expect(c.cost! / 8).toBeLessThan(3.5)
  })

  it('counts bone-in thighs without the bone, and the lemon as its juice', () => {
    const lines = workLines(thighs, prefs)
    const chicken = lines[0]
    expect(chicken.f).toBe('chicken-thigh-bonein')
    // 3 lb as bought; about a fifth is bone
    expect(chicken.g).toBeCloseTo(1361 * 0.79, -1)
    expect(lines.at(-1)?.f).toBe('lemon-juice')
    const c = computeNutrition(thighs, prefs)
    expect(c.per.calories).toBeGreaterThan(650)
    expect(c.per.calories).toBeLessThan(850)
  })

  it('scales the cook’s typed values with the amount, and leaves out a skipped line', () => {
    const r = recipe('Protein oats', 1, ['2 scoops vanilla protein blend', '1 cup rolled oats'])
    const key = nameKey('vanilla protein blend').key
    const withFix = { ...r, nutritionCalc: { ...computeNutrition(r, prefs), fixes: { [key]: { k: 'own' as const, n: [120, 24, 3, 1, 0, 1, 50] as [number, number, number, number, number, number, number], q: 1, u: 'scoop' } } } }
    const c = computeNutrition(withFix, prefs)
    expect(c.lines[0].s).toBe('own')
    expect(c.lines[0].n?.[0]).toBe(240)
    const skipped = computeNutrition({ ...r, nutritionCalc: { ...c, fixes: { [key]: { k: 'skip' } } } }, prefs)
    expect(skipped.per.calories).toBe(Math.round(81 * 3.79))
  })

  it('counts a tenth of the frying oil and none of the salt for the pasta water', () => {
    const r = recipe('Fries', 4, ['2 lb russet potatoes', '6 cups vegetable oil, for frying', '2 tbsp kosher salt, for the cooking water'])
    const [, oil, salt] = workLines(r, prefs)
    expect(oil.g).toBeCloseTo(6 * 240 * 0.91 * 0.1, -1)
    expect(salt.n?.[6]).toBe(0)
  })

  it('splits "egg yolks plus 2 whole eggs" into two lines', () => {
    const lines = workLines(recipe('Carbonara', 4, ['4 large egg yolks plus 2 whole eggs, room temperature']), prefs)
    expect(lines.map((l) => [l.f, l.g])).toEqual([['egg-yolk', 68], ['egg', 100]])
  })

  it('matches every line of the sample recipes, within a fair way of their own figures', () => {
    const seed = buildSeed(defaultSettings)
    let lines = 0
    let matched = 0
    for (const r of Object.values(seed.recipes)) {
      const c = computeNutrition(r, prefs)
      for (const l of c.lines) {
        if (l.s === 'none') continue
        lines++
        if (l.s === 'ok' || l.s === 'own' || l.s === 'est') matched++
      }
      const given = r.nutrition!.calories!
      expect(Math.abs(c.per.calories! - given) / given, r.title).toBeLessThan(0.25)
    }
    expect(matched / lines).toBeGreaterThan(0.97)
  })
})

describe('the cache', () => {
  it('holds while the inputs are the same, and not after an edit', () => {
    const r = recipe('Toast', 2, ['2 slices white bread', '1 tbsp butter'])
    const c = computeNutrition(r, prefs)
    const cached = { ...r, nutritionCalc: c }
    expect(isFresh(cached, prefs)).toBe(true)
    expect(isFresh({ ...cached, servings: 3 }, prefs)).toBe(false)
    expect(isFresh({ ...cached, ingredients: [...cached.ingredients, ing('1 tbsp jam')] }, prefs)).toBe(false)
    // a new price for one of its foods changes the cost; one for a food it doesn't use changes nothing
    expect(isFresh(cached, { ...prefs, prices: { butter: [9, 'lb'] } })).toBe(false)
    expect(isFresh(cached, { ...prefs, prices: { salmon: [14, 'lb'] } })).toBe(true)
    expect(isFresh(cached, { ...prefs, foods: { 'white bread': 'bread-french' } })).toBe(false)
    // one worked out by a newer app is kept
    expect(isFresh({ ...cached, nutritionCalc: { ...c, v: c.v + 1 } }, prefs)).toBe(true)
    expect(inputsHash(cached, prefs)).toBe(c.hash)
  })

  it('prefers the worked-out numbers to the source’s own, and falls back to them', () => {
    const r = recipe('Toast', 2, ['2 slices white bread', '1 tbsp butter'])
    const c = computeNutrition(r, prefs)
    expect(perServing({ ...r, nutritionCalc: c, nutrition: { calories: 999 } })?.from).toBe('ingredients')
    expect(perServing({ ...r, nutrition: { calories: 999 } })).toMatchObject({ from: 'recipe', per: { calories: 999 } })
    expect(perServing(r)).toBeNull()
  })
})

describe('the eaten log', () => {
  it('guesses the meal from the time of day', () => {
    const at = (h: number) => new Date(2026, 11, 24, h, 0).getTime()
    expect(mealAt(at(8))).toBe('breakfast')
    expect(mealAt(at(12))).toBe('lunch')
    expect(mealAt(at(16))).toBe('snack')
    expect(mealAt(at(19))).toBe('dinner')
  })

  it('exports entries and recipes as CSV', () => {
    const e = { id: 'e1', at: new Date(2026, 11, 24, 19, 5).getTime(), day: '2026-12-24', meal: 'dinner' as const, recipeId: 'r', title: 'Chili, the good one', servings: 1.5, per: { calories: 400, protein: 30, carbs: 20, fat: 18, fiber: 6, sugar: 5, sodium: 700 }, from: 'ingredients' as const }
    expect(entryTotals(e).calories).toBe(600)
    const csv = eatenCsv([e]).split('\n')
    expect(csv[0]).toMatch(/^date,time,meal,recipe,servings,calories_kcal/)
    expect(csv[1]).toBe('2026-12-24,19:05,dinner,"Chili, the good one",1.5,600,45,30,27,9,7.5,1050,ingredients')
    const seed = Object.values(buildSeed(defaultSettings).recipes)
    expect(nutritionCsv(seed).split('\n').length).toBe(seed.length + 2)
  })
})

describe('serving words', () => {
  it('says what one serving is called', async () => {
    const { servingWord, aServing } = await import('./format')
    expect(servingWord({ servingsLabel: 'cookies' }, 1)).toBe('cookie')
    expect(servingWord({ servingsLabel: 'patties' }, 1)).toBe('patty')
    expect(servingWord({ servingsLabel: 'slices' }, 1)).toBe('slice')
    expect(servingWord({ servingsLabel: 'sandwiches' }, 1)).toBe('sandwich')
    expect(servingWord({ servingsLabel: 'cookies' }, 3)).toBe('cookies')
    expect(servingWord({}, 1)).toBe('serving')
    expect(aServing({ servingsLabel: 'egg rolls' })).toBe('an egg roll')
  })
})

describe('nutrition in shares', () => {
  it('travels with a shared recipe, without the sender’s costs', async () => {
    const { recipeSnapshot } = await import('../cloud/social/model')
    const r = recipe('Toast', 2, ['2 slices white bread', '1 tbsp butter'])
    const calc = computeNutrition(r, { ...prefs, prices: { butter: [9, 'lb'] } })
    const snap = recipeSnapshot({ ...r, nutritionCalc: calc })
    expect(snap.nutritionCalc?.per).toEqual(calc.per)
    expect(snap.nutritionCalc?.cost).toBeNull()
    expect(snap.nutritionCalc?.lines.every((l) => l.c === undefined)).toBe(true)
    expect(perServing({ ...snap, servings: 2 })?.per.calories).toBe(calc.per.calories)
  })
})
