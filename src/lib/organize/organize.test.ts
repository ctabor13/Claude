import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Collection, Recipe } from '../../types'
import { parseIngredient } from '../parse'
import { signalsOf } from './signals'
import { nameScore, readName, VETO } from './concepts'
import { bestGuess, contextOf, fitsFor, SURE } from './score'
import { categoryOf, suggestOffline } from './offline'
import { fixtureCollections, fixtureLibrary } from './fixtures'
import { BATCH, cookbookList, organizeWithClaude, summary, validate } from './claude'
import { organize } from './run'

let n = 0
function recipe(title: string, lines: string[], extra: Partial<Recipe> = {}): Recipe {
  const id = extra.id ?? `t${n++}`
  return {
    id,
    title,
    servings: 4,
    ingredients: lines.map((l, i) => ({ ...parseIngredient(l), id: `${id}_${i}` })),
    steps: [],
    tags: [],
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

function shelf(names: string[]): Record<string, Collection> {
  return Object.fromEntries(names.map((name, i) => [`c${i}`, { id: `c${i}`, name, color: '#9d7fff', order: i, createdAt: 0 }]))
}

const byId = (list: Recipe[]) => Object.fromEntries(list.map((r) => [r.id, r]))

describe('reading a recipe', () => {
  it('tells meat from what only sounds like it', () => {
    expect(signalsOf(recipe('Chickpea curry', ['2 cans chickpeas', '1 eggplant', '1 cup coconut milk'])).meat).toBe(false)
    expect(signalsOf(recipe('Goat cheese tart', ['4 oz goat cheese', '1 sheet puff pastry'])).meat).toBe(false)
    expect(signalsOf(recipe('Oyster mushroom tacos', ['8 oz oyster mushrooms', '8 tortillas'])).animalDerived).toBe(false)
    const soup = signalsOf(recipe('Minestrone', ['6 cups chicken stock', '1 can white beans', '1 cup small pasta']))
    expect(soup.meat).toBe(false)
    expect(soup.animalDerived).toBe(true)
    expect(soup.proteins.has('chicken')).toBe(false)
    expect(signalsOf(recipe('Minestrone', ['6 cups vegetable or chicken stock'])).animalDerived).toBe(false)
    const curry = signalsOf(recipe('Green curry', ['1 lb chicken thighs', '2 tbsp fish sauce']))
    expect(curry.proteins.has('chicken')).toBe(true)
    expect(curry.animalDerived).toBe(true)
  })

  it('tells dairy from nut butters and plant milks', () => {
    expect(signalsOf(recipe('Satay noodles', ['1/2 cup peanut butter', '1 can coconut milk'])).dairy).toBe(false)
    expect(signalsOf(recipe('Butter beans on toast', ['1 can butter beans'])).dairy).toBe(false)
    expect(signalsOf(recipe('Mac and cheese', ['2 cups cheddar', '2 cups milk'])).dairy).toBe(true)
  })

  it('knows a sweet bake from a savoury dish with a pinch of sugar', () => {
    const cookies = signalsOf(recipe('Oat cookies', ['1 cup flour', '3/4 cup sugar', '1 egg', '1 tsp baking soda']))
    expect(cookies.sweet).toBe(true)
    expect(cookies.main).toBe(false)
    const shakshuka = signalsOf(recipe('Shakshuka', ['5 eggs', '1 can tomatoes', '1/2 teaspoon sugar'], { course: 'breakfast' }))
    expect(shakshuka.sweet).toBe(false)
    expect(signalsOf(recipe('Chicken pot pie', ['1 lb chicken', '1 sheet pie crust', '2 tbsp flour'])).sweet).toBe(false)
  })

  it('reads the course and cuisine from the title and ingredients when they are not given', () => {
    expect(signalsOf(recipe('Strawberry smoothie', ['1 cup strawberries', '1 cup milk'])).course).toBe('drink')
    expect(signalsOf(recipe('Blueberry pancakes', ['1 cup flour'])).course).toBe('breakfast')
    expect(signalsOf(recipe('Spicy noodles', ['2 tbsp gochujang', '8 oz noodles'])).guessedCuisine).toBe('korean')
    expect(signalsOf(recipe('Weeknight bowls', [], { cuisine: 'Tex-Mex' })).cuisine).toBe('mexican')
  })
})

describe('reading a cookbook name', () => {
  it('maps names onto concepts with a synonym map', () => {
    const ids = (name: string) => readName(name).kinds.flat().map((c) => c.id)
    expect(ids('Weeknight')).toEqual(['weeknight'])
    expect(ids('Quick & easy weeknights')).toEqual(['weeknight'])
    expect(ids('Comfort food')).toEqual(['comfort'])
    expect(ids('Sweet things')).toEqual(['sweet'])
    expect(ids('Breakfast & brunch')).toEqual(['breakfast'])
    expect(ids('Soups & stews')).toEqual(['soup'])
    expect(ids('Date night')).toEqual(['datenight'])
    expect(ids('Healthy weeknight dinners').sort()).toEqual(['healthy', 'mains', 'weeknight'])
    expect(ids('Italian')).toEqual(['cuisine:italian'])
    expect(readName("Mum's classics").opaque).toBe(true)
    expect(readName('Tacos').kinds[0][0].kind).toBe('words')
  })

  it('vetoes what a name rules out, takes the best within a kind and the weakest across kinds', () => {
    const chicken = signalsOf(recipe('Chicken stir-fry', ['1 lb chicken breast', '1 head broccoli'], { totalMinutes: 20, course: 'dinner' }))
    const tofu = signalsOf(recipe('Tofu stir-fry', ['14 oz tofu', '1 head broccoli'], { totalMinutes: 25, course: 'dinner', cuisine: 'Chinese' }))
    expect(nameScore(chicken, readName('Vegetarian'))).toBe(VETO)
    expect(nameScore(tofu, readName('Chicken'))).toBe(VETO)
    expect(nameScore(tofu, readName('Italian'))).toBe(VETO)
    expect(nameScore(tofu, readName('Asian'))).toBe(1)
    const soup = signalsOf(recipe('Lentil soup', ['1 cup lentils']))
    expect(nameScore(soup, readName('Soups & salads'))).toBe(1)
    const slowStew = signalsOf(recipe('Beef stew', ['2 lb beef chuck'], { totalMinutes: 180, course: 'dinner' }))
    expect(nameScore(slowStew, readName('Quick soups'))).toBe(VETO)
    expect(nameScore(chicken, readName('Healthy weeknight'))).toBeLessThanOrEqual(nameScore(chicken, readName('Weeknight'))!)
  })

  it('weeknight means a quick dinner: total time 35 minutes or less', () => {
    const fast = signalsOf(recipe('Garlic shrimp', ['1 lb shrimp'], { totalMinutes: 20, course: 'dinner' }))
    const slow = signalsOf(recipe('Braised short ribs', ['3 lb short ribs'], { totalMinutes: 210, course: 'dinner' }))
    const latte = signalsOf(recipe('Iced latte', ['1 cup milk'], { totalMinutes: 5, course: 'drink' }))
    expect(nameScore(fast, readName('Weeknight'))).toBeGreaterThanOrEqual(0.9)
    expect(nameScore(slow, readName('Weeknight'))).toBe(VETO)
    expect(nameScore(latte, readName('Weeknight'))).toBeLessThan(0.2)
  })
})

describe('fitting a recipe to cookbooks', () => {
  it('learns what an opaque cookbook means from what is in it', () => {
    const cols = shelf(["Nonna's table", 'Weeknight'])
    const pastas = [
      recipe('Spaghetti all’amatriciana', ['1 lb spaghetti', '4 oz guanciale', '1 can tomatoes', 'pecorino'], { collectionIds: ['c0'], cuisine: 'Italian' }),
      recipe('Penne alla vodka', ['1 lb penne', '1/2 cup vodka', '1 cup cream', 'parmesan'], { collectionIds: ['c0'], cuisine: 'Italian' }),
      recipe('Lasagne verdi', ['12 lasagne sheets', '1 lb ragu', 'parmesan', 'bechamel'], { collectionIds: ['c0'], cuisine: 'Italian' }),
    ]
    const target = recipe('Rigatoni with sausage ragu', ['1 lb rigatoni', '1 lb Italian sausage', '1 can tomatoes', 'parmesan'], { cuisine: 'Italian', totalMinutes: 70 })
    const recipes = byId([...pastas, target])
    const fits = fitsFor(target, contextOf(recipes, cols))
    expect(fits[0].collectionId).toBe('c0')
    expect(fits[0].name).toBeNull()
    expect(fits[0].learned).toBeGreaterThan(0.3)
  })

  it('never suggests a cookbook the recipe is already in, or one that rules it out', () => {
    const cols = shelf(['Weeknight', 'Vegetarian'])
    const r = recipe('Chicken tacos', ['1 lb chicken thighs', '8 tortillas'], { totalMinutes: 25, course: 'dinner', collectionIds: ['c0'] })
    const fits = fitsFor(r, contextOf(byId([r]), cols))
    expect(fits.map((f) => f.collectionId)).toEqual([])
  })

  it('bestGuess always answers while some cookbook could take the recipe', () => {
    const cols = shelf(['Date night', 'Vegetarian'])
    const r = recipe('Chicken nuggets', ['1 lb chicken breast', '1 cup panko'], { course: 'snack' })
    expect(bestGuess(r, byId([r]), cols)?.collectionId).toBe('c0')
    expect(bestGuess(r, byId([r]), shelf(['Vegetarian']))).toBeNull()
    expect(bestGuess(r, byId([r]), {})).toBeNull()
  })
})

describe('suggestions for a whole library', () => {
  it('gives every recipe at least one pre-selected cookbook, at most two', () => {
    const lib = fixtureLibrary()
    const ids = Object.keys(lib.recipes)
    const s = suggestOffline(ids, lib.recipes, lib.collections)
    for (const id of ids) {
      expect(s.plans[id].picks.length).toBeGreaterThanOrEqual(1)
      expect(s.plans[id].picks.length).toBeLessThanOrEqual(2)
      for (const p of s.plans[id].picks) if (!p.id.startsWith('new:')) expect(lib.collections[p.id]).toBeTruthy()
    }
  })

  it('marks weak matches as best guesses, and proposes a new cookbook for a group nothing fits', () => {
    const cols = shelf(['Weeknight', 'Date night'])
    const drinks = [
      recipe('Strawberry smoothie', ['1 cup strawberries', '1 banana', '1 cup yogurt'], { course: 'drink', totalMinutes: 5 }),
      recipe('Iced matcha latte', ['1 tsp matcha', '1 cup oat milk'], { course: 'drink', totalMinutes: 5 }),
      recipe('Fresh lemonade', ['6 lemons', '1 cup sugar', '6 cups water'], { course: 'drink', totalMinutes: 10 }),
    ]
    const dinner = recipe('Garlic butter steak bites', ['1 lb sirloin', '4 tbsp butter'], { course: 'dinner', totalMinutes: 20 })
    const s = suggestOffline([...drinks, dinner].map((r) => r.id), byId([...drinks, dinner]), cols)
    expect(s.ideas).toHaveLength(1)
    expect(s.ideas[0].name).toBe('Drinks')
    expect(s.ideas[0].recipeIds.sort()).toEqual(drinks.map((r) => r.id).sort())
    for (const d of drinks) expect(s.plans[d.id].picks[0].id).toBe('new:drinks')
    expect(s.plans[dinner.id].picks.map((p) => p.id)).toEqual(['c0', 'c1'])
    expect(s.plans[dinner.id].guess).toBe(false)
  })

  it('starts cookbooks named after the kinds of dish when there are none at all', () => {
    const list = [
      recipe('Tomato soup', ['2 lb tomatoes'], { course: 'lunch' }),
      recipe('Chicken soup', ['1 lb chicken', '8 cups chicken stock']),
      recipe('Fudge brownies', ['1 cup flour', '1 cup sugar', '8 oz chocolate', '3 eggs'], { course: 'dessert' }),
      recipe('Roast chicken', ['1 whole chicken'], { course: 'dinner' }),
    ]
    const s = suggestOffline(list.map((r) => r.id), byId(list), {})
    expect(s.ideas.map((i) => i.name).sort()).toEqual(['Baking', 'Mains', 'Soups & stews'])
    for (const r of list) expect(s.plans[r.id].picks[0].id.startsWith('new:')).toBe(true)
  })

  it('does not propose a cookbook the shelf already has', () => {
    const cols = shelf(['Drinks'])
    const r = recipe('Mint lemonade', ['6 lemons', '1 cup sugar'], { course: 'drink' })
    const s = suggestOffline([r.id], byId([r]), cols)
    expect(s.ideas).toEqual([])
    expect(s.plans[r.id].picks[0]).toMatchObject({ id: 'c0' })
    expect(s.plans[r.id].picks[0].confidence).toBeGreaterThanOrEqual(SURE)
  })

  it('names new cookbooks after the dish', () => {
    expect(categoryOf(signalsOf(recipe('Beef chili', ['2 lb beef'])))).toBe('soups')
    expect(categoryOf(signalsOf(recipe('Greek salad', ['1 cucumber'])))).toBe('salads')
    expect(categoryOf(signalsOf(recipe('Sourdough loaf', ['500 g bread flour', '1 tsp yeast'], { course: 'side' })))).toBe('sides')
    expect(categoryOf(signalsOf(recipe('Banana bread', ['2 cups flour', '1 cup sugar', '1 tsp baking soda'])))).toBe('baking')
  })
})

// ---------------------------------------------------------------------------------------------------------------
// Claude
// ---------------------------------------------------------------------------------------------------------------

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
}
function message(answer: unknown) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: JSON.stringify(answer) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('organizing with Claude', () => {
  it('sends compact summaries and the cookbooks with examples', () => {
    const lib = fixtureLibrary((k) => k === 'shakshuka' || k === 'overnight-oats')
    const r = lib.recipes['r_chicken-tikka-masala']
    const s = summary(r, 'r1', () => null)
    expect(s).toMatchObject({ id: 'r1', title: 'Chicken Tikka Masala', cuisine: 'Indian', course: 'dinner', minutes: 60 })
    expect(s.ingredients).toHaveLength(8)
    expect(JSON.stringify(s).length).toBeLessThan(600)
    const books = cookbookList(Object.values(fixtureCollections()), Object.values(lib.recipes))
    expect(books.find((b) => b.name === 'Brunch')?.examples.sort()).toEqual(['Berry Overnight Oats', 'Shakshuka'])
  })

  it('keeps only real ids from the answer', () => {
    const rkey = new Map([
      ['r1', 'rA'],
      ['r2', 'rB'],
    ])
    const idOf = new Map([
      ['c1', 'cX'],
      ['c2', 'cY'],
    ])
    const cols = [{ id: 'cX', name: 'Weeknight', color: '#fff', order: 0, createdAt: 0 }, { id: 'cY', name: 'Brunch', color: '#fff', order: 1, createdAt: 0 }]
    const out = validate(
      {
        assignments: [
          { recipe: 'r1', cookbooks: [{ id: 'c1', confidence: 'high' }, { id: 'c9', confidence: 'high' }, { id: 'c1', confidence: 'low' }, { id: 'c2', confidence: 'low' }] },
          { recipe: 'r7', cookbooks: [{ id: 'c1', confidence: 'high' }] },
        ],
        newCookbooks: [
          { name: 'Soups & stews', icon: 'Soup', recipes: ['r2', 'r9'] },
          { name: 'brunch', icon: 'Sun', recipes: ['r2'] },
        ],
      },
      rkey,
      idOf,
      cols,
    )
    expect(out.assignments).toEqual({
      rA: [
        { id: 'cX', confidence: 0.9 },
        { id: 'cY', confidence: 0.4 },
      ],
      rB: [{ id: 'cY', confidence: 0.7 }],
    })
    expect(out.ideas).toEqual([{ name: 'Soups & stews', icon: 'Soup', recipeIds: ['rB'] }])
  })

  it('asks in batches of about 60 with the model the app uses at low effort, and merges the answers', async () => {
    const lib = fixtureLibrary()
    const ids = Object.keys(lib.recipes)
    const many: Record<string, Recipe> = { ...lib.recipes }
    for (let i = 0; i < 80; i++) many[`x${i}`] = { ...lib.recipes[ids[i % ids.length]], id: `x${i}` }
    const all = Object.keys(many)
    const bodies: { model: string; output_config: { effort: string }; messages: { content: string }[] }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body))
        bodies.push(body)
        const lines = String(body.messages[0].content).split('\n').filter((l) => l.startsWith('{"id":"r'))
        return reply(message({ assignments: lines.map((l) => ({ recipe: JSON.parse(l).id, cookbooks: [{ id: 'c1', confidence: 'high' }] })), newCookbooks: [] }))
      }),
    )
    const progress: number[] = []
    const out = await organize({ ids: all, recipes: many, collections: lib.collections, apiKey: 'sk-ant-test', onProgress: (d) => progress.push(d) })
    expect(bodies).toHaveLength(Math.ceil(all.length / BATCH))
    expect(bodies[0].model).toBe('claude-opus-5-5')
    expect(bodies[0].output_config.effort).toBe('low')
    expect(progress[progress.length - 1]).toBe(all.length)
    expect(out.source).toBe('claude')
    for (const id of all) expect(out.plans[id].picks[0].id).toBe('c_weeknight')
  })

  it('falls back to the device when the key is refused, and says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply({ type: 'error', error: { type: 'authentication_error', message: 'bad key' } }, 401)))
    const lib = fixtureLibrary()
    const out = await organize({ ids: Object.keys(lib.recipes), recipes: lib.recipes, collections: lib.collections, apiKey: 'sk-ant-bad' })
    expect(out.source).toBe('device')
    expect(out.note).toMatch(/not accepted/)
    for (const p of Object.values(out.plans)) expect(p.picks.length).toBeGreaterThan(0)
  })

  it('stands in for recipes Claude left out, so every one still gets a cookbook', async () => {
    const lib = fixtureLibrary()
    const ids = Object.keys(lib.recipes).slice(0, 6)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply(message({ assignments: [{ recipe: 'r1', cookbooks: [{ id: 'c4', confidence: 'low' }] }], newCookbooks: [{ name: 'Eggs', icon: 'Egg', recipes: ['r2', 'r3', 'r4'] }] })),
      ),
    )
    const out = await organize({ ids, recipes: lib.recipes, collections: lib.collections, apiKey: 'sk-ant-test' })
    expect(out.plans[ids[0]]).toMatchObject({ guess: true, picks: [{ id: 'c_sweet' }] })
    expect(out.ideas.map((i) => i.name)).toContain('Eggs')
    expect(out.plans[ids[1]].picks[0].id).toBe(`new:${out.ideas.find((i) => i.name === 'Eggs')!.key}`)
    for (const id of ids) expect(out.plans[id].picks.length).toBeGreaterThan(0)
    expect(out.note).toMatch(/couldn’t sort 2 recipes/)
  })

  it('without a key it never calls Claude', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const lib = fixtureLibrary()
    const out = await organize({ ids: Object.keys(lib.recipes), recipes: lib.recipes, collections: lib.collections })
    expect(fetch).not.toHaveBeenCalled()
    expect(out.source).toBe('device')
  })

  it('refuses to start without a key', async () => {
    await expect(organizeWithClaude({ apiKey: ' ', ids: [], recipes: {}, collections: {} })).rejects.toThrow('API key')
  })
})
