import { describe, expect, it } from 'vitest'
import type { GroceryItem, PlanEntry, Recipe } from '../../../types'
import {
  HOUSEHOLD, combineLists, dayWord, hasActivity, keepOnLeaving, noActivity, noteActivity, planPublish, plannedRecipesOf, publishKey,
  recipeFromShared, sharedGrocery, sharedLists, sharedPlanEntry, suggestName, membersLine,
} from './model'

const meal = (id: string, extra: Partial<PlanEntry> = {}): PlanEntry => ({ id, date: '2026-12-29', slot: 'dinner', recipeId: 'r_' + id, note: null, order: 0, ...extra })
const item = (id: string, name: string, extra: Partial<GroceryItem> = {}): GroceryItem => ({
  id, name, quantity: null, unit: null, aisle: 'produce', checked: false, sources: [], manual: true, order: 0, createdAt: 1, ...extra,
})
const recipe = (id: string, extra: Partial<Recipe> = {}): Recipe =>
  ({ id, title: 'Tacos', servings: 4, ingredients: [], steps: [], tags: [], collectionIds: [], favorite: false, timesCooked: 0, createdAt: 1, updatedAt: 2, ...extra }) as Recipe

describe('household: what goes into the shared documents', () => {
  it('leaves well-formed meals and lines as they are (same object, so nothing is re-sent)', () => {
    const p = meal('a', { by: 'chris' })
    const g = item('g', 'milk', { sources: [{ recipeId: 'r1', title: 'Pancakes' }] })
    expect(sharedPlanEntry(p)).toBe(p)
    expect(sharedGrocery(g)).toBe(g)
    const lists = { plan: [p], groceries: [g] }
    expect(sharedLists(lists)).toBe(lists)
  })

  it('trims what the rules would refuse: unknown fields, long notes, too many sources', () => {
    const p = { ...meal('a'), note: 'x'.repeat(300), extra: 1 } as unknown as PlanEntry
    const fixed = sharedPlanEntry(p)
    expect(fixed).not.toHaveProperty('extra')
    expect(fixed.note).toHaveLength(HOUSEHOLD.note)
    const many = Array.from({ length: 40 }, (_, i) => ({ recipeId: 'r' + i, title: 'T' }))
    const g = sharedGrocery({ ...item('g', 'n'.repeat(250)), sources: many, unit: 'u'.repeat(30) })
    expect(g.sources).toHaveLength(HOUSEHOLD.sources)
    expect(g.name).toHaveLength(HOUSEHOLD.item)
    expect(g.unit).toHaveLength(HOUSEHOLD.unit)
    expect(sharedPlanEntry({ ...meal('b'), slot: 'brunch' as never }).slot).toBe('dinner')
  })
})

describe('household: combining two plans and lists', () => {
  it('keeps every meal, the same meal on the same day once, and says whose mine were', () => {
    const theirs = { plan: [meal('a'), meal('b', { date: '2026-12-30' })], groceries: [] }
    const mine = { plan: [meal('c', { recipeId: 'r_a' }), meal('d', { date: '2026-12-31', recipeId: null, note: 'Pizza out' })], groceries: [] }
    const out = combineLists(theirs, mine, 'karen')
    expect(out.plan.map((p) => p.id)).toEqual(['a', 'b', 'd'])
    expect(out.plan.find((p) => p.id === 'd')?.by).toBe('karen')
    expect(out.plan.find((p) => p.id === 'a')?.by).toBeUndefined()
  })

  it('merges list lines the way the list does: the same thing in compatible units adds up', () => {
    const theirs = {
      plan: [],
      groceries: [
        item('h1', 'yellow onions', { quantity: 2, unit: null }),
        item('h2', 'milk', { quantity: 1, unit: 'cup', manual: false, sources: [{ recipeId: 'r1', title: 'Pancakes' }] }),
        item('h3', 'garlic', { quantity: 2, unit: 'clove' }),
      ],
    }
    const mine = {
      plan: [],
      groceries: [
        item('m1', 'yellow onion', { quantity: 1, unit: null }),
        item('m2', 'milk', { quantity: 4, unit: 'tbsp', manual: false, sources: [{ recipeId: 'r2', title: 'Custard' }] }),
        item('m3', 'garlic', { quantity: 1, unit: 'tsp' }),
        item('m4', 'lemons', { quantity: 3 }),
      ],
    }
    const out = combineLists(theirs, mine, 'karen')
    const byId = new Map(out.groceries.map((g) => [g.id, g]))
    expect(byId.get('h1')).toMatchObject({ quantity: 3 })
    expect(byId.get('h1')?.name).toMatch(/onions/)
    expect(byId.get('h2')).toMatchObject({ quantity: 1.25, unit: 'cup' })
    expect(byId.get('h2')?.sources.map((s) => s.recipeId)).toEqual(['r1', 'r2'])
    // cloves and teaspoons don't add up: two lines
    expect(byId.get('h3')).toMatchObject({ quantity: 2, unit: 'clove' })
    expect(byId.get('m3')).toMatchObject({ unit: 'tsp', by: 'karen' })
    expect(byId.get('m4')).toMatchObject({ quantity: 3, by: 'karen' })
    expect(byId.has('m1')).toBe(false)
    expect(byId.has('m2')).toBe(false)
  })

  it('doesn’t merge a ticked line into one still to buy', () => {
    const out = combineLists({ plan: [], groceries: [item('h1', 'eggs', { quantity: 6 })] }, { plan: [], groceries: [item('m1', 'eggs', { quantity: 12, checked: true })] }, 'k')
    expect(out.groceries.map((g) => g.id).sort()).toEqual(['h1', 'm1'])
  })
})

