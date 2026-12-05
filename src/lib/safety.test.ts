import { describe, expect, it } from 'vitest'
import type { Collection, Recipe } from '../types'
import { describe as counts, emptiesCookbooks, planCookbookRestore, prune, type SnapshotMeta } from './safety'

const book = (id: string, name: string, order = 0): Collection => ({ id, name, color: '#888', order, createdAt: 0 })
const recipe = (id: string, collectionIds: string[]): Recipe =>
  ({ id, title: id, servings: 4, ingredients: [], steps: [], tags: [], collectionIds, favorite: false, timesCooked: 0, createdAt: 0, updatedAt: 0 }) as Recipe

describe('earlier copies', () => {
  it('counts recipes and how many are filed', () => {
    expect(counts({ recipes: { a: recipe('a', ['w']), b: recipe('b', []), c: recipe('c', ['gone']) }, collections: { w: book('w', 'Weeknight') } })).toEqual({ recipes: 3, cookbooks: 1, filed: 1 })
  })

  it('keeps the newest daily copies and the newest event copies', () => {
    const list: SnapshotMeta[] = Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, at: i, reason: 'daily', recipes: 1, cookbooks: 1, filed: 1 }))
    list.push(...Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, at: 100 + i, reason: 'sync' as const, recipes: 1, cookbooks: 1, filed: 1 })))
    const { keep, drop } = prune(list)
    expect(keep.map((m) => m.id)).toEqual(['s5', 's4', 's3', 's2', 'd9', 'd8', 'd7', 'd6'])
    expect(drop).toHaveLength(8)
  })

  it('notices a change that takes several recipes out of their cookbooks', () => {
    const mine = { recipes: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => [id, recipe(id, ['w'])])) }
    const emptied = { recipes: { put: ['a', 'b', 'c', 'd', 'e'].map((id) => recipe(id, [])) } }
    expect(emptiesCookbooks(mine, emptied)).toBe(true)
    expect(emptiesCookbooks(mine, { recipes: { put: [recipe('a', []), recipe('b', ['w', 'x'])] } })).toBe(false)
    expect(emptiesCookbooks(mine, {})).toBe(false)
  })

  it('puts recipes back without taking any out, and brings deleted cookbooks back', () => {
    const now = {
      recipes: { a: recipe('a', []), b: recipe('b', ['date']), c: recipe('c', ['w']) },
      collections: { w: book('w', 'Weeknight', 0), date: book('date', 'Date night', 1) },
    }
    const snap = {
      recipes: { a: recipe('a', ['w', 'soups']), b: recipe('b', ['w']), c: recipe('c', ['w']), gone: recipe('gone', ['w']) },
      collections: { w: book('w', 'Weeknight', 0), soups: book('soups', 'Soups', 3) },
    }
    const plan = planCookbookRestore(now, snap)
    expect(plan.recipes).toEqual({ a: ['w', 'soups'], b: ['date', 'w'] })
    expect(plan.collections.map((c) => [c.id, c.order])).toEqual([['soups', 2]])
  })

  it('matches a cookbook re-created under the same name', () => {
    const now = { recipes: { a: recipe('a', []) }, collections: { new1: book('new1', 'weeknight') } }
    const snap = { recipes: { a: recipe('a', ['old']) }, collections: { old: book('old', 'Weeknight') } }
    const plan = planCookbookRestore(now, snap)
    expect(plan.recipes).toEqual({ a: ['new1'] })
    expect(plan.collections).toEqual([])
  })
})
