import { describe, expect, it } from 'vitest'
import type { Data } from '../store/data'
import type { Collection, Recipe } from '../types'
import {
  backupFileName, collectImages, dataUrlToBlob, exportBackup, imageRefs, internImages, mergeData, parseBackup, parseBackupFile,
} from './backup'
import { load, save } from './persist'

function recipe(id: string, patch: Partial<Recipe> = {}): Recipe {
  return {
    id,
    title: 'Recipe ' + id,
    servings: 4,
    ingredients: [{ id: id + '_i0', raw: '2 cups flour', quantity: 2, unit: 'cup', name: 'flour' }],
    steps: [{ id: id + '_s0', text: 'Mix it.' }],
    tags: ['quick'],
    collectionIds: [],
    favorite: false,
    timesCooked: 0,
    createdAt: 1000,
    updatedAt: 1000,
    ...patch,
  }
}

function collection(id: string, name: string, order = 0): Collection {
  return { id, name, color: '#5f9e3d', icon: 'Leaf', order, createdAt: 1 }
}

function data(patch: Partial<Data> = {}): Data {
  return {
    version: 1,
    recipes: {},
    collections: {},
    plan: [],
    groceries: [],
    settings: { theme: 'dark', units: 'metric', haptics: false, keepAwake: true, weekStart: 0 },
    ...patch,
  }
}

const sample = () =>
  data({
    recipes: {
      a: recipe('a', { collectionIds: ['c1'], favorite: true, rating: 4, image: 'cover:shakshuka' }),
      b: recipe('b', { createdAt: 2000, updatedAt: 2500 }),
    },
    collections: { c1: collection('c1', 'Weeknight') },
    plan: [{ id: 'p1', date: '2026-12-04', slot: 'dinner', recipeId: 'a', order: 0 }],
    groceries: [
      { id: 'g1', name: 'flour', quantity: 2, unit: 'cup', aisle: 'pantry', checked: false, sources: [], manual: true, order: 0, createdAt: 1 },
    ],
    settings: { theme: 'dark', units: 'metric', haptics: false, keepAwake: true, weekStart: 0, aiKey: 'sk-secret', corsProxy: 'https://p/?u=' },
  })

