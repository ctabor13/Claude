import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/images', () => ({ deleteImage: vi.fn(async () => {}) }))

import { deleteImage } from '../lib/images'
import { defaultSettings, useData } from './data'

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
