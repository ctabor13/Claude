import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({
  isNative: false,
  fetchText: vi.fn<(url: string) => Promise<string>>(),
  fetchBlob: vi.fn<(url: string) => Promise<Blob>>(),
}))
vi.mock('./platform', () => ({
  get isNative() {
    return platform.isNative
  },
  fetchText: (url: string) => platform.fetchText(url),
  fetchPage: async (url: string) => ({ text: await platform.fetchText(url), url }),
  fetchBlob: (url: string) => platform.fetchBlob(url),
  fetchImage: (url: string) => platform.fetchBlob(url),
}))
vi.mock('./images', () => ({
  storeImage: vi.fn(async () => ({ ref: 'img:kept', color: '#334455' })),
}))

import { ImportProgress } from './importProgress'
import { isVideoUrl, planForUrl, runAiImport, runLinkImport, runPageImport } from './importRun'
import { ImportError, importFromUrl, registerAiImport, type ImportProgressEvent } from './importRecipe'

const RECIPE_PAGE = `<!doctype html><html><head><title>Tomato soup</title>
<meta property="og:image" content="https://cdn.example.com/soup.jpg">
<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Roast tomato soup',
  image: 'https://cdn.example.com/soup.jpg',
  recipeYield: '4',
  totalTime: 'PT45M',
  recipeIngredient: ['1 kg tomatoes', '1 onion', '2 cloves garlic', '500 ml stock'],
  recipeInstructions: [{ '@type': 'HowToStep', text: 'Roast the tomatoes.' }, { '@type': 'HowToStep', text: 'Blend with the stock.' }],
})}</script></head><body><h1>Roast tomato soup</h1></body></html>`

/** Runs the model's clock forward until it says it's done. */
function drain(model: ImportProgress, from = performance.now()) {
  let t = from
  let s = model.sample(t)
  while (!s.done && t < from + 60_000) {
    t += 16
    s = model.sample(t)
  }
  return s
}

describe('runners', () => {
  beforeEach(() => {
    platform.isNative = false
    platform.fetchText.mockReset()
    platform.fetchBlob.mockReset()
  })
  afterEach(() => registerAiImport(null))

  it('routes video posts to the video plan', () => {
    expect(isVideoUrl('https://www.tiktok.com/@a/video/1')).toBe(true)
    expect(isVideoUrl('https://youtu.be/abcdefghijk')).toBe(true)
    expect(planForUrl('https://www.instagram.com/reel/xyz/')).toBe('video')
    expect(planForUrl('https://www.seriouseats.com/soup')).toBe('link')
  })

  it('reports progress from importFromUrl in order: fetch, read, found', async () => {
    platform.fetchText.mockResolvedValue(RECIPE_PAGE)
    const events: string[] = []
    const r = await importFromUrl('https://example.com/soup', undefined, { onProgress: (e: ImportProgressEvent) => events.push(e.stage) })
    expect(r.title).toBe('Roast tomato soup')
    expect(events).toEqual(['fetch', 'read', 'found'])
  })

  it('adds the photo stage when the app keeps the photo on the device', async () => {
    platform.isNative = true
    platform.fetchText.mockResolvedValue(RECIPE_PAGE)
    platform.fetchBlob.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }))
    const events: string[] = []
    const r = await importFromUrl('https://example.com/soup', undefined, { onProgress: (e) => events.push(e.stage) })
    expect(events).toEqual(['fetch', 'read', 'found', 'photo'])
    expect(r.image).toBe('img:kept')
  })

  it('a broken progress callback never breaks the import', async () => {
    platform.fetchText.mockResolvedValue(RECIPE_PAGE)
    const r = await importFromUrl('https://example.com/soup', undefined, {
      onProgress: () => {
        throw new Error('bar broke')
      },
    })
    expect(r.ingredients).toHaveLength(4)
  })

  it('a link fills the model: items tick in and the bar completes', async () => {
    platform.fetchText.mockResolvedValue(RECIPE_PAGE)
    const model = new ImportProgress('link', performance.now())
    const found: string[] = []
    const r = await runLinkImport('https://example.com/soup', model, { onFound: (x) => found.push(x.title ?? '') })
    expect(r.steps).toHaveLength(2)
    expect(found[0]).toBe('Roast tomato soup')
    const s = drain(model)
    expect(s.value).toBe(1)
    expect(s.items).toEqual([
      { id: 'title', ok: true },
      { id: 'ingredients', ok: true, count: 4 },
      { id: 'steps', ok: true, count: 2 },
      { id: 'photo', ok: true },
    ])
  })

  it('reads a page from the browser as it was shown', async () => {
    const model = new ImportProgress('page', performance.now())
    const r = await runPageImport({ url: 'https://example.com/soup', html: RECIPE_PAGE }, model)
    expect(r.title).toBe('Roast tomato soup')
    expect(r.sourceUrl).toBe('https://example.com/soup')
    expect(platform.fetchText).not.toHaveBeenCalled()
    expect(drain(model).items.map((i) => i.id)).toEqual(['title', 'ingredients', 'steps', 'photo'])
  })

  it('a page without a recipe card is "notfound"', async () => {
    const model = new ImportProgress('page', performance.now())
    const err = await runPageImport({ url: 'https://example.com/about', html: '<html><body><p>About us</p></body></html>' }, model).catch((e) => e)
    expect(err).toBeInstanceOf(ImportError)
    expect(err.kind).toBe('notfound')
  })

  it('Claude reads the page text; the page photo stands in when it has none', async () => {
    const handler = vi.fn(async () => ({
      title: 'Grandma soup',
      ingredients: [{ raw: '2 carrots', quantity: 2, unit: null, name: 'carrots' }],
      steps: [{ text: 'Simmer.' }],
    }))
    registerAiImport(handler, () => true)
    const model = new ImportProgress('ai', performance.now())
    const r = await runAiImport({ text: 'Grandma soup: 2 carrots. Simmer.', sourceUrl: 'https://example.com/g' }, model, {
      image: 'https://cdn.example.com/g.jpg',
    })
    expect(handler).toHaveBeenCalledWith({ text: 'Grandma soup: 2 carrots. Simmer.', sourceUrl: 'https://example.com/g' })
    expect(r.image).toBe('https://cdn.example.com/g.jpg')
    expect(r.sourceUrl).toBe('https://example.com/g')
    expect(drain(model).items.find((i) => i.id === 'photo')).toEqual({ id: 'photo', ok: true })
  })

  it('an empty AI answer is an error', async () => {
    registerAiImport(async () => ({ ingredients: [], steps: [] }), () => true)
    const model = new ImportProgress('ai', performance.now())
    await expect(runAiImport({ text: 'hello there' }, model)).rejects.toThrow(/couldn't find a recipe/)
  })
})