describe('exportBackup / parseBackup', () => {
  it('round-trips everything', () => {
    const d = sample()
    const back = parseBackup(exportBackup(d))
    expect(back.recipes).toEqual(d.recipes)
    expect(back.collections).toEqual(d.collections)
    expect(back.plan).toEqual(d.plan)
    expect(back.groceries).toEqual(d.groceries)
    expect(back.settings).toEqual({ theme: 'dark', units: 'metric', haptics: false, keepAwake: true, weekStart: 0, corsProxy: 'https://p/?u=' })
  })

  it('keeps the Animations setting when it is Always on', () => {
    const d = sample()
    d.settings = { ...d.settings, motion: 'full' }
    expect(parseBackup(exportBackup(d)).settings.motion).toBe('full')
    d.settings = { ...d.settings, motion: 'system' }
    expect(parseBackup(exportBackup(d)).settings.motion).toBeUndefined()
  })

  it('keeps favourites and ratings private when they were turned off', () => {
    const d = sample()
    d.settings = { ...d.settings, showFavorites: false, showRatings: false }
    const back = parseBackup(exportBackup(d)).settings
    expect(back.showFavorites).toBe(false)
    expect(back.showRatings).toBe(false)
    d.settings = { ...d.settings, showFavorites: true, showRatings: undefined }
    expect(parseBackup(exportBackup(d)).settings.showFavorites).toBeUndefined()
  })

  it('keeps the moving archive off when it was turned off (on is the default, not stored)', () => {
    const d = sample()
    d.settings = { ...d.settings, movingArchive: false }
    expect(parseBackup(exportBackup(d)).settings.movingArchive).toBe(false)
    d.settings = { ...d.settings, movingArchive: true }
    expect(parseBackup(exportBackup(d)).settings.movingArchive).toBeUndefined()
  })

  it('writes a labelled, pretty file and never includes the AI key', () => {
    const text = exportBackup(sample())
    const json = JSON.parse(text)
    expect(json.app).toBe('mise')
    expect(json.version).toBe(1)
    expect(typeof json.exportedAt).toBe('string')
    expect(json.counts).toEqual({ recipes: 2, cookbooks: 1, plannedMeals: 1, groceries: 1 })
    expect(text).toContain('\n  "recipes"')
    expect(text).not.toContain('sk-secret')
  })

  it('inlines stored photos it is given and keeps other refs', () => {
    const d = data({ recipes: { a: recipe('a', { image: 'img:x1' }), b: recipe('b', { image: 'img:gone' }) } })
    const json = JSON.parse(exportBackup(d, { 'img:x1': 'data:image/jpeg;base64,AAAA' }))
    expect(json.recipes[0].image).toBe('data:image/jpeg;base64,AAAA')
    expect(json.recipes[1].image).toBe('img:gone')
    expect(parseBackupFile(JSON.stringify(json)).missingPhotos).toBe(1)
  })

  it('reports when the file was made', () => {
    const r = parseBackupFile(exportBackup(sample()))
    expect(r.exportedAt).toBeGreaterThan(Date.now() - 60_000)
  })

  it('accepts the raw stored document and arrays or maps', () => {
    const raw = JSON.stringify(sample())
    expect(Object.keys(parseBackup(raw).recipes)).toEqual(['a', 'b'])
    const wrapped = JSON.stringify({ data: { recipes: [recipe('z')] } })
    expect(parseBackup(wrapped).recipes.z.title).toBe('Recipe z')
  })

  it('fills in missing fields and drops unusable records', () => {
    const text = JSON.stringify({
      app: 'mise',
      version: 1,
      recipes: [
        { id: 'r1', title: '  Soup ', ingredients: ['1 onion', { raw: '' }, { name: 'salt' }], steps: ['Boil.', { text: '' }], collectionIds: ['c1', 'nope', 'c1'] },
        { title: '' },
        'junk',
        null,
      ],
      collections: [{ id: 'c1', name: 'Soups' }, { id: 'c2' }],
      plan: [
        { id: 'p1', date: '2026-01-01', slot: 'dinner', recipeId: 'r1' },
        { id: 'p2', date: 'tomorrow', slot: 'dinner', recipeId: 'r1' },
        { id: 'p3', date: '2026-01-01', slot: 'dinner', recipeId: 'missing' },
        { id: 'p4', date: '2026-01-02', slot: 'brunch', recipeId: 'r1' },
        { id: 'p5', date: '2026-01-03', slot: 'lunch', recipeId: null, note: 'Leftovers' },
      ],
      groceries: [{ name: 'eggs', aisle: 'space' }, { quantity: 2 }],
      settings: { theme: 'neon', weekStart: 5, aiKey: 'x' },
    })
    const d = parseBackup(text)
    const r = d.recipes.r1
    expect(r.title).toBe('Soup')
    expect(r.servings).toBe(4)
    expect(r.ingredients.map((i) => i.name)).toEqual(['1 onion', 'salt'])
    expect(r.ingredients.every((i) => i.id)).toBe(true)
    expect(r.steps.map((s) => s.text)).toEqual(['Boil.'])
    expect(r.collectionIds).toEqual(['c1'])
    expect(r.tags).toEqual([])
    expect(r.favorite).toBe(false)
    expect(r.timesCooked).toBe(0)
    expect(Object.keys(d.recipes)).toHaveLength(1)
    expect(Object.keys(d.collections)).toEqual(['c1'])
    expect(d.collections.c1.color).toMatch(/^#/)
    expect(d.plan.map((p) => p.id)).toEqual(['p1', 'p5'])
    expect(d.groceries).toHaveLength(1)
    expect(d.groceries[0].aisle).toBe('other')
    expect(d.groceries[0].manual).toBe(true)
    expect(d.settings).toEqual({ theme: 'system', units: 'original', haptics: true, keepAwake: true, weekStart: 1 })
  })

  it('throws friendly errors', () => {
    expect(() => parseBackup('')).toThrow(/empty/)
    expect(() => parseBackup('{nope')).toThrow(/valid JSON/)
    expect(() => parseBackup('[1,2]')).toThrow(/isn’t an Igloo Eats backup/)
    expect(() => parseBackup('{"app":"paprika","recipes":[]}')).toThrow(/another app \(paprika\)/)
    expect(() => parseBackup('{"app":"mise","version":9,"recipes":[]}')).toThrow(/newer version/)
    expect(() => parseBackup('{"hello":"world"}')).toThrow(/doesn’t look like an Igloo Eats backup/)
    expect(() => parseBackup('{"recipes":[{"title":""}]}')).toThrow(/no recipes/)
  })

  it('allows an empty backup made by Igloo Eats', () => {
    const d = parseBackup(exportBackup(data()))
    expect(d.recipes).toEqual({})
  })

  it('names files by date', () => {
    expect(backupFileName(new Date(2026, 0, 5))).toBe('igloo-eats-backup-2026-01-05.json')
  })
})

describe('mergeData', () => {
  it('unions by id and keeps the newer copy of a recipe', () => {
    const cur = data({ recipes: { a: recipe('a', { title: 'Mine', updatedAt: 5000 }), b: recipe('b', { title: 'Old', updatedAt: 1000 }) } })
    const inc = data({
      recipes: {
        a: recipe('a', { title: 'Theirs (older)', updatedAt: 4000 }),
        b: recipe('b', { title: 'Newer', updatedAt: 2000 }),
        c: recipe('c', { title: 'New' }),
      },
    })
    const m = mergeData(cur, inc)
    expect(m.recipes.a.title).toBe('Mine')
    expect(m.recipes.b.title).toBe('Newer')
    expect(m.recipes.c.title).toBe('New')
  })

  it('keeps the current copy on a tie', () => {
    const cur = data({ recipes: { a: recipe('a', { title: 'Mine' }) } })
    const inc = data({ recipes: { a: recipe('a', { title: 'Theirs' }) } })
    expect(mergeData(cur, inc).recipes.a.title).toBe('Mine')
  })

  it('folds cookbooks with the same name together and remaps recipes', () => {
    const cur = data({ collections: { c1: collection('c1', 'Weeknight', 0), c2: collection('c2', 'Baking', 1) } })
    const inc = data({
      collections: { x9: collection('x9', ' weeknight ', 0), x8: collection('x8', 'Soups', 1) },
      recipes: { r: recipe('r', { collectionIds: ['x9', 'x8', 'ghost'] }) },
    })
    const m = mergeData(cur, inc)
    expect(Object.keys(m.collections).sort()).toEqual(['c1', 'c2', 'x8'])
    expect(m.collections.x8.order).toBe(2)
    expect(m.recipes.r.collectionIds).toEqual(['c1', 'x8'])
  })

  it('adds plan entries and groceries without duplicates, and keeps device settings', () => {
    const cur = data({
      recipes: { a: recipe('a') },
      plan: [{ id: 'p1', date: '2026-12-04', slot: 'dinner', recipeId: 'a', order: 0 }],
      groceries: [{ id: 'g1', name: 'Eggs', quantity: 6, unit: null, aisle: 'dairy', checked: false, sources: [], manual: true, order: 0, createdAt: 1 }],
    })
    const inc = data({
      recipes: { b: recipe('b') },
      plan: [
        { id: 'p1', date: '2026-12-09', slot: 'lunch', recipeId: 'a', order: 0 },
        { id: 'p9', date: '2026-12-04', slot: 'dinner', recipeId: 'a', order: 0 },
        { id: 'p2', date: '2026-12-05', slot: 'dinner', recipeId: 'b', order: 0 },
        { id: 'p3', date: '2026-12-06', slot: 'dinner', recipeId: 'zzz', order: 0 },
      ],
      groceries: [
        { id: 'g7', name: 'eggs', quantity: 12, unit: null, aisle: 'dairy', checked: false, sources: [], manual: true, order: 0, createdAt: 1 },
        { id: 'g8', name: 'Milk', quantity: 1, unit: 'l', aisle: 'dairy', checked: false, sources: [], manual: true, order: 0, createdAt: 1 },
      ],
      settings: { theme: 'light', units: 'us', haptics: true, keepAwake: false, weekStart: 1 },
    })
    const m = mergeData(cur, inc)
    expect(m.plan.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(m.plan[0].date).toBe('2026-12-04')
    expect(m.groceries.map((g) => g.id)).toEqual(['g1', 'g8'])
    expect(m.groceries[1].order).toBe(1)
    expect(m.settings).toBe(cur.settings)
  })

  it('does not mutate its inputs', () => {
    const cur = sample()
    const inc = data({ recipes: { z: recipe('z') }, collections: { k: collection('k', 'New one') } })
    const before = JSON.stringify(cur)
    mergeData(cur, inc)
    expect(JSON.stringify(cur)).toBe(before)
  })
})

describe('photos', () => {
  it('lists stored photo refs', () => {
    const d = data({ recipes: { a: recipe('a', { image: 'img:1' }), b: recipe('b', { image: 'cover:x' }), c: recipe('c', { image: 'img:1' }) } })
    expect([...imageRefs(d)]).toEqual(['img:1'])
  })

  it('collects stored photos as data URLs and interns them again on restore', async () => {
    const url = 'data:image/png;base64,' + btoa('x'.repeat(3000))
    await save('image:p1', url)
    const d = data({ recipes: { a: recipe('a', { image: 'img:p1' }), b: recipe('b', { image: 'img:none' }) } })
    const images = await collectImages(d)
    expect(images).toEqual({ 'img:p1': url })

    const restored = await internImages(parseBackup(exportBackup(d, images)))
    const ref = restored.recipes.a.image!
    expect(ref).toMatch(/^img:/)
    expect(ref).not.toBe('img:p1')
    expect(await load('image:' + ref.slice(4))).toBe(url)
    expect(restored.recipes.b.image).toBe('img:none')
  })

  it('decodes data URLs to blobs', async () => {
    const b = dataUrlToBlob('data:text/plain;base64,' + btoa('hello'))
    expect(b.type).toBe('text/plain')
    expect(await b.text()).toBe('hello')
    expect(await dataUrlToBlob('data:,a%20b').text()).toBe('a b')
  })
})

describe('backups across the rename to Igloo Eats', () => {
  it('restores backups marked with either name', () => {
    const body = (app: string) => JSON.stringify({ app, version: 1, data: { recipes: [], collections: [], plan: [], groceries: [] } })
    expect(() => parseBackup(body('mise'))).not.toThrow()
    expect(() => parseBackup(body('igloo-eats'))).not.toThrow()
    expect(() => parseBackup(body('other-app'))).toThrow(/another app/)
  })
})

describe('shared recipes in backups', () => {
  it('keep the link back to the original (and its comment thread)', async () => {
    const { parseBackupFile } = await import('./backup')
    const file = JSON.stringify({
      app: 'igloo-eats',
      version: 1,
      data: {
        recipes: {
          r1: { id: 'r1', title: 'Tart', origin: { uid: 'ana', recipeId: 'r9', shareId: 's1', name: 'Ana', handle: 'ana', savedAt: 5 } },
          r2: { id: 'r2', title: 'Soup', origin: { uid: 42 } },
        },
      },
    })
    const parsed = parseBackupFile(file)
    expect(parsed.data.recipes.r1.origin).toEqual({ uid: 'ana', recipeId: 'r9', shareId: 's1', name: 'Ana', handle: 'ana', savedAt: 5 })
    expect(parsed.data.recipes.r2.origin).toBeUndefined()
  })
})

describe('nutrition in backups', () => {
  const calc = {
    v: 1,
    hash: 'abc',
    per: { calories: 410, protein: 30, carbs: 20, fat: 22, fiber: 5, sugar: 6, sodium: 700 },
    cost: 12.4,
    lines: [
      { id: 'r1_i0', s: 'ok' as const, f: 'flour', g: 250, n: [910, 25.8, 190.8, 2.5, 6.8, 0.7, 5] as [number, number, number, number, number, number, number], c: 0.33 },
      { id: 'r1_i1', s: 'bogus', f: 'x' },
    ],
    fixes: {
      'mystery spice': { k: 'own' as const, n: [10, 0, 2, 0, 1, 0, 50] as [number, number, number, number, number, number, number], q: 1, u: 'tsp' },
      'house stock': { k: 'food' as const, food: 'beef-broth' },
      broken: { k: 'nope' },
    },
    at: 5,
  }

  it('keeps worked-out nutrition, the cook’s fixes, their prices and the eaten log', () => {
    const d = data({
      recipes: { r1: recipe('r1', { nutritionCalc: calc as never }) },
      settings: { theme: 'dark', units: 'us', haptics: true, keepAwake: true, weekStart: 1, nutrition: { cost: false, goal: 1800, prices: { butter: [5.2, 'lb'] }, foods: { 'house stock': 'beef-broth' } } },
    })
    const eaten = [{ id: 'e1', at: 1766600000000, day: '2025-12-24', meal: 'dinner' as const, recipeId: 'r1', title: 'Recipe r1', servings: 1, per: { calories: 410 }, from: 'ingredients' as const }]
    const parsed = parseBackupFile(exportBackup(d, {}, { eaten }))
    const r = parsed.data.recipes.r1
    expect(r.nutritionCalc?.per.calories).toBe(410)
    expect(r.nutritionCalc?.lines).toHaveLength(1)
    expect(Object.keys(r.nutritionCalc?.fixes ?? {})).toEqual(['mystery spice', 'house stock'])
    expect(parsed.data.settings.nutrition).toEqual({ cost: false, goal: 1800, prices: { butter: [5.2, 'lb'] }, foods: { 'house stock': 'beef-broth' } })
    expect(parsed.eaten).toEqual(eaten)
  })

  it('merges the cook’s prices and matches into the device’s own', () => {
    const cur = data({ settings: { theme: 'dark', units: 'us', haptics: true, keepAwake: true, weekStart: 1, nutrition: { goal: 1500, prices: { butter: [6, 'lb'] } } } })
    const inc = data({ settings: { theme: 'light', units: 'metric', haptics: true, keepAwake: true, weekStart: 0, nutrition: { prices: { butter: [4, 'lb'], egg: [5, 'dozen'] }, foods: { 'house stock': 'beef-broth' } } } })
    const m = mergeData(cur, inc)
    expect(m.settings.theme).toBe('dark')
    expect(m.settings.nutrition).toEqual({ goal: 1500, prices: { butter: [6, 'lb'], egg: [5, 'dozen'] }, foods: { 'house stock': 'beef-broth' } })
  })
})
