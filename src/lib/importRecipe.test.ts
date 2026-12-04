import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({
  isNative: false,
  fetchText: vi.fn<(url: string, opts?: { corsProxy?: string }) => Promise<string>>(),
}))
vi.mock('./platform', () => ({
  get isNative() {
    return platform.isNative
  },
  fetchText: (url: string, opts?: { corsProxy?: string }) => platform.fetchText(url, opts),
}))

import {
  ImportError, decodeEntities, draftToRecipe, firstUrl, groupHeading, importFromText, importFromUrl,
  ingredientsToText, isJustUrl, normalizeUrl, previewText, sourceNameFor, stepsToText, stripStepNumber,
  textToIngredients, textToSteps,
} from './importRecipe'

const INSTAGRAM_CAPTION = `🍋 Lemon Garlic Butter Pasta 🍝✨
The easiest 20 minute dinner!! Save this for later 📌

INGREDIENTS 👇
• 250g spaghetti
• 3 tbsp butter
• 4 cloves garlic, minced
• Zest and juice of 1 lemon
• 1/2 cup grated parmesan
• Salt & pepper to taste

METHOD:
1. Cook the spaghetti in salted water for 10 minutes.
2. Melt the butter in a pan and fry the garlic for 1 minute.
3. Toss in the pasta with the lemon and parmesan.
4. Season and serve straight away 😍

#pasta #easyrecipes #dinnerideas #lemon #foodie`

describe('links', () => {
  it('finds the first link and trims trailing punctuation', () => {
    expect(firstUrl('Look at this: https://example.com/pie.')).toBe('https://example.com/pie')
    expect(firstUrl('(see https://en.wikipedia.org/wiki/Pie_(disambiguation))')).toBe('https://en.wikipedia.org/wiki/Pie_(disambiguation)')
    expect(firstUrl('Check out this video! https://vm.tiktok.com/ZMabc123/ #recipe')).toBe('https://vm.tiktok.com/ZMabc123/')
    expect(firstUrl('no link here')).toBeNull()
    expect(firstUrl('')).toBeNull()
  })

  it('normalizes what people type in the link field', () => {
    expect(normalizeUrl('  https://www.bbcgoodfood.com/recipes/x  ')).toBe('https://www.bbcgoodfood.com/recipes/x')
    expect(normalizeUrl('seriouseats.com/best-chili')).toBe('https://seriouseats.com/best-chili')
    expect(normalizeUrl('Pancakes https://example.com/p')).toBe('https://example.com/p')
    expect(normalizeUrl('just some words')).toBeNull()
    expect(normalizeUrl('pancakes')).toBeNull()
    expect(normalizeUrl('')).toBeNull()
  })

  it('knows when pasted text is only a link', () => {
    expect(isJustUrl('https://www.instagram.com/p/C1abc/?igsh=xyz')).toBe(true)
    expect(isJustUrl('  https://example.com/a \n')).toBe(true)
    expect(isJustUrl('Lovely https://example.com/a')).toBe(false)
    expect(isJustUrl('2 cups flour')).toBe(false)
  })

  it('names sources nicely', () => {
    expect(sourceNameFor('https://www.seriouseats.com/x')).toBe('seriouseats.com')
    expect(sourceNameFor('https://www.tiktok.com/@chefjo/video/123')).toBe('@chefjo')
    expect(sourceNameFor('nope')).toBeNull()
  })

  it('decodes HTML entities', () => {
    expect(decodeEntities('Mac &amp; cheese &#8211; the best&#x21; &quot;yum&quot;')).toBe('Mac & cheese – the best! "yum"')
  })
})

