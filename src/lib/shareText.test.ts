import { describe, expect, it } from 'vitest'
import type { PlanEntry } from '../types'
import { FULL_LIMIT, planText, recipesText, recipeText } from './shareText'

const recipe = (title: string, url?: string) => ({
  title,
  sourceUrl: url ?? null,
  ingredients: [{ id: 'i', raw: '2 eggs', name: 'eggs', quantity: 2, unit: null }],
  steps: [{ id: 's', text: 'Cook the eggs.' }],
})

describe('share text', () => {
  it('writes one recipe with its ingredients, steps and link', () => {
    expect(recipeText(recipe('Eggs', 'https://example.com/eggs'))).toBe('Eggs\n\n• 2 eggs\n\n1. Cook the eggs.\n\nhttps://example.com/eggs')
  })

  it('writes several recipes in full under a heading', () => {
    const t = recipesText([recipe('Eggs'), recipe('Toast')])
    expect(t.startsWith('2 recipes\n\nEggs\n')).toBe(true)
    expect(t).toContain('\n\nToast\n\n• 2 eggs')
  })

  it('lists a big set by title and link', () => {
    const many = Array.from({ length: FULL_LIMIT + 1 }, (_, i) => recipe(`R${i}`, i === 0 ? 'https://x.dev/r0' : undefined))
    const t = recipesText(many, 'Baking')
    expect(t.split('\n')).toEqual(['Baking', '', '• R0 https://x.dev/r0', ...many.slice(1).map((r) => `• ${r.title}`)])
  })

  it('writes the plan day by day, meals in order, skipping empty days', () => {
    const plan: PlanEntry[] = [
      { id: 'a', date: '2026-12-08', slot: 'dinner', recipeId: 'r1', order: 0 },
      { id: 'b', date: '2026-12-08', slot: 'breakfast', recipeId: null, note: 'Pancakes out', order: 1 },
      { id: 'c', date: '2026-12-09', slot: 'dinner', recipeId: 'gone', order: 0 },
    ]
    const t = planText('This week', ['2026-12-07', '2026-12-08', '2026-12-09'], plan, { r1: { title: 'Curry' } })
    const lines = t.split('\n')
    expect(lines[0]).toBe('This week')
    expect(lines).toHaveLength(5)
    expect(lines[3]).toBe('• Breakfast: Pancakes out')
    expect(lines[4]).toBe('• Dinner: Curry')
  })

  it('has nothing to say about an empty plan', () => {
    expect(planText('This week', ['2026-12-07'], [], {})).toBe('')
  })
})
