import { beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings, useData } from '../../store/data'
import { useToast } from '../../store/toast'
import { autoFile, cookbookList, fileAllUnfiled, fileIfUnfiled, fileNew, guessFor } from './autofile'
import { fixtureCollections } from './fixtures'
import { unfiledIds, useOrganize } from './store'
import { parseIngredient } from '../parse'

const st = () => useData.getState()
const ings = (lines: string[]) => lines.map((l, i) => ({ ...parseIngredient(l), id: `i${i}` }))

beforeEach(() => {
  useData.setState({ recipes: {}, collections: fixtureCollections(), plan: [], groceries: [], settings: defaultSettings, ready: true })
  useToast.setState({ toast: null })
  useOrganize.setState({ change: null })
})

describe('every recipe lives in a cookbook', () => {
  it('files a recipe with no cookbook into its best guess, and leaves a filed one alone', () => {
    const cake = st().addRecipe({ title: 'Lemon drizzle cake', course: 'dessert', ingredients: ings(['2 cups flour', '1 cup sugar', '3 eggs', '1 tsp baking powder']) })
    expect(fileIfUnfiled(cake)?.name).toBe('Sweet things')
    expect(st().recipes[cake].collectionIds).toEqual(['c_sweet'])
    expect(fileIfUnfiled(cake)).toBeNull()
  })

  it('counts a recipe whose cookbooks are all gone as in none', () => {
    const r = st().addRecipe({ title: 'Pancakes', course: 'breakfast', collectionIds: ['c_deleted'] })
    expect(unfiledIds(st().recipes, st().collections)).toEqual([r])
    expect(fileIfUnfiled(r)?.name).toBe('Brunch')
    expect(st().recipes[r].collectionIds).toEqual(['c_brunch'])
  })

  it('says where it went, with Change opening the cookbook picker', () => {
    const r = st().addRecipe({ title: 'Garlic butter shrimp', course: 'dinner', totalMinutes: 15, ingredients: ings(['1 lb shrimp', '4 tbsp butter']) })
    autoFile(r)
    const t = useToast.getState().toast!
    expect(t.text).toBe('Filed in Weeknight')
    t.action!.run()
    expect(useOrganize.getState().change).toBe(r)
  })

  it('one toast for a new arrival: where it went, or the plain one when there are no cookbooks', () => {
    const r = st().addRecipe({ title: 'Iced matcha latte', course: 'drink' })
    fileNew(r, { filed: (c) => `Saved to ${c}`, plain: 'Saved to your recipes' })
    expect(useToast.getState().toast?.text).toBe('Saved to Brunch')
    useData.setState({ collections: {} })
    const s = st().addRecipe({ title: 'Toast' })
    fileNew(s, { filed: (c) => `Saved to ${c}`, plain: 'Saved to your recipes', action: { label: 'Open', run: () => {} } })
    expect(useToast.getState().toast).toMatchObject({ text: 'Saved to your recipes', action: { label: 'Open' } })
  })

  it('files a bulk import, naming the cookbooks most used first', () => {
    const ids = [
      st().addRecipe({ title: 'Chocolate brownies', course: 'dessert' }),
      st().addRecipe({ title: 'Sugar cookies', course: 'dessert' }),
      st().addRecipe({ title: 'Blueberry pancakes', course: 'breakfast' }),
    ]
    expect(fileAllUnfiled(ids)).toEqual(['Sweet things', 'Brunch'])
    expect(unfiledIds(st().recipes, st().collections)).toEqual([])
    expect(cookbookList(['A'])).toBe('A')
    expect(cookbookList(['A', 'B'])).toBe('A and B')
    expect(cookbookList(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more')
  })

  it('guesses for a draft that is not saved yet (the Import review, the editor)', () => {
    expect(guessFor({ title: 'Tomato and lentil soup', ingredients: ings(['1 cup red lentils', '4 cups vegetable stock']), tags: ['vegan'] })?.name).toBe('Vegetarian')
    useData.setState({ collections: {} })
    expect(guessFor({ title: 'Anything' })).toBeNull()
  })
})
