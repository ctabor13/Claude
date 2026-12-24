import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseIngredient } from '../parse'
import { NutritionAiError, estimateLines } from './ai'

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
const message = (text: string, stop_reason = 'end_turn') => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason,
  stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Estimate with AI', () => {
  const lines = [
    { ing: { ...parseIngredient('2 tbsp zhoug'), id: 'a' }, key: 'zhoug' },
    { ing: { ...parseIngredient('1 scoop mystery protein'), id: 'b' }, key: 'mystery protein' },
  ]

  it('asks for structured estimates per line and keeps them as marked fixes', async () => {
    const answer = {
      items: [
        { id: '0', grams: 30, calories: 90, protein: 1, carbs: 3, fat: 8.5, fiber: 1, sugar: 1, sodium: 210, usd: 0.8 },
        { id: '1', grams: 32, calories: 120, protein: 24, carbs: 3, fat: 1.5, fiber: 0, sugar: 1, sodium: 60, usd: null },
        { id: '7', grams: 1, calories: 1, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, usd: 0 },
      ],
    }
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => reply(message(JSON.stringify(answer))))
    vi.stubGlobal('fetch', fetch)
    const fixes = await estimateLines({ apiKey: 'sk-ant-test', title: 'Chili', servings: 8, lines })
    const sent = JSON.parse(String(fetch.mock.calls[0][1]?.body))
    expect(sent.model).toBe('claude-opus-5-5')
    expect(sent.output_config).toMatchObject({ effort: 'low', format: { type: 'json_schema' } })
    expect(JSON.stringify(sent.messages)).toContain('1: 1 scoop mystery protein')
    expect(fixes).toEqual({
      zhoug: { k: 'ai', n: [90, 1, 3, 8.5, 1, 1, 210], q: 2, u: 'tbsp', g: 30, usd: 0.8 },
      'mystery protein': { k: 'ai', n: [120, 24, 3, 1.5, 0, 1, 60], q: 1, u: 'scoop', g: 32, usd: null },
    })
  })

  it('needs a key, and turns a refused one into a sentence', async () => {
    await expect(estimateLines({ apiKey: ' ', title: 'x', servings: 1, lines })).rejects.toBeInstanceOf(NutritionAiError)
    vi.stubGlobal('fetch', vi.fn(async () => reply({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401)))
    await expect(estimateLines({ apiKey: 'sk-ant-bad', title: 'x', servings: 1, lines })).rejects.toThrow('not accepted')
  })
})