describe('importFromUrl', () => {
  beforeEach(() => {
    platform.isNative = false
    platform.fetchText.mockReset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects things that are not links', async () => {
    await expect(importFromUrl('hello there')).rejects.toMatchObject({ kind: 'invalid' })
    expect(platform.fetchText).not.toHaveBeenCalled()
  })

  it('explains CORS failures in a plain browser calmly', async () => {
    platform.fetchText.mockRejectedValue(new TypeError('Failed to fetch'))
    const err = await importFromUrl('https://www.example.com/recipe').catch((e) => e)
    expect(err).toBeInstanceOf(ImportError)
    expect(err.kind).toBe('blocked')
    expect(err.message).toMatch(/paste the recipe text/i)
    expect(err.message).not.toMatch(/TypeError|fetch/)
  })

  it('says the page could not be opened in the native app', async () => {
    platform.isNative = true
    platform.fetchText.mockRejectedValue(new Error('example.com refused the request (HTTP 403).'))
    await expect(importFromUrl('https://example.com/r')).rejects.toMatchObject({ kind: 'unreachable' })
  })

  it('treats an HTTP error in the browser as unreachable, not blocked', async () => {
    platform.fetchText.mockRejectedValue(new Error('example.com refused the request (HTTP 404).'))
    await expect(importFromUrl('https://example.com/r')).rejects.toMatchObject({ kind: 'unreachable' })
  })

  it('notices being offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await expect(importFromUrl('https://example.com/r')).rejects.toMatchObject({ kind: 'offline' })
    expect(platform.fetchText).not.toHaveBeenCalled()
  })

  it('passes the CORS proxy through', async () => {
    platform.fetchText.mockResolvedValue('<html></html>')
    await importFromUrl('https://example.com/r', 'https://proxy.test/?url=').catch(() => null)
    expect(platform.fetchText).toHaveBeenCalledWith('https://example.com/r', { corsProxy: 'https://proxy.test/?url=' })
  })

  it('reports pages without a recipe', async () => {
    platform.fetchText.mockResolvedValue('<html><head><title>About us</title></head><body><p>We are a company.</p></body></html>')
    await expect(importFromUrl('https://example.com/about')).rejects.toMatchObject({ kind: 'notfound' })
  })

  it('reads JSON-LD recipes and fills in the source', async () => {
    const ld = {
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Weeknight Chili',
      image: ['/img/chili.jpg'],
      recipeYield: '6 servings',
      recipeIngredient: ['2 tbsp olive oil', '1 onion, chopped', '500 g beef mince', '1 can kidney beans'],
      recipeInstructions: [
        { '@type': 'HowToStep', text: 'Fry the onion in the oil for 5 minutes.' },
        { '@type': 'HowToStep', text: 'Add the beef and brown it.' },
        { '@type': 'HowToStep', text: 'Stir in the beans and simmer for 30 minutes.' },
      ],
    }
    platform.fetchText.mockResolvedValue(
      `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`,
    )
    const r = await importFromUrl('https://www.chilifans.com/chili')
    expect(r.title).toBe('Weeknight Chili')
    expect(r.ingredients).toHaveLength(4)
    expect(r.steps).toHaveLength(3)
    expect(r.sourceUrl).toBe('https://www.chilifans.com/chili')
    expect(r.sourceName).toBeTruthy()
    if (r.image) expect(r.image).toMatch(/^https:\/\/www\.chilifans\.com\/img\/chili\.jpg/)
  })

  it('falls back to the caption of a social post', async () => {
    // As Instagram serves it: the caption in quotes, HTML-escaped inside the attribute.
    const escaped = `"${INSTAGRAM_CAPTION}"`.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;')
    const caption = `1,234 likes, 56 comments - lemonkitchen on March 3, 2025: ${escaped}`
    platform.fetchText.mockResolvedValue(
      `<html><head>
        <meta property="og:title" content="Lemon Kitchen on Instagram: &quot;Lemon pasta&quot;">
        <meta property="og:image" content="https://cdn.example.com/p.jpg">
        <meta property="og:description" content="${caption}">
      </head><body></body></html>`,
    )
    const r = await importFromUrl('https://www.instagram.com/p/C1abc/')
    expect(r.ingredients.length).toBeGreaterThanOrEqual(5)
    expect(r.steps.length).toBeGreaterThanOrEqual(3)
    expect(r.image).toBe('https://cdn.example.com/p.jpg')
    expect(r.sourceUrl).toBe('https://www.instagram.com/p/C1abc/')
    expect(r.sourceName).toBe('@lemonkitchen')
  })
})

