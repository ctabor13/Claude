import { describe, expect, it } from 'vitest'
import { servingCheck, yieldFromText } from './yield'

const base = { tags: [], description: '', notes: '', steps: [] as { id: string; text: string }[] }

describe('does it really make that many?', () => {
  it('reads what a recipe says it makes', () => {
    expect(yieldFromText('Drop by spoonfuls onto wax paper. Makes about 5 dozen.')).toEqual({ n: 60, label: 'pieces', fromText: true })
    expect(yieldFromText('This yields 48 clusters')).toEqual({ n: 48, label: 'clusters', fromText: true })
    expect(yieldFromText('Makes 2 dozen cookies')).toEqual({ n: 24, label: 'cookies', fromText: true })
    // Times and amounts aren't yields.
    expect(yieldFromText('Cook on low for about 2 hours, stirring every 15 minutes. Add about 2 cups of chips.')).toBeNull()
  })

  it('questions crockpot candy at 4 servings and suggests pieces', () => {
    const candy = { ...base, title: 'Crockpot Candy', servings: 4, servingsGuessed: true }
    const c = servingCheck(candy, 3293)!
    expect(c.total).toBe(13172)
    expect(c.suggestions[0].label).toBe('pieces')
    expect(c.suggestions[0].n).toBeGreaterThan(90)
    expect(c.suggestions[0].n % 6).toBe(0)
  })

  it('puts the recipe’s own count first', () => {
    const candy = { ...base, title: 'Crockpot Candy', servings: 4, steps: [{ id: 's', text: 'Let set for 1 hour. Makes about 6 dozen.' }] }
    expect(servingCheck(candy, 3293)!.suggestions[0]).toEqual({ n: 72, label: 'pieces', fromText: true })
  })

  it('leaves believable servings, and ones the cook confirmed, alone', () => {
    expect(servingCheck({ ...base, title: 'Chili', servings: 6 }, 520)).toBeNull()
    expect(servingCheck({ ...base, title: 'Lasagna', servings: 4, servingsGuessed: true }, 820)).toBeNull()
    expect(servingCheck({ ...base, title: 'Crockpot Candy', servings: 4, servingsGuessed: false }, 3293)).toBeNull()
  })

  it('asks sooner when the count was only a guess', () => {
    expect(servingCheck({ ...base, title: 'Pot Roast', servings: 4 }, 1100)).toBeNull()
    expect(servingCheck({ ...base, title: 'Pot Roast', servings: 4, servingsGuessed: true }, 1100)?.suggestions[0]).toEqual({ n: 7, label: 'servings' })
  })
})

describe('how many did you make?', () => {
  it('splits the same batch into the pieces the cook made', async () => {
    const { perServing, madeCount } = await import('./index')
    const calc = { v: 1, hash: 'x', per: { calories: 236, protein: 2.4 }, cost: 9.6, lines: [{ id: 'a', s: 'ok' as const, n: [5664, 58, 0, 0, 0, 0, 0] as [number, number, number, number, number, number, number] }], at: 0 }
    const asWritten = { servings: 24, nutritionCalc: calc }
    expect(perServing(asWritten)!.per.calories).toBe(236)
    const made36 = { ...asWritten, madeYield: 36 }
    expect(madeCount(made36)).toBe(36)
    expect(perServing(made36)!.per.calories).toBeCloseTo(157.33, 1)
    expect(perServing(made36)!.cost).toBeCloseTo(0.2667, 3)
    // The recipe's own figure follows too.
    expect(perServing({ servings: 24, nutrition: { calories: 240 }, madeYield: 12 })!.per.calories).toBe(480)
  })
})

describe('the recipe’s own word for its pieces', () => {
  it('calls crockpot candy clusters when the recipe does', () => {
    const candy = { ...base, title: 'Crockpot Candy', servings: 4, description: 'Salty roasted peanuts slow-melted with almond bark and chocolate, scooped into sweet bite-size clusters finished with sea salt.' }
    expect(servingCheck(candy, 3293)!.suggestions.map((s) => s.label)).toEqual(['clusters', 'clusters'])
  })
})

describe('a count the recipe never gave', () => {
  it('is worked out, not asked, unless the recipe gave one', async () => {
    const { unknownCount } = await import('./yield')
    expect(unknownCount({ servings: 4, servingsGuessed: true })).toBe(true)
    // an older import, still on the importer's default
    expect(unknownCount({ servings: 4 })).toBe(true)
    expect(unknownCount({ servings: 6 })).toBe(false)
    expect(unknownCount({ servings: 4, servingsGuessed: false })).toBe(false)
    expect(unknownCount({ servings: 4, madeYield: 30 })).toBe(false)
  })
})
