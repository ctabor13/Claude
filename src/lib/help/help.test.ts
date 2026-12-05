import { describe, expect, it } from 'vitest'
import { findTerms, recipeTerms, stepTerms, TERMS, verbForms } from './terms'
import { GLOSSARY } from './glossary'
import { explainPrompt, recipeContext, suggestedQuestions, swappable } from './context'
import { answerParts, blocks, inline } from './answer'
import { SYSTEM } from './ask'
import type { Ingredient, Recipe, Step } from '../../types'

const found = (text: string) => findTerms(text).map((h) => `${h.id}:${text.slice(h.start, h.end)}`)
const ids = (text: string) => findTerms(text).map((h) => h.id)

describe('spotting techniques', () => {
  it('finds a term in its forms', () => {
    expect(found('Fold in the flour. Keep folding; the folded batter folds easily.')).toEqual(['fold:Fold', 'fold:folding', 'fold:folded', 'fold:folds'])
    expect(ids('Sear it, then seared again while searing')).toEqual(['sear', 'sear', 'sear'])
    expect(ids('Braise, braised, braising, braises')).toEqual(['braise', 'braise', 'braise', 'braise'])
    expect(ids('emulsify, emulsified, emulsifies, an emulsion')).toEqual(['emulsify', 'emulsify', 'emulsify', 'emulsify'])
    expect(ids('caramelize, caramelised, caramelizing')).toEqual(['caramelize', 'caramelize', 'caramelize'])
    expect(ids('Butterfly the chicken; butterflied shrimp')).toEqual(['butterfly', 'butterfly'])
    expect(ids('Zest the lime and add the zested peel')).toEqual(['zest', 'zest'])
  })

  it('never inside another word', () => {
    expect(ids('Unfold the towel, a twofold increase, a manifold')).toEqual([])
    expect(ids('Bring the eggs to room temperature')).toEqual([])
    expect(ids('Preheat the oven; it searches fast; a researcher')).toEqual([])
    expect(ids('An ovenproof dish, waterproof gloves')).toEqual([])
    expect(ids('Put on a sweater. Use a rendering engine')).toEqual(['render'])
  })

  it('only where the word is the technique', () => {
    expect(ids('Add the heavy cream and cream cheese')).toEqual([])
    expect(found('Cream the softened butter and sugar until fluffy')).toEqual(['cream:Cream'])
    expect(found('Cream together butter and brown sugar')).toEqual(['cream:Cream'])
    expect(ids('Reduce the heat to low and simmer until thick')).toEqual([])
    expect(ids('Reduce heat; reduce oven temperature')).toEqual([])
    expect(found('Simmer and reduce by half, then let it reduce a little more')).toEqual(['reduce:reduce', 'reduce:reduce'])
    expect(ids('A red velvet cake')).toEqual([])
    expect(ids('Velvet the chicken; velveting keeps it tender')).toEqual(['velvet', 'velvet'])
    expect(ids('Fold the tortilla in half. Fold it over.')).toEqual([])
    expect(ids('Fold the egg whites into the batter')).toEqual(['fold'])
  })

  it('prefers the longer phrase where two overlap', () => {
    expect(found('Reverse sear the steak')).toEqual(['reverse-sear:Reverse sear'])
    expect(found('Do 4 sets of stretch and folds')).toEqual(['stretch-fold:stretch and folds'])
    expect(found('Plunge into an ice water bath')).toEqual(['ice-bath:ice water bath'])
    expect(found('Bake in a water bath')).toEqual(['water-bath:water bath'])
  })

  it('reads accents and phrases', () => {
    expect(ids('Flambé the brandy, then the flambéed pan')).toEqual(['flambe', 'flambe'])
    expect(found('Whip to stiff peaks, or soft-to-firm peaks')).toEqual(['peaks:stiff peaks', 'peaks:soft-to-firm peaks'])
    expect(found('Cook until al dente')).toEqual(['al-dente:al dente'])
    expect(found('until it coats the back of a spoon')).toEqual(['nappe:coats the back of a spoon'])
    expect(found('Cut in the cold butter')).toEqual(['cut-in:Cut in the cold butter'])
    expect(found('Make a roux; whisk in the slurry')).toEqual(['roux:roux', 'slurry:slurry'])
    expect(found('Cook sous-vide at 135°F')).toEqual(['sous-vide:sous-vide'])
  })

  it('builds verb forms', () => {
    expect(verbForms('fold')).toBe('fold(?:s|ed|ing)?')
    expect(verbForms('braise')).toBe('brais(?:e|es|ed|ing)')
    expect(verbForms('blanch')).toBe('blanch(?:es|ed|ing)?')
    expect(verbForms('clarify')).toBe('clarif(?:y|ies|ied|ying)')
  })

  it('lists a recipe’s techniques with the steps they are in', () => {
    const r = {
      steps: [{ text: 'Render the guanciale.' }, { text: 'Cook the pasta al dente.' }, { text: 'Temper the eggs, then render a little more fat.' }],
      ingredients: [{ raw: '1 lemon, zested' }, { raw: '1 cup blanched almonds' }],
    }
    expect(recipeTerms(r)).toEqual([
      { id: 'render', label: 'Render fat', steps: [0, 2], inIngredients: false },
      { id: 'al-dente', label: 'Al dente', steps: [1], inIngredients: false },
      { id: 'temper', label: 'Temper', steps: [2], inIngredients: false },
      // blanched almonds are bought that way: not a technique to do
      { id: 'zest', label: 'Zest', steps: [], inIngredients: true },
    ])
    expect(stepTerms('Temper the eggs, then temper again')).toEqual(['temper'])
  })

  it('has a glossary entry for every term', () => {
    for (const t of TERMS) {
      const g = GLOSSARY[t.id]
      expect(g, t.id).toBeTruthy()
      expect(g.what.length).toBeGreaterThan(30)
      expect(g.why.length).toBeGreaterThan(15)
      expect(g.mistake.length).toBeGreaterThan(15)
      expect(g.watch).toMatch(/\w/)
    }
    expect(Object.keys(GLOSSARY).sort()).toEqual(TERMS.map((t) => t.id).sort())
  })

  it('writes no em dashes', () => {
    const text = JSON.stringify(GLOSSARY) + JSON.stringify(TERMS.map((t) => t.label)) + SYSTEM
    expect(text).not.toContain('—')
  })
})

