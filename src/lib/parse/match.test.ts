import { describe, expect, it } from 'vitest'
import type { Ingredient } from '../../types'
import { parseIngredient } from './ingredient'
import { ingredientsInStep } from './match'

const list = (...lines: string[]): Ingredient[] => lines.map((l, i) => ({ id: String(i), ...parseIngredient(l) }))

describe('ingredientsInStep', () => {
  const ings = list(
    '3 large eggs', // 0
    '2 cloves garlic, minced', // 1
    '2 tbsp olive oil', // 2
    '1/2 cup kalamata olives', // 3
    '1 lb boneless skinless chicken thighs', // 4
    '2 cups chicken broth', // 5
    'Salt and pepper to taste', // 6
    '2 1/2 cups all-purpose flour', // 7
    '1 red onion, diced', // 8
    '4 green onions, sliced', // 9
    '1 cup grated Parmesan cheese', // 10
    'Juice of 1 lemon', // 11
  )

  it('matches plurals and singulars', () => {
    expect(ingredientsInStep('Whisk the eggs in a bowl.', ings)).toEqual([0])
    expect(ingredientsInStep('Crack in an egg.', ings)).toEqual([0])
  })

  it('matches the key noun of a name', () => {
    expect(ingredientsInStep('Add the garlic and cook until fragrant.', ings)).toEqual([1])
    expect(ingredientsInStep('Heat the oil in a skillet.', ings)).toEqual([2])
    expect(ingredientsInStep('Stir in the flour.', ings)).toEqual([7])
    expect(ingredientsInStep('Top with cheese.', ings)).toEqual([10])
    expect(ingredientsInStep('Squeeze over the lemon.', ings)).toEqual([11])
  })

  it('prefers full phrases and does not reuse their words', () => {
    expect(ingredientsInStep('Drizzle with olive oil.', ings)).toEqual([2])
    expect(ingredientsInStep('Scatter the olives over the top.', ings)).toEqual([3])
    expect(ingredientsInStep('Pour in the chicken broth.', ings)).toEqual([5])
  })

  it('matches modifiers when nothing else claims them, preferring cuts', () => {
    expect(ingredientsInStep('Season the chicken and sear.', ings)).toEqual([4])
    expect(ingredientsInStep('Add the broth and simmer.', ings)).toEqual([5])
  })

  it('splits "salt and pepper"', () => {
    expect(ingredientsInStep('Season with salt.', ings)).toEqual([6])
    expect(ingredientsInStep('Season generously with salt and pepper.', ings)).toEqual([6])
  })

  it('distinguishes onions by colour only through phrases', () => {
    expect(ingredientsInStep('Garnish with the green onions.', ings)).toEqual([9])
    expect(ingredientsInStep('Add the red onion.', ings)).toEqual([8])
    expect(ingredientsInStep('Saute the onions.', ings)).toEqual([8, 9])
  })

  it('finds several ingredients in one step', () => {
    expect(ingredientsInStep('Whisk the eggs with the flour, garlic and a pinch of salt.', ings)).toEqual([0, 1, 6, 7])
  })

  it('ignores prep and size words', () => {
    expect(ingredientsInStep('Cut everything into large pieces.', ings)).toEqual([])
    expect(ingredientsInStep('Preheat the oven to 200C.', ings)).toEqual([])
    expect(ingredientsInStep('Let it rest until red-hot.', list('1 red bell pepper'))).toEqual([])
  })

  it('matches duplicate ingredients', () => {
    const dup = list('2 tbsp olive oil', '1 tbsp olive oil, for drizzling', '1 cup sugar', '2 tbsp sugar')
    expect(ingredientsInStep('Drizzle with olive oil.', dup)).toEqual([0, 1])
    expect(ingredientsInStep('Add the sugar.', dup)).toEqual([2, 3])
  })

  it('handles names made of stop-ish words', () => {
    expect(ingredientsInStep('Add the cloves.', list('4 whole cloves'))).toEqual([0])
    expect(ingredientsInStep('Add the bay leaves.', list('2 bay leaves'))).toEqual([0])
  })

  it('handles empty input', () => {
    expect(ingredientsInStep('', ings)).toEqual([])
    expect(ingredientsInStep('Add eggs', [])).toEqual([])
  })
})
