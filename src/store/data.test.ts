import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/images', () => ({ deleteImage: vi.fn(async () => {}) }))

import { deleteImage } from '../lib/images'
import { defaultSettings, planDays, revertGroceryChange, useData } from './data'

const st = () => useData.getState()

beforeEach(() => {
  useData.setState({ recipes: {}, collections: {}, plan: [], groceries: [], settings: defaultSettings, ready: true })
  vi.mocked(deleteImage).mockClear()
})

describe('groceries', () => {
  it('merges a typed line into an unchecked item with the same name and unit', () => {
    const [a] = st().addGroceryText('1 lb chicken thighs')
    const touched = st().addGroceryText('2 lb chicken thighs, 3 lemons')
    expect(touched[0]).toBe(a)
    expect(st().groceries).toHaveLength(2)
    expect(st().groceries.find((g) => g.id === a)?.quantity).toBe(3)
  })

  it('keeps a merged count in the right number', () => {
    st().addGroceryText('1 lemon')
    st().addGroceryText('1 lemon')
    expect(st().groceries.map((g) => [g.name, g.quantity])).toEqual([['lemons', 2]])
    useData.setState({
      recipes: {
        r: { id: 'r', title: 'Tart', ingredients: [{ id: 'i', raw: '1 egg', name: 'egg', quantity: 1, unit: null }] } as never,
      },
    })
    st().addRecipeToGroceries('r')
    st().addRecipeToGroceries('r')
    expect(st().groceries.find((g) => g.name.startsWith('egg'))).toMatchObject({ name: 'eggs', quantity: 2 })
  })

  it('does not merge into a checked item', () => {
    const [a] = st().addGroceryText('2 lemons')
    st().toggleGrocery(a)
    st().addGroceryText('1 lemon')
    expect(st().groceries).toHaveLength(2)
  })

  it('undo of a removal puts back only that item and keeps later changes', () => {
    st().addGroceryText('milk\neggs\nbread')
    const eggs = st().groceries.find((g) => g.name === 'eggs')!
    const undo = st().removeGrocery(eggs.id)
    const milk = st().groceries.find((g) => g.name === 'milk')!
    st().toggleGrocery(milk.id)
    st().addGroceryText('butter')
    undo()
    const names = st().groceries.map((g) => g.name)
    expect(names).toContain('eggs')
    expect(names).toContain('butter')
    expect(st().groceries.find((g) => g.id === milk.id)?.checked).toBe(true)
  })

  it('undo of clear checked restores the cleared items only', () => {
    st().addGroceryText('milk\neggs')
    const milk = st().groceries.find((g) => g.name === 'milk')!
    st().toggleGrocery(milk.id)
    const undo = st().clearCheckedGroceries()
    expect(st().groceries.map((g) => g.name)).toEqual(['eggs'])
    st().addGroceryText('rice')
    undo()
    expect(st().groceries.map((g) => g.name).sort()).toEqual(['eggs', 'milk', 'rice'])
  })
})

describe('cookbooks', () => {
  it('puts a new cookbook after the highest order, even after a delete', () => {
    const a = st().addCollection('A', '#fff')
    st().addCollection('B', '#fff')
    st().deleteCollection(a)
    const c = st().addCollection('C', '#fff')
    const orders = Object.values(st().collections).map((x) => x.order)
    expect(new Set(orders).size).toBe(orders.length)
    expect(st().collections[c].order).toBe(Math.max(...orders))
  })

  it('undo of a delete restores the cookbook and its recipes', () => {
    const c = st().addCollection('Soups', '#fff')
    const r = st().addRecipe({ title: 'Soup', collectionIds: [c] })
    const undo = st().deleteCollection(c)
    expect(st().recipes[r].collectionIds).toEqual([])
    undo()
    expect(st().collections[c]?.name).toBe('Soups')
    expect(st().recipes[r].collectionIds).toEqual([c])
  })
})