describe('household: the other members’ recipes', () => {
  it('reads a shared recipe as a Recipe for the plan, and publishes only mine that the plan uses', () => {
    const r = recipeFromShared({ id: 'r_x', from: 'chris', title: 'Tacos', image: 'cover:tacos', imageColor: '#f00', thumb: 'data:image/jpeg;base64,AA', updatedAt: 5, recipe: { title: 'Tacos', servings: 2, ingredients: [], steps: [], tags: [] } as never })
    expect(r).toMatchObject({ id: 'r_x', title: 'Tacos', image: 'data:image/jpeg;base64,AA', servings: 2, collectionIds: [] })
    const mine = { r_a: recipe('r_a'), r_b: recipe('r_b', { image: 'img:1' }) }
    const wanted = plannedRecipesOf([meal('a'), meal('x', { recipeId: 'r_theirs' }), meal('y', { recipeId: 'r_b' })], mine)
    expect([...wanted.keys()].sort()).toEqual(['r_a', 'r_b'])
    const published = { r_a: publishKey(mine.r_a, true), r_old: '1' }
    expect(planPublish(wanted, published)).toEqual({ put: ['r_b'], remove: ['r_old'] })
    // sent without its photo: tried again only when asked
    const noThumb = { r_a: publishKey(mine.r_a, true), r_b: publishKey(mine.r_b, false) }
    expect(planPublish(wanted, noThumb).put).toEqual([])
    expect(planPublish(wanted, noThumb, new Set(['r_b'])).put).toEqual(['r_b'])
  })

  it('keeps others’ meals as notes with the recipe’s name on leaving', () => {
    const lists = { plan: [meal('a', { recipeId: 'r_mine' }), meal('b', { recipeId: 'r_theirs' })], groceries: [] }
    const kept = keepOnLeaving(lists, (id) => (id === 'r_theirs' ? recipe('r_theirs', { title: 'Karen’s chili' }) : undefined))
    expect(kept.plan[0]).toMatchObject({ recipeId: 'r_mine' })
    expect(kept.plan[1]).toMatchObject({ recipeId: null, note: 'Karen’s chili' })
    // saved a copy of it: the meal stays, on my copy
    const withCopy = keepOnLeaving(lists, (id) => (id === 'r_theirs' ? recipe('r_theirs') : undefined), (id) => (id === 'r_theirs' ? 'r_my_copy' : null))
    expect(withCopy.plan[1]).toMatchObject({ recipeId: 'r_my_copy', note: null })
  })
})

describe('household: notifications in batches', () => {
  it('counts only what I added: new lines and meals by me, not others’ or changes', () => {
    const before = { plan: [meal('a', { by: 'karen' })], groceries: [item('g1', 'milk', { by: 'karen' })] }
    const after = {
      plan: [...before.plan, meal('b', { by: 'chris', date: '2026-12-29' }), meal('c', { by: 'karen' }), meal('old', { by: 'chris', date: '2026-12-01' })],
      groceries: [{ ...before.groceries[0], checked: true }, item('g2', 'eggs', { by: 'chris' }), item('g3', 'jam', { by: 'chris' }), item('g4', 'tea', { by: 'karen' })],
    }
    const a = noteActivity(noActivity(), before, after, 'chris', () => 'Tacos', '2026-12-27')
    expect(a).toEqual({ items: 2, mealCount: 1, meals: [{ title: 'Tacos', day: 'Tuesday' }] })
    expect(hasActivity(a)).toBe(true)
    expect(hasActivity(noActivity())).toBe(false)
  })

  it('names the day of the coming week, else the date', () => {
    expect(dayWord('2026-12-29', '2026-12-27')).toBe('Tuesday')
    expect(dayWord('2027-01-08', '2026-12-27')).toMatch(/Jan/)
  })
})

describe('household: names', () => {
  it('suggests a name and lists members', () => {
    expect(suggestName('Chris Tabor')).toBe('Chris’s kitchen')
    expect(suggestName(null)).toBe('Our kitchen')
    expect(membersLine(['You'])).toBe('You')
    expect(membersLine(['You', 'Karen', 'Ben'])).toBe('You, Karen and Ben')
  })
})
