import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({
  isNative: false,
  fetchText: vi.fn<(url: string, opts?: { corsProxy?: string; desktop?: boolean }) => Promise<string>>(),
  /** Where a URL redirects to (short links); defaults to itself. */
  redirects: {} as Record<string, string>,
  fetchBlob: vi.fn<(url: string) => Promise<Blob>>(),
}))
vi.mock('./platform', () => ({
  get isNative() {
    return platform.isNative
  },
  fetchText: (url: string, opts?: { corsProxy?: string }) => platform.fetchText(url, opts),
  fetchPage: async (url: string, opts?: { corsProxy?: string }) => {
    const final = platform.redirects[url] ?? url
    return { text: await platform.fetchText(final, opts), url: final }
  },
  fetchBlob: (url: string) => platform.fetchBlob(url),
  fetchImage: (url: string) => platform.fetchBlob(url),
}))
vi.mock('./images', () => ({
  storeImage: vi.fn(async () => ({ ref: 'img:stored1', color: '#336699' })),
}))

import { tiktokPage } from './tiktok.fixture'
import {
  ImportError, decodeEntities, draftToRecipe, firstUrl, groupHeading, importFromText, importFromUrl, registerAiImport,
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

describe('importing from video links', () => {
  /** Answers fetchText by URL prefix; anything else fails like a blocked page. */
  const serve = (routes: Record<string, string>) =>
    platform.fetchText.mockImplementation(async (url: string) => {
      const hit = Object.keys(routes).find((k) => url.startsWith(k))
      if (hit == null) throw new Error(`${new URL(url).hostname} refused the request (HTTP 403).`)
      return routes[hit]
    })

  beforeEach(() => {
    platform.isNative = true
    platform.fetchText.mockReset()
    platform.fetchBlob.mockReset()
    platform.fetchBlob.mockRejectedValue(new Error('offline'))
    platform.redirects = {}
    registerAiImport(null)
  })

  it('TikTok: falls back to oEmbed when the post page has no data', async () => {
    platform.redirects['https://vm.tiktok.com/ZMabc/'] = 'https://www.tiktok.com/@chefkim/video/7312345678901234567?_r=1'
    serve({
      'https://www.tiktok.com/@chefkim/video/': '<html>app shell</html>',
      'https://www.tiktok.com/oembed?url=': JSON.stringify({
        title: INSTAGRAM_CAPTION,
        author_name: 'Chef Kim',
        author_unique_id: 'chefkim',
        thumbnail_url: 'https://p16-sign.tiktokcdn.com/t.jpeg',
      }),
    })
    const r = await importFromUrl('https://vm.tiktok.com/ZMabc/')
    const oembedCall = platform.fetchText.mock.calls.find(([u]) => u.includes('/oembed'))![0]
    expect(decodeURIComponent(oembedCall)).toContain('https://www.tiktok.com/@chefkim/video/7312345678901234567')
    expect(r.ingredients.length).toBeGreaterThanOrEqual(5)
    expect(r.steps.length).toBeGreaterThanOrEqual(3)
    expect(r.sourceName).toBe('@chefkim')
    expect(r.image).toBe('https://p16-sign.tiktokcdn.com/t.jpeg')
  })

  it('TikTok: reads what is said in the video when the caption has no recipe', async () => {
    platform.redirects['https://www.tiktok.com/t/ZPabc123/'] = 'https://www.tiktok.com/@mugmaker/video/7000000000000000001?_r=1&_t=x'
    const vtt = [
      'WEBVTT',
      '00:00:06.000 --> 00:00:08.000\nthen whisk it all together with a splash of milk',
      '00:00:01.000 --> 00:00:03.000\nso grab 40g of oat flour 1 tbsp of cocoa powder',
      '00:00:03.000 --> 00:00:05.000\nand 2 eggs',
      '00:00:09.000 --> 00:00:11.000\npop it in the microwave for 90 seconds',
      '00:00:12.000 --> 00:00:14.000\nfollow for more',
    ].join('\n\n')
    serve({
      'https://www.tiktok.com/@mugmaker/video/7000000000000000001': tiktokPage('webapp.reflow.video.detail', {
        desc: 'Protein mug cake 🍫 #dessert #highprotein',
        author: { uniqueId: 'mugmaker' },
        video: { cover: 'https://p16-sign.tiktokcdn-us.com/c.jpeg', subtitleInfos: [{ LanguageCodeName: 'eng-US', Url: 'https://v16m-webapp.tiktokcdn-us.com/sub', Format: 'webvtt', Source: 'MT' }] },
      }),
      'https://v16m-webapp.tiktokcdn-us.com/sub': vtt,
    })
    const r = await importFromUrl('https://www.tiktok.com/t/ZPabc123/')
    expect(r.title).toBe('Protein mug cake')
    expect(r.ingredients.map((i) => i.name)).toEqual(['oat flour', 'cocoa powder', 'milk', 'eggs'])
    expect(r.steps.map((s) => s.text)).toEqual(['Whisk it all together with a splash of milk.', 'Pop it in the microwave for 90 seconds.'])
    expect(r.sourceUrl).toBe('https://www.tiktok.com/@mugmaker/video/7000000000000000001')
    expect(r.sourceName).toBe('@mugmaker')
    expect(r.note).toMatch(/what's said in the video/i)
    expect(platform.fetchText.mock.calls.some(([u]) => u.includes('/oembed'))).toBe(false)
  })

  it('TikTok: gives Claude the caption and what is said, when a key is saved', async () => {
    const handler = vi.fn(async () => ({
      title: 'Protein Mug Cake',
      ingredients: [
        { raw: '40 g oat flour', quantity: 40, unit: 'g', name: 'oat flour' },
        { raw: '2 eggs', quantity: 2, unit: null, name: 'eggs' },
      ],
      steps: [{ text: 'Whisk, then microwave for 90 seconds.' }],
    }))
    registerAiImport(handler as never, () => true)
    serve({
      'https://www.tiktok.com/@mugmaker/video/7000000000000000001': tiktokPage('webapp.video-detail', {
        desc: 'Protein mug cake 🍫',
        author: { uniqueId: 'mugmaker' },
        video: { subtitleInfos: [{ LanguageCodeName: 'eng-US', Url: 'https://v16m-webapp.tiktokcdn-us.com/sub', Format: 'creator_caption', Source: 'LC' }] },
      }),
      'https://v16m-webapp.tiktokcdn-us.com/sub': JSON.stringify({ utterances: [{ text: 'grab 40g of oat flour and 2 eggs', start_time: 0 }] }),
    })
    const r = await importFromUrl('https://www.tiktok.com/@mugmaker/video/7000000000000000001')
    const sent = (handler.mock.calls[0] as unknown as [{ text: string }])[0].text
    expect(sent).toContain('Protein mug cake')
    expect(sent).toContain('What is said in the video:\ngrab 40g of oat flour and 2 eggs')
    expect(r.title).toBe('Protein Mug Cake')
    expect(r.note).toBeUndefined()
  })

  it('Instagram: reads the caption from the public embed page', async () => {
    const html = INSTAGRAM_CAPTION.replace(/&/g, '&amp;').replace(/\n/g, '<br />')
    serve({
      'https://www.instagram.com/p/C9xYz12AbCd/embed/captioned/': `<img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/p.jpg"/>
        <div class="Caption"><a class="CaptionUsername" href="#">lemonkitchen</a><br /><br />${html}<div class="CaptionComments"></div></div>`,
    })
    const r = await importFromUrl('https://www.instagram.com/reel/C9xYz12AbCd/?igsh=abc123')
    expect(r.title).toMatch(/Lemon Garlic Butter Pasta/)
    expect(r.ingredients.length).toBeGreaterThanOrEqual(5)
    expect(r.sourceUrl).toBe('https://www.instagram.com/reel/C9xYz12AbCd/')
    expect(r.sourceName).toBe('@lemonkitchen')
  })

  it('YouTube: reads the full description, without chapters or promo links', async () => {
    const description = `My go-to pancakes!\n\n0:00 Intro\n0:45 Batter\n\nINGREDIENTS\n1 1/2 cups flour\n2 tbsp sugar\n1 1/4 cups milk\n1 egg\n\nINSTRUCTIONS\n1. Whisk the dry ingredients.\n2. Add the milk and egg.\n3. Cook on a hot griddle for 2 minutes per side.\n\nMy pan: https://amzn.to/pan`
    const player = { videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'Fluffy Pancakes', shortDescription: description, author: 'Chef Sam' } }
    serve({
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ': `<meta property="og:title" content="Fluffy Pancakes"><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`,
    })
    const r = await importFromUrl('https://youtu.be/dQw4w9WgXcQ?si=share')
    expect(platform.fetchText.mock.calls[0][1]).toMatchObject({ desktop: true })
    expect(r.title).toBe('Fluffy Pancakes')
    expect(r.ingredients.map((i) => i.name)).toEqual(expect.arrayContaining(['flour', 'sugar', 'milk', 'egg']))
    expect(r.ingredients.some((i) => /intro|amzn|pan:/i.test(i.raw ?? i.name))).toBe(false)
    expect(r.steps).toHaveLength(3)
    expect(r.sourceUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(r.sourceName).toBe('Chef Sam')
    expect(r.image).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
  })

  it('follows a "full recipe" link in the description to the written recipe', async () => {
    const ld = {
      '@type': 'Recipe',
      name: 'Smash Burgers',
      image: '/smash.jpg',
      recipeIngredient: ['1 lb ground beef', '4 buns', '4 slices cheese'],
      recipeInstructions: [{ '@type': 'HowToStep', text: 'Smash the beef on a hot griddle.' }],
    }
    const player = { videoDetails: { shortDescription: 'Best burgers ever.\nFULL RECIPE: https://chefblog.com/smash-burgers/' } }
    serve({
      'https://www.youtube.com/watch?v=aB3_dE-fG9h': `<title>Smash Burgers - YouTube</title><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`,
      'https://chefblog.com/smash-burgers/': `<script type="application/ld+json">${JSON.stringify(ld)}</script>`,
    })
    const r = await importFromUrl('https://www.youtube.com/shorts/aB3_dE-fG9h')
    expect(r.title).toBe('Smash Burgers')
    expect(r.ingredients).toHaveLength(3)
    expect(r.image).toBe('https://chefblog.com/smash.jpg')
    expect(r.sourceUrl).toBe('https://www.youtube.com/watch?v=aB3_dE-fG9h')
  })

  it('says when the caption has no recipe, and hands the caption over', async () => {
    serve({
      'https://www.tiktok.com/oembed?url=': JSON.stringify({ title: 'Comment RECIPE and I will DM you 😋 #dinner', author_unique_id: 'chef' }),
    })
    const err = await importFromUrl('https://www.tiktok.com/@chef/video/7312345678901234567').catch((e) => e)
    expect(err).toBeInstanceOf(ImportError)
    expect(err.kind).toBe('nocaption')
    expect(err.caption).toContain('Comment RECIPE')
  })

  it('lets Claude read a messy caption when an AI key is saved', async () => {
    const handler = vi.fn(async () => ({
      title: 'Garlic Noodles',
      ingredients: [
        { raw: '8 oz noodles', quantity: 8, unit: 'oz', name: 'noodles' },
        { raw: '4 tbsp butter', quantity: 4, unit: 'tbsp', name: 'butter' },
      ],
      steps: [{ text: 'Toss everything together.' }],
    }))
    registerAiImport(handler as never, () => true)
    serve({
      'https://www.tiktok.com/oembed?url=': JSON.stringify({
        title: 'ok so you boil like half a pack of noodles then melt a ton of butter w garlic and toss it all 🤤 #garlicnoodles',
        author_unique_id: 'noodz',
      }),
    })
    const r = await importFromUrl('https://www.tiktok.com/@noodz/video/7312345678901234567')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(r.title).toBe('Garlic Noodles')
    expect(r.sourceName).toBe('@noodz')
  })

  it('keeps the thumbnail on the device in the app', async () => {
    platform.fetchBlob.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }))
    serve({
      'https://www.tiktok.com/oembed?url=': JSON.stringify({
        title: INSTAGRAM_CAPTION,
        author_unique_id: 'chefkim',
        thumbnail_url: 'https://p16-sign.tiktokcdn.com/t.jpeg?x-expires=1',
      }),
    })
    const r = await importFromUrl('https://www.tiktok.com/@chefkim/video/7312345678901234567')
    expect(platform.fetchBlob).toHaveBeenCalledWith('https://p16-sign.tiktokcdn.com/t.jpeg?x-expires=1')
    expect(r.image).toBe('img:stored1')
  })
})