describe('recipe photos', () => {
  it('keeps a photo that a duplicate still uses', () => {
    vi.useFakeTimers()
    try {
      const a = st().addRecipe({ title: 'Original', image: 'img:abc' })
      st().addRecipe({ title: 'Copy', image: 'img:abc' })
      st().deleteRecipe(a)
      vi.advanceTimersByTime(9000)
      expect(deleteImage).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('deletes a photo nobody uses once undo has expired', () => {
    vi.useFakeTimers()
    try {
      const a = st().addRecipe({ title: 'Only', image: 'img:solo' })
      st().deleteRecipe(a)
      vi.advanceTimersByTime(9000)
      expect(deleteImage).toHaveBeenCalledWith('img:solo')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('several recipes at once', () => {
  it('deletes them and their plan entries, and one undo brings everything back', () => {
    const a = st().addRecipe({ title: 'A' })
    const b = st().addRecipe({ title: 'B' })
    const keep = st().addRecipe({ title: 'Keep' })
    const pa = st().addPlanEntry('2026-12-07', 'dinner', a)
    st().addPlanEntry('2026-12-08', 'dinner', keep)
    const undo = st().deleteRecipes([a, b, 'missing'])
    expect(st().recipes[a]).toBeUndefined()
    expect(st().recipes[b]).toBeUndefined()
    expect(st().recipes[keep]?.title).toBe('Keep')
    expect(st().plan.some((p) => p.id === pa)).toBe(false)
    undo()
    expect(st().recipes[a]?.title).toBe('A')
    expect(st().recipes[b]?.title).toBe('B')
    expect(st().plan.some((p) => p.id === pa)).toBe(true)
    expect(st().plan.filter((p) => p.recipeId === keep)).toHaveLength(1)
  })

  it('cleans up photos only once undo has expired, and keeps shared ones', () => {
    vi.useFakeTimers()
    try {
      const a = st().addRecipe({ title: 'A', image: 'img:a' })
      const b = st().addRecipe({ title: 'B', image: 'img:shared' })
      st().addRecipe({ title: 'Copy of B', image: 'img:shared' })
      st().deleteRecipes([a, b])
      vi.advanceTimersByTime(9000)
      expect(deleteImage).toHaveBeenCalledWith('img:a')
      expect(deleteImage).not.toHaveBeenCalledWith('img:shared')
    } finally {
      vi.useRealTimers()
    }
  })

  it('adds them to a cookbook, skipping ones already in it', () => {
    const c = st().addCollection('Weeknights', '#9d7fff')
    const a = st().addRecipe({ title: 'A', collectionIds: [c] })
    const b = st().addRecipe({ title: 'B' })
    expect(st().addRecipesToCollection([a, b], c)).toBe(1)
    expect(st().recipes[a].collectionIds).toEqual([c])
    expect(st().recipes[b].collectionIds).toEqual([c])
  })

  it('adds all their ingredients to the grocery list in one go', () => {
    const a = st().addRecipe({ title: 'A', ingredients: [{ raw: '2 carrots', quantity: 2, unit: null, name: 'carrots' }] as never })
    const b = st().addRecipe({ title: 'B', ingredients: [{ raw: '1 carrot', quantity: 1, unit: null, name: 'carrot' }, { raw: '1 onion', quantity: 1, unit: null, name: 'onion' }] as never })
    expect(st().addRecipesToGroceries([a, b])).toBeGreaterThan(0)
    expect(st().groceries.length).toBeGreaterThanOrEqual(2)
  })
})

const ing = (raw: string, quantity: number | null, name: string, unit: string | null = null) => ({ raw, quantity, unit, name })

describe('cookbooks, several recipes at once', () => {
  it('takes recipes out of a cookbook and the undo puts them back', () => {
    const c = st().addCollection('Weeknights', '#9d7fff')
    const d = st().addCollection('Baking', '#e7b416')
    const a = st().addRecipe({ title: 'A', collectionIds: [c, d] })
    const b = st().addRecipe({ title: 'B', collectionIds: [c] })
    const undo = st().removeRecipesFromCollection([a, b], c)
    expect(st().recipes[a].collectionIds).toEqual([d])
    expect(st().recipes[b].collectionIds).toEqual([])
    st().toggleFavorite(a)
    undo()
    expect(st().recipes[a].collectionIds).toEqual([c, d])
    expect(st().recipes[b].collectionIds).toEqual([c])
    // other edits made in between stay
    expect(st().recipes[a].favorite).toBe(true)
  })

  it('moves recipes to another cookbook without doubling up', () => {
    const c = st().addCollection('Weeknights', '#9d7fff')
    const d = st().addCollection('Baking', '#e7b416')
    const a = st().addRecipe({ title: 'A', collectionIds: [c] })
    const b = st().addRecipe({ title: 'B', collectionIds: [c, d] })
    const { moved, undo } = st().moveRecipesToCollection([a, b], c, d)
    expect(moved).toBe(2)
    expect(st().recipes[a].collectionIds).toEqual([d])
    expect(st().recipes[b].collectionIds).toEqual([d])
    undo()
    expect(st().recipes[a].collectionIds).toEqual([c])
    expect(st().recipes[b].collectionIds).toEqual([c, d])
  })

  it('files many recipes in one change (Organize for me), only ever adding, with one undo', () => {
    const c = st().addCollection('Weeknight', '#9d7fff')
    const d = st().addCollection('Baking', '#e7b416')
    const a = st().addRecipe({ title: 'A' })
    const b = st().addRecipe({ title: 'B', collectionIds: [c] })
    const e = st().addRecipe({ title: 'E', collectionIds: [d] })
    useData.setState((s) => ({ recipes: { ...s.recipes, [a]: { ...s.recipes[a], updatedAt: 1 }, [e]: { ...s.recipes[e], updatedAt: 1 } } }))
    const { filed, created, undo } = st().fileRecipes(
      { [a]: [c, 'new:soups'], [b]: [c], [e]: [d, 'gone'] },
      [
        { key: 'soups', name: 'Soups & stews', color: '#4fc3ee', icon: 'Soup' },
        { key: 'unused', name: 'Nobody', color: '#fff' },
      ],
    )
    expect(filed).toBe(1)
    const soups = created.soups
    expect(Object.keys(created)).toEqual(['soups'])
    expect(st().collections[soups]).toMatchObject({ name: 'Soups & stews', icon: 'Soup' })
    expect(Object.values(st().collections).map((x) => x.name).sort()).toEqual(['Baking', 'Soups & stews', 'Weeknight'])
    expect(st().recipes[a].collectionIds).toEqual([c, soups])
    expect(st().recipes[a].updatedAt).toBeGreaterThan(1)
    expect(st().recipes[b].collectionIds).toEqual([c])
    expect(st().recipes[e].updatedAt).toBe(1)
    st().toggleFavorite(a)
    undo()
    expect(st().recipes[a].collectionIds).toEqual([])
    expect(st().recipes[a].favorite).toBe(true)
    expect(st().collections[soups]).toBeUndefined()
  })

  it('keeps a new cookbook on undo when something else was put in it since', () => {
    const a = st().addRecipe({ title: 'A' })
    const b = st().addRecipe({ title: 'B' })
    const { created, undo } = st().fileRecipes({ [a]: ['new:x'] }, [{ key: 'x', name: 'Drinks', color: '#fff' }])
    st().setRecipeCollections(b, [created.x])
    undo()
    expect(st().recipes[a].collectionIds).toEqual([])
    expect(st().collections[created.x]).toBeTruthy()
  })

  it('does nothing when moving into a cookbook that is gone or the same one', () => {
    const c = st().addCollection('Weeknights', '#9d7fff')
    const a = st().addRecipe({ title: 'A', collectionIds: [c] })
    expect(st().moveRecipesToCollection([a], c, 'nope').moved).toBe(0)
    expect(st().moveRecipesToCollection([a], c, c).moved).toBe(0)
    expect(st().recipes[a].collectionIds).toEqual([c])
  })
})

describe('planning several meals', () => {
  it('lands one per day from the start day', () => {
    expect(planDays([], '2026-12-30', 4, 'dinner', true)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  })

  it('skips days that already have that meal, but not other meals', () => {
    const a = st().addRecipe({ title: 'A' })
    st().addPlanEntry('2026-12-08', 'dinner', a)
    st().addPlanEntry('2026-12-09', 'lunch', a)
    expect(planDays(st().plan, '2026-12-07', 3, 'dinner', true)).toEqual(['2026-12-07', '2026-12-09', '2026-12-10'])
    expect(planDays(st().plan, '2026-12-07', 3, 'dinner', false)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
  })

  it('plans recipes into the free days, in order', () => {
    const a = st().addRecipe({ title: 'A' })
    const b = st().addRecipe({ title: 'B' })
    const c = st().addRecipe({ title: 'C' })
    st().addPlanEntry('2026-12-08', 'dinner', a)
    const ids = st().planRecipes([b, c, 'missing'], '2026-12-07', 'dinner', { skipTaken: true })
    expect(ids).toHaveLength(2)
    const got = ids.map((id) => st().plan.find((p) => p.id === id)!)
    expect(got.map((p) => [p.recipeId, p.date, p.slot])).toEqual([
      [b, '2026-12-07', 'dinner'],
      [c, '2026-12-09', 'dinner'],
    ])
  })

  it('removes several meals with one undo', () => {
    const a = st().addRecipe({ title: 'A' })
    const p1 = st().addPlanEntry('2026-12-07', 'dinner', a)
    const p2 = st().addPlanEntry('2026-12-08', 'dinner', a)
    const p3 = st().addPlanEntry('2026-12-09', 'dinner', a)
    const undo = st().removePlanEntries([p1, p3])
    expect(st().plan.map((p) => p.id)).toEqual([p2])
    undo()
    expect(st().plan.map((p) => p.id).sort()).toEqual([p1, p2, p3].sort())
  })

  it('moves meals to another day and back', () => {
    const a = st().addRecipe({ title: 'A' })
    const p1 = st().addPlanEntry('2026-12-07', 'dinner', a)
    const p2 = st().addPlanEntry('2026-12-08', 'lunch', a)
    st().addPlanEntry('2026-12-10', 'breakfast', a)
    const undo = st().movePlanEntries([p1, p2], '2026-12-10')
    const at = (id: string) => st().plan.find((p) => p.id === id)!
    expect([at(p1).date, at(p1).slot, at(p1).order]).toEqual(['2026-12-10', 'dinner', 1])
    expect([at(p2).date, at(p2).slot, at(p2).order]).toEqual(['2026-12-10', 'lunch', 2])
    undo()
    expect(at(p1).date).toBe('2026-12-07')
    expect(at(p2).date).toBe('2026-12-08')
  })

  it('repeats a week on the same weekdays, keeping servings and notes, without doubling', () => {
    const a = st().addRecipe({ title: 'A' })
    const p1 = st().addPlanEntry('2026-11-30', 'dinner', a)
    st().updatePlanEntry(p1, { servings: 6 })
    st().addPlanEntry('2026-12-02', 'lunch', null, 'Leftovers')
    st().addPlanEntry('2026-12-07', 'dinner', a) // already there next week
    st().addPlanEntry('2026-12-08', 'dinner', a) // outside the copied week
    const ids = st().copyPlanDays('2026-11-30', '2026-12-07', 7)
    expect(ids).toHaveLength(1)
    const copy = st().plan.find((p) => p.id === ids[0])!
    expect([copy.date, copy.slot, copy.note]).toEqual(['2026-12-09', 'lunch', 'Leftovers'])
    expect(st().plan.filter((p) => p.date === '2026-12-07')).toHaveLength(1)
    expect(st().copyPlanDays('2026-11-30', '2026-12-07', 7)).toEqual([])
    // and across a month end, keeping the servings
    const [dec] = st().copyPlanDays('2026-11-30', '2026-12-28', 1)
    expect(st().plan.find((p) => p.id === dec)).toMatchObject({ date: '2026-12-28', servings: 6, recipeId: a })
  })

  it('adds just the chosen meals to the list, at their servings', () => {
    const a = st().addRecipe({ title: 'A', servings: 2, ingredients: [ing('2 carrots', 2, 'carrots')] as never })
    const b = st().addRecipe({ title: 'B', servings: 2, ingredients: [ing('1 onion', 1, 'onion')] as never })
    const pa = st().addPlanEntry('2026-12-07', 'dinner', a)
    st().updatePlanEntry(pa, { servings: 4 })
    st().addPlanEntry('2026-12-08', 'dinner', b)
    expect(st().addPlanEntriesToGroceries([pa])).toBe(1)
    expect(st().groceries.map((g) => [g.name, g.quantity])).toEqual([['carrots', 4]])
  })
})

describe('undo of adding to the list', () => {
  it('takes away only what was added, and keeps ticks made since', () => {
    st().addGroceryText('1 onion\nmilk')
    const a = st().addRecipe({ title: 'Soup', ingredients: [ing('2 onions', 2, 'onions'), ing('3 carrots', 3, 'carrots')] as never })
    const undo = st().trackGroceries(() => st().addRecipesToGroceries([a]))
    const onion = st().groceries.find((g) => g.name.startsWith('onion'))!
    expect(onion.quantity).toBe(3)
    expect(st().groceries.some((g) => g.name === 'carrots')).toBe(true)
    // tick the onions and add something by hand before undoing
    st().toggleGrocery(onion.id)
    st().addGroceryText('bread')
    undo()
    const names = st().groceries.map((g) => g.name)
    expect(names).not.toContain('carrots')
    expect(names).toContain('bread')
    expect(names).toContain('milk')
    const back = st().groceries.find((g) => g.id === onion.id)!
    expect(back.quantity).toBe(1)
    expect(back.sources).toEqual([])
    expect(back.checked).toBe(true)
  })

  it('is a no-op when nothing changed', () => {
    st().addGroceryText('milk')
    const before = st().groceries
    st().trackGroceries(() => {})()
    expect(st().groceries).toBe(before)
  })

  it('brings back lines a change removed, at their place', () => {
    const before = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never as Parameters<typeof revertGroceryChange>[0]
    const after = [before[0], before[2]]
    expect(revertGroceryChange(before, after, after).map((g) => g.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('shopping list, several items at once', () => {
  it('ticks several and the undo unticks only those', () => {
    st().addGroceryText('milk\neggs\nbread')
    const [bread, eggs, milk] = st().groceries.map((g) => g.id)
    st().toggleGrocery(bread)
    const undo = st().setGroceriesChecked([bread, eggs, milk], true)
    expect(st().groceries.every((g) => g.checked)).toBe(true)
    undo()
    const checked = Object.fromEntries(st().groceries.map((g) => [g.id, g.checked]))
    expect(checked).toEqual({ [bread]: true, [eggs]: false, [milk]: false })
  })

  it('removes several and puts them back in place', () => {
    st().addGroceryText('milk\neggs\nbread\nbutter')
    const order = st().groceries.map((g) => g.id)
    const undo = st().removeGroceries([order[1], order[3]])
    expect(st().groceries.map((g) => g.id)).toEqual([order[0], order[2]])
    undo()
    expect(st().groceries.map((g) => g.id)).toEqual(order)
  })
})

describe('renaming a recipe', () => {
  it('updates the recipe name shown on its grocery items', () => {
    const r = st().addRecipe({ title: 'Soup', ingredients: [{ raw: '2 carrots', quantity: 2, unit: null, name: 'carrots' }] as never })
    st().addRecipeToGroceries(r)
    st().updateRecipe(r, { title: 'Carrot soup' })
    expect(st().groceries[0].sources[0]).toMatchObject({ recipeId: r, title: 'Carrot soup' })
  })
})

describe('after the rename to Igloo Eats', () => {
  it('relabels the sample recipes saved by Mise', async () => {
    const { save } = await import('../lib/persist')
    const sample = { id: 'r1', title: 'Shakshuka', sourceName: 'Mise Kitchen', ingredients: [], steps: [], tags: [], collectionIds: [], favorite: false, timesCooked: 0, servings: 4, createdAt: 1, updatedAt: 1 }
    const mine = { ...sample, id: 'r2', title: 'My soup', sourceName: 'grandma' }
    await save('data', { version: 1, recipes: { r1: sample, r2: mine }, collections: {}, plan: [], groceries: [], settings: defaultSettings })
    useData.setState({ ready: false })
    await st().hydrate()
    expect(st().recipes.r1.sourceName).toBe('Igloo Kitchen')
    expect(st().recipes.r2.sourceName).toBe('grandma')
  })
})
