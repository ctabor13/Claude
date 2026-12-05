import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiImportError, MAX_IMAGES, aiExtractRecipe } from './ai'

const recipe = {
  found: true,
  title: "Nonna's Ragu",
  description: 'A slow Sunday sauce.',
  servings: 4,
  servingsLabel: 'servings',
  prepMinutes: 15,
  cookMinutes: 130,
  totalMinutes: null,
  ingredients: [
    { line: '2 onions, chopped', group: null },
    { line: '500 g beef mince', group: null },
  ],
  steps: [
    { text: 'Fry the onions for 10 minutes.', group: null },
    { text: 'Simmer for 2 hours.', group: null },
  ],
  tags: ['#Pasta', 'sunday'],
  cuisine: 'Italian',
  author: null,
  recipeUrl: null,
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
}

function message(text: string, stop_reason = 'end_turn') {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('aiExtractRecipe', () => {
  it('sends the text and maps the structured answer to a ParsedRecipe', async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(message(JSON.stringify(recipe))))
    vi.stubGlobal('fetch', fetch)
    const out = await aiExtractRecipe({ apiKey: 'sk-ant-test', text: 'ragu caption', sourceUrl: 'https://example.com/p/1' })

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain('/v1/messages')
    const sent = JSON.parse(String(init?.body))
    expect(sent.model).toBe('claude-opus-5-5')
    expect(sent.output_config.format.type).toBe('json_schema')
    expect(JSON.stringify(sent.messages)).toContain('ragu caption')

    expect(out.title).toBe("Nonna's Ragu")
    expect(out.servings).toBe(4)
    expect(out.totalMinutes).toBeUndefined()
    expect(out.ingredients).toHaveLength(2)
    expect(out.ingredients[1]).toMatchObject({ quantity: 500, unit: 'g' })
    expect(out.steps.map((s) => s.text)).toEqual(['Fry the onions for 10 minutes.', 'Simmer for 2 hours.'])
    expect(out.tags).toEqual(['pasta', 'sunday'])
    expect(out.sourceUrl).toBe('https://example.com/p/1')
  })

  it('says so when there is no recipe', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(message(JSON.stringify({ ...recipe, found: false, ingredients: [], steps: [] })))))
    await expect(aiExtractRecipe({ apiKey: 'sk-ant-test', text: 'hello' })).rejects.toThrow('No recipe found')
  })

  it('turns a rejected key into a friendly message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401)),
    )
    const err = await aiExtractRecipe({ apiKey: 'sk-ant-bad', text: 'x' }).catch((e) => e)
    expect(err).toBeInstanceOf(AiImportError)
    expect(err.message).toMatch(/not accepted/)
  })

  it('needs a key and some input before calling anything', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(aiExtractRecipe({ apiKey: '', text: 'x' })).rejects.toThrow(/API key/)
    await expect(aiExtractRecipe({ apiKey: 'sk-ant-x', text: '  ' })).rejects.toThrow(/Paste some text/)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('aiExtractRecipe with several photos', () => {
  /** jsdom has no canvas: record which page each "encoded" image came from, and the size it was drawn at. */
  function fakeCanvas(pages: Map<Blob, string>) {
    let drawn = ''
    vi.stubGlobal('createImageBitmap', vi.fn(async (b: Blob) => ({ width: 4032, height: 3024, page: pages.get(b) })))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage: (src: { page: string }) => (drawn = src.page) }) as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/jpeg;base64,${drawn}_${this.width}x${this.height}`
    })
  }

  type Block = { type: string; text?: string; source?: { data: string } }

  it('sends the pages in order, labelled, as consecutive pages of one recipe', async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(message(JSON.stringify(recipe))))
    vi.stubGlobal('fetch', fetch)
    const pages = ['one', 'two', 'three'].map((t) => new Blob([t], { type: 'image/jpeg' }))
    fakeCanvas(new Map(pages.map((b, i) => [b, `page${i + 1}`])))

    await aiExtractRecipe({ apiKey: 'sk-ant-test', images: pages })

    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body))
    const content: Block[] = sent.messages[0].content
    expect(content.map((c) => c.type)).toEqual(['text', 'image', 'text', 'image', 'text', 'image', 'text'])
    expect(content.filter((c) => c.type === 'text').slice(0, 3).map((c) => c.text)).toEqual(['Page 1 of 3:', 'Page 2 of 3:', 'Page 3 of 3:'])
    // Each page downscaled to 1568px on the long side, as before.
    expect(content.filter((c) => c.type === 'image').map((c) => c.source!.data)).toEqual(['page1_1568x1176', 'page2_1568x1176', 'page3_1568x1176'])
    const ask = content.at(-1)!.text!
    expect(ask).toContain('These 3 photos are consecutive pages of ONE recipe, in order')
    expect(ask).toMatch(/ingredients may be on one page and the method on another/)
  })

  it(`reads up to ${MAX_IMAGES} pages`, async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(message(JSON.stringify(recipe))))
    vi.stubGlobal('fetch', fetch)
    const pages = Array.from({ length: 12 }, (_, i) => new Blob([String(i)], { type: 'image/jpeg' }))
    fakeCanvas(new Map(pages.map((b, i) => [b, `p${i + 1}`])))

    await aiExtractRecipe({ apiKey: 'sk-ant-test', images: pages })

    const content: Block[] = JSON.parse(String(fetch.mock.calls[0][1]?.body)).messages[0].content
    const images = content.filter((c) => c.type === 'image')
    expect(MAX_IMAGES).toBeGreaterThanOrEqual(8)
    expect(images).toHaveLength(MAX_IMAGES)
    expect(images[0].source!.data).toMatch(/^p1_/)
    expect(images.at(-1)!.source!.data).toMatch(new RegExp(`^p${MAX_IMAGES}_`))
  })

  it('keeps the single-photo request as it was', async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(message(JSON.stringify(recipe))))
    vi.stubGlobal('fetch', fetch)
    const page = new Blob(['x'], { type: 'image/jpeg' })
    fakeCanvas(new Map([[page, 'only']]))
    await aiExtractRecipe({ apiKey: 'sk-ant-test', images: [page] })
    const content: Block[] = JSON.parse(String(fetch.mock.calls[0][1]?.body)).messages[0].content
    expect(content.map((c) => c.type)).toEqual(['image', 'text'])
    expect(content[1].text).toBe('Read the recipe in this photo.')
  })
})
