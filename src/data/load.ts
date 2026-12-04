// Turns the bundled sample recipes into first-launch app data.
import type { Data } from '../store/data'
import type { Collection, Ingredient, MealSlot, PlanEntry, Recipe, Settings, Step } from '../types'
import { addDays, toKey } from '../lib/dates'
import { parseIngredient } from '../lib/parse'
import { seedCollections, seedRecipes } from './seed'

export function buildSeed(settings: Settings): Data {
  const now = Date.now()
  const collections: Record<string, Collection> = {}
  const colId: Record<string, string> = {}
  seedCollections.forEach((c, i) => {
    const id = 'c_' + c.key
    colId[c.key] = id
    collections[id] = { id, name: c.name, color: c.color, icon: c.icon, order: i, createdAt: now - i }
  })

  const recipes: Record<string, Recipe> = {}
  seedRecipes.forEach((s, idx) => {
    const id = 'r_' + s.key
    let group: string | null = null
    const ingredients: Ingredient[] = []
    s.ingredients.forEach((line, i) => {
      if (typeof line !== 'string') {
        group = line.group
        return
      }
      ingredients.push({ ...parseIngredient(line, group), id: `${id}_i${i}` })
    })
    group = null
    const steps: Step[] = []
    s.steps.forEach((line, i) => {
      if (typeof line !== 'string') {
        group = line.group
        return
      }
      steps.push({ id: `${id}_s${i}`, text: line, group })
    })
    recipes[id] = {
      id,
      title: s.title,
      description: s.description,
      image: 'cover:' + s.key,
      imageColor: s.imageColor,
      sourceName: s.sourceName,
      sourceUrl: null,
      servings: s.servings,
      servingsLabel: s.servingsLabel,
      prepMinutes: s.prepMinutes,
      cookMinutes: s.cookMinutes,
      totalMinutes: s.totalMinutes,
      ingredients,
      steps,
      tags: s.tags,
      cuisine: s.cuisine,
      course: s.course,
      collectionIds: s.collections.map((k) => colId[k]).filter(Boolean),
      favorite: !!s.favorite,
      rating: s.rating ?? null,
      notes: s.notes,
      nutrition: s.nutrition,
      timesCooked: s.timesCooked ?? 0,
      lastCookedAt: s.timesCooked ? now - (idx + 1) * 86400000 * 3 : null,
      // stagger so "recently added" has a natural order
      createdAt: now - idx * 3600_000,
      updatedAt: now - idx * 3600_000,
    }
  })

  // A few meals already planned this week, so the planner opens mid-use.
  const ids = Object.keys(recipes)
  const pick = (want: string[], fallback: number) =>
    want.map((w) => 'r_' + w).find((id) => recipes[id]) ?? ids[fallback % ids.length]
  const today = new Date()
  const planned: [number, MealSlot, string][] = [
    [0, 'dinner', pick(['thai-green-curry', 'green-curry'], 2)],
    [1, 'breakfast', pick(['overnight-oats'], 6)],
    [1, 'dinner', pick(['lemon-garlic-butter-salmon', 'salmon'], 3)],
    [2, 'dinner', pick(['spaghetti-carbonara', 'carbonara'], 9)],
    [4, 'dinner', pick(['birria-tacos', 'birria-style-beef-tacos'], 7)],
  ]
  const plan: PlanEntry[] = ids.length
    ? planned.map(([d, slot, recipeId], i) => ({
        id: 'p_seed' + i,
        date: toKey(addDays(today, d)),
        slot,
        recipeId,
        note: null,
        servings: null,
        order: i,
      }))
    : []

  return { version: 1, recipes, collections, plan, groceries: [], settings }
}