/* -------------------------------------------------------------------------------------------- the Q&A context */

const ing = (raw: string, group?: string): Ingredient => ({ id: raw, raw, name: raw.replace(/^[\d/ ]+(?:cups?|tbsp|tsp|g|oz)?\s*/, ''), quantity: null, unit: null, group })
const step = (text: string, group?: string): Step => ({ id: text.slice(0, 8), text, group })

const carbonara: Recipe = {
  id: 'r1',
  title: 'Spaghetti Carbonara',
  description: 'Roman  classic,\nno cream.',
  servings: 4,
  prepMinutes: 10,
  cookMinutes: 20,
  totalMinutes: 30,
  cuisine: 'Italian',
  sourceName: 'Igloo Kitchen',
  ingredients: [ing('400 g spaghetti'), ing('150 g guanciale'), ing('4 egg yolks', 'For the sauce'), ing('50 g pecorino', 'For the sauce')],
  steps: [step('Boil the pasta until al dente.'), step('Render the guanciale.'), step('Temper the eggs with pasta water.', 'Finish')],
  tags: [],
  collectionIds: [],
  favorite: false,
  timesCooked: 0,
  notes: 'secret: I add more pepper',
  createdAt: 0,
  updatedAt: 0,
}

describe('what Claude is told', () => {
  it('gives the whole recipe: title, servings, times, ingredients and steps with their groups', () => {
    const c = recipeContext(carbonara)
    expect(c).toContain('Title: Spaghetti Carbonara')
    expect(c).toContain('Cuisine: Italian')
    expect(c).toContain('Makes: 4 servings')
    expect(c).toContain('Time: prep 10 min, cook 20 min, total 30 min')
    expect(c).toContain('Description: Roman classic, no cream.')
    expect(c).toMatch(/Ingredients:\n- 400 g spaghetti\n- 150 g guanciale\nFor the sauce:\n- 4 egg yolks\n- 50 g pecorino/)
    expect(c).toMatch(/Steps:\n1\. Boil the pasta until al dente\.\n2\. Render the guanciale\.\nFinish:\n3\. Temper the eggs/)
    expect(c.startsWith('<recipe>')).toBe(true)
    expect(c).toContain('The cook is reading the recipe.')
  })

  it('leaves out the private notes', () => {
    expect(recipeContext(carbonara)).not.toContain('secret')
  })

  it('says how much is being made when it is scaled', () => {
    expect(recipeContext(carbonara, { servings: 6 })).toContain('The cook is making 6 servings, so every amount is scaled by 1.5.')
    expect(recipeContext(carbonara, { servings: 4 })).not.toContain('scaled')
  })

  it('says which step the cook is on', () => {
    expect(recipeContext(carbonara, { step: 2, where: 'cook' })).toContain('The cook is in cook mode, on step 3 of 3: "Temper the eggs with pasta water."')
    expect(recipeContext(carbonara, { step: 0 })).toContain('The question is about step 1 of 3')
    expect(recipeContext(carbonara, { step: 9, where: 'cook' })).toContain('The cook is in cook mode, following the steps.')
  })

  it('copes with an empty recipe', () => {
    const c = recipeContext({ ...carbonara, ingredients: [], steps: [], servings: 0, cuisine: null, description: '', prepMinutes: null, cookMinutes: null, totalMinutes: null, sourceName: null })
    expect(c).toContain('Ingredients:\n(none listed)')
    expect(c).toContain('Steps:\n(none listed)')
    expect(c).not.toContain('Makes:')
  })

  it('asks for a step’s details', () => {
    expect(explainPrompt(carbonara, 2)).toMatch(/^Explain step 3 .*"Temper the eggs with pasta water\."/)
  })

  it('suggests questions about this recipe', () => {
    const q = suggestedQuestions(carbonara)
    expect(q).toContain('Can I make this ahead?')
    expect(q).toContain('Can I halve it?')
    expect(q.some((s) => /instead of (?:guanciale|pecorino|egg)/.test(s))).toBe(true)
    expect(suggestedQuestions({ ...carbonara, servings: 2 })).toContain('Can I double it?')
    expect(suggestedQuestions(carbonara, 1)[0]).toBe('What should step 2 look like when it’s done?')
    expect(swappable({ ingredients: [ing('salt'), ing('1 cup heavy cream')] })).toBe('heavy cream')
  })

  it('asks for short, practical, safe answers', () => {
    expect(SYSTEM).toMatch(/short/i)
    expect(SYSTEM).toMatch(/165°F \/ 74°C/)
    expect(SYSTEM).toMatch(/\[\[watch:/)
  })
})

describe('reading answers', () => {
  it('takes out suggested videos, also while the marker is still being written', () => {
    expect(answerParts('Whisk constantly.\n[[watch: how to temper eggs]]')).toEqual({ text: 'Whisk constantly.', videos: ['how to temper eggs'] })
    expect(answerParts('Whisk constantly.\n[[watch: how to tem')).toEqual({ text: 'Whisk constantly.', videos: [] })
    expect(answerParts('Done [').text).toBe('Done')
  })

  it('makes paragraphs, lists and bold', () => {
    expect(inline('Use **cold** butter')).toEqual([{ text: 'Use ' }, { text: 'cold', bold: true }, { text: ' butter' }])
    expect(blocks('Yes.\n\n- one\n- two\n1. first\n2. second\n## Tip\nok')).toEqual([
      { kind: 'p', parts: [{ text: 'Yes.' }] },
      { kind: 'ul', items: [[{ text: 'one' }], [{ text: 'two' }]] },
      { kind: 'ol', items: [[{ text: 'first' }], [{ text: 'second' }]] },
      { kind: 'p', parts: [{ text: 'Tip', bold: true }, { text: ' ' }, { text: 'ok' }] },
    ])
  })
})
