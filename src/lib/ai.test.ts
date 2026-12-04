import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiImportError, aiExtractRecipe } from './ai'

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

afterEach(() => vi.unstubAllGlobals())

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