describe('importFromText', () => {
  it('parses a messy Instagram caption', () => {
    const r = importFromText(INSTAGRAM_CAPTION)
    expect(r.title).toMatch(/Lemon Garlic Butter Pasta/)
    expect(r.title).not.toMatch(/[🍋🍝✨]/u)
    expect(r.ingredients.length).toBe(6)
    const names = r.ingredients.map((i) => i.name.toLowerCase()).join(' | ')
    expect(names).toContain('spaghetti')
    expect(names).toContain('garlic')
    expect(names).not.toMatch(/#pasta|ingredients/)
    const spaghetti = r.ingredients.find((i) => /spaghetti/i.test(i.name))!
    expect(spaghetti.quantity).toBe(250)
    expect(spaghetti.unit).toBe('g')
    expect(r.steps.length).toBe(4)
    expect(r.steps[0].text).toMatch(/^Cook the spaghetti/)
    expect(r.steps.map((s) => s.text).join(' ')).not.toMatch(/#easyrecipes/)
  })

  it('uses a link in the text as the source', () => {
    const r = importFromText(`Granny's scones\nhttps://www.instagram.com/p/xyz/\n\n2 cups flour\n1 tbsp baking powder\n\nMix and bake for 12 minutes.`)
    expect(r.sourceUrl).toBe('https://www.instagram.com/p/xyz/')
    expect(r.sourceName).toBe('instagram.com')
    expect(r.ingredients.map((i) => i.raw).join(' ')).not.toMatch(/https?:/)
  })

  it('keeps a source handed over from a failed link import', () => {
    const r = importFromText('2 eggs\n1 cup milk', { sourceUrl: 'https://example.com/r' })
    expect(r.sourceUrl).toBe('https://example.com/r')
  })

  it('throws a friendly error for blank text', () => {
    expect(() => importFromText('   \n ')).toThrow(ImportError)
  })

  it('summarises for the live preview', () => {
    const p = previewText(INSTAGRAM_CAPTION)
    expect(p.ingredients).toBe(6)
    expect(p.steps).toBe(4)
    expect(p.title).toBeTruthy()
    expect(previewText('')).toEqual({ title: null, ingredients: 0, steps: 0 })
  })
})

describe('draftToRecipe', () => {
  it('gives ids and sensible defaults', () => {
    const d = draftToRecipe({
      title: '  Toast ',
      ingredients: [{ raw: '2 slices bread', quantity: 2, unit: null, name: 'slices bread' }],
      steps: [{ text: 'Toast it.' }, { text: '  ' }],
      tags: ['#Breakfast', 'breakfast', 'Quick'],
      sourceUrl: 'https://www.toast.com/x',
    })
    expect(d.title).toBe('Toast')
    expect(d.servings).toBe(4)
    expect(d.ingredients![0].id).toBeTruthy()
    expect(d.steps).toHaveLength(1)
    expect(d.steps![0].id).toBeTruthy()
    expect(d.tags).toEqual(['breakfast', 'quick'])
    expect(d.sourceName).toBe('toast.com')
    expect(d.collectionIds).toEqual([])
    expect(draftToRecipe({ ingredients: [], steps: [] }).title).toBe('Untitled recipe')
  })
})

describe('editor text <-> lists', () => {
  it('spots group headings', () => {
    expect(groupHeading('For the sauce:')).toBe('For the sauce')
    expect(groupHeading('Sauce:')).toBe('Sauce')
    expect(groupHeading('For the dough')).toBe('For the dough')
    expect(groupHeading('## Topping')).toBe('Topping')
    expect(groupHeading('FOR THE GLAZE:')).toBe('For the glaze')
    expect(groupHeading('2 cups flour')).toBeNull()
    expect(groupHeading('Note: this keeps for a week in the fridge if covered well.')).toBeNull()
  })

  it('turns ingredient text into grouped ingredients', () => {
    const ings = textToIngredients('2 cups flour\n• 1 tsp salt\n\nFor the glaze:\n1 cup icing sugar\n2 tbsp lemon juice')
    expect(ings.map((i) => i.raw)).toEqual(['2 cups flour', '1 tsp salt', '1 cup icing sugar', '2 tbsp lemon juice'])
    expect(ings.map((i) => i.group ?? null)).toEqual([null, null, 'For the glaze', 'For the glaze'])
    expect(ings[0].quantity).toBe(2)
    expect(new Set(ings.map((i) => i.id)).size).toBe(4)
  })

  it('keeps ids for unchanged lines', () => {
    const first = textToIngredients('2 cups flour\n1 tsp salt\n3 eggs')
    const next = textToIngredients('2 cups flour\n3 eggs\n1 cup milk', first)
    expect(next[0].id).toBe(first[0].id)
    expect(next[1].id).toBe(first[2].id)
    expect(first.map((i) => i.id)).not.toContain(next[2].id)
    // duplicates map one-to-one
    const dup = textToIngredients('1 egg\n1 egg', textToIngredients('1 egg'))
    expect(dup[0].id).not.toBe(dup[1].id)
  })

  it('hides list bullets from imported lines but keeps their ids', () => {
    const imported = importFromText(INSTAGRAM_CAPTION).ingredients.map((i, n) => ({ ...i, id: 'i' + n }))
    const text = ingredientsToText(imported)
    expect(text.split('\n')[0]).toBe('250g spaghetti')
    expect(text).not.toMatch(/•/)
    expect(textToIngredients(text, imported).map((i) => i.id)).toEqual(imported.map((i) => i.id))
  })

  it('round-trips ingredients through text', () => {
    const ings = textToIngredients('2 cups flour\n\nFor the glaze:\n1 cup icing sugar')
    const text = ingredientsToText(ings)
    expect(text).toBe('2 cups flour\n\nFor the glaze:\n1 cup icing sugar')
    const again = textToIngredients(text, ings)
    expect(again.map((i) => i.id)).toEqual(ings.map((i) => i.id))
  })

  it('strips step numbers', () => {
    expect(stripStepNumber('1. Mix')).toBe('Mix')
    expect(stripStepNumber('Step 2: Bake')).toBe('Bake')
    expect(stripStepNumber('3) Cool')).toBe('Cool')
    expect(stripStepNumber('- Serve')).toBe('Serve')
    expect(stripStepNumber('2 eggs go in first')).toBe('2 eggs go in first')
  })

  it('turns step text into steps', () => {
    const steps = textToSteps('1. Heat the oven.\n2. Mix the flour\nand the sugar.\n\nFor the glaze:\nWhisk for 2 minutes.\nStep 4 - Drizzle.')
    expect(steps.map((s) => s.text)).toEqual(['Heat the oven.', 'Mix the flour and the sugar.', 'Whisk for 2 minutes.', 'Drizzle.'])
    expect(steps.map((s) => s.group ?? null)).toEqual([null, null, 'For the glaze', 'For the glaze'])
  })

  it('round-trips steps and keeps ids', () => {
    const steps = textToSteps('Heat the oven.\n\nMake the glaze:\nWhisk it.')
    const text = stepsToText(steps)
    expect(text).toBe('Heat the oven.\n\nMake the glaze:\nWhisk it.')
    const again = textToSteps(text, steps)
    expect(again.map((s) => s.id)).toEqual(steps.map((s) => s.id))
    expect(again.map((s) => s.group ?? null)).toEqual([null, 'Make the glaze'])
  })
})
