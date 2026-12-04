import { describe, expect, it } from 'vitest'
import { readTranscript, recipeFromTranscript, titleFromCaption } from './transcript'

// Subtitle lines as a cooking video says them: no punctuation, fillers, an intro and a sign-off.
const SPOKEN = [
  'this is the easiest mug cake you will ever make',
  "let's get started",
  'so grab 40g of oat flour 1 tbsp of cocoa powder',
  'half a teaspoon of baking powder and 2 eggs',
  'then what you wanna do is whisk it all together with a splash of uh milk',
  'now you want to do this in 2 stages',
  'pop it in the microwave for 90 seconds',
  'and finally top with a pinch of sea salt',
  'follow me for more easy desserts',
].join('\n')

describe('reading a spoken recipe', () => {
  it('finds the amounts that are ingredients', () => {
    const { ingredients } = readTranscript(SPOKEN)
    expect(ingredients).toEqual([
      '40 g oat flour',
      '1 tbsp cocoa powder',
      'half a teaspoon baking powder',
      'a splash of milk',
      'a pinch of sea salt',
      '2 eggs',
    ])
  })

  it('keeps the instructions, tidied, and drops intros and sign-offs', () => {
    expect(readTranscript(SPOKEN).steps).toEqual([
      'Whisk it all together with a splash of milk.',
      'Pop it in the microwave for 90 seconds.',
      'Top with a pinch of sea salt.',
    ])
  })

  it('does not read times and counts as ingredients', () => {
    const { ingredients } = readTranscript('do this in 2 stages\nbake for 20 minutes\nrepeat 3 times')
    expect(ingredients).toEqual([])
  })

  it('makes a draft recipe, or nothing when it does not sound like one', () => {
    const r = recipeFromTranscript(SPOKEN, 'Mug cake')!
    expect(r.title).toBe('Mug cake')
    expect(r.ingredients[0]).toMatchObject({ quantity: 40, unit: 'g', name: 'oat flour' })
    expect(r.steps).toHaveLength(3)
    expect(recipeFromTranscript('hey guys welcome back\ntoday we are going to the market')).toBeNull()
  })
})

describe('titles from captions', () => {
  it('drops hashtags, mentions and emoji', () => {
    expect(titleFromCaption('Low calorie cookie dough 🤤 #lowcalorie #cookiedough')).toBe('Low calorie cookie dough')
    expect(titleFromCaption('Dinner with @chef ✨🍝 #pasta')).toBe('Dinner with')
    expect(titleFromCaption('#fyp #food')).toBeUndefined()
  })
})
