import { describe, expect, it } from 'vitest'
import type { Recipe } from '../types'
import { searchRecipes } from './search'

const recipe = (id: string, patch: Partial<Recipe>): Recipe => ({
  id,
  title: id,
  servings: 4,
  ingredients: [],
  steps: [],
  tags: [],
  collectionIds: [],
  favorite: false,
  timesCooked: 0,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
})

const ing = (name: string) => ({ id: name, raw: name, quantity: null, unit: null, name })

describe('searchRecipes', () => {
  const list = [
    recipe('Shakshuka', { tags: ['vegetarian', 'brunch'], ingredients: [ing('eggs'), ing('feta')] }),
    recipe('Crème brûlée', { tags: ['dessert'], ingredients: [ing('cream')] }),
    recipe('Egg fried rice', { tags: ['weeknight'], ingredients: [ing('rice'), ing('eggs')] }),
  ]

  it('finds titles, ingredients and tags, title hits first', () => {
    expect(searchRecipes(list, 'egg').map((r) => r.id)).toEqual(['Egg fried rice', 'Shakshuka'])
    expect(searchRecipes(list, 'feta').map((r) => r.id)).toEqual(['Shakshuka'])
    expect(searchRecipes(list, 'brunch').map((r) => r.id)).toEqual(['Shakshuka'])
  })

  it('reads a hashtag as the tag', () => {
    expect(searchRecipes(list, '#vegetarian').map((r) => r.id)).toEqual(['Shakshuka'])
    expect(searchRecipes(list, '#').map((r) => r.id)).toHaveLength(3)
  })

  it('ignores accents and needs every word', () => {
    expect(searchRecipes(list, 'creme brulee').map((r) => r.id)).toEqual(['Crème brûlée'])
    expect(searchRecipes(list, 'egg feta').map((r) => r.id)).toEqual(['Shakshuka'])
    expect(searchRecipes(list, 'egg chocolate')).toEqual([])
  })
})
