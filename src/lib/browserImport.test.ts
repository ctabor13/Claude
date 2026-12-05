import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./haptics', () => ({ buzz: vi.fn(), setHapticsEnabled: vi.fn() }))

import { attach } from './browserImport'
import { registerAiImport } from './importRecipe'
import type { BrowserMessage, RecipeBrowserPlugin } from './browser'
import { useNav } from '../store/nav'

const PAGE = `<!doctype html><html><head><title>Pea soup</title>
<script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe',
  name: 'Fresh pea soup',
  recipeIngredient: ['500 g peas', '1 onion', '750 ml stock'],
  recipeInstructions: ['Soften the onion.', 'Simmer the peas in the stock.', 'Blend.'],
})}</script></head><body><h1>Fresh pea soup</h1></body></html>`

/** The native plugin, faked: the test plays the overlay. */
function fakePlugin() {
  const listeners: Record<string, ((m: never) => void)[]> = {}
  const posted: Record<string, unknown>[] = []
  const closed: string[] = []
  const plugin = {
    open: vi.fn(async () => {}),
    post: vi.fn(async ({ message }: { message: Record<string, unknown> }) => {
      posted.push(message)
    }),
    close: vi.fn(async (o?: { reason?: string }) => {
      closed.push(o?.reason ?? '')
    }),
    addListener: vi.fn(async (event: string, cb: (m: never) => void) => {
      ;(listeners[event] ??= []).push(cb)
      return { remove: async () => {} }
    }),
  }
  const emit = (event: 'message' | 'closed', m: BrowserMessage | { reason: string }) => listeners[event]?.forEach((cb) => cb(m as never))
  return { plugin: plugin as unknown as RecipeBrowserPlugin, posted, closed, emit }
}

async function until(fn: () => boolean, ms = 8000) {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('recipe browser controller', () => {
  beforeEach(() => useNav.setState({ stack: [], addOpen: false }))
  afterEach(() => registerAiImport(null))

  it('a scan streams progress into the page, then opens the review when the flourish ends', async () => {
    const f = fakePlugin()
    await attach(f.plugin, { onClosed: () => {} })
    f.emit('message', { type: 'scan', url: 'https://peas.example/soup', html: PAGE, title: 'Pea soup', favicon: 'https://peas.example/icon.png' })
    await until(() => f.posted.some((m) => m.type === 'done'))
    const progress = f.posted.filter((m) => m.type === 'progress').map((m) => m.value as number)
    expect(progress.length).toBeGreaterThan(3)
    expect(progress.every((v, i) => i === 0 || v >= progress[i - 1])).toBe(true)
    const done = f.posted.find((m) => m.type === 'done')!
    expect(done.title).toBe('Fresh pea soup')
    expect((done.items as { id: string }[]).map((i) => i.id).sort()).toEqual(['ingredients', 'photo', 'steps', 'title'])
    // Nothing opens until the overlay says its flourish is over.
    expect(useNav.getState().stack).toHaveLength(0)
    f.emit('message', { type: 'finished' })
    await until(() => useNav.getState().stack.length === 1)
    const route = useNav.getState().stack[0].route
    expect(route).toMatchObject({ name: 'import', from: 'browser', favicon: 'https://peas.example/icon.png' })
    expect(route.name === 'import' && route.draft?.title).toBe('Fresh pea soup')
    expect(f.closed).toContain('imported')
  }, 15_000)

  it('a page without a recipe card fails kindly, offering AI only with a key', async () => {
    const f = fakePlugin()
    await attach(f.plugin, { onClosed: () => {} })
    const html = '<html><head><title>About</title></head><body><p>About us</p></body></html>'
    const text = 'Our story. '.repeat(20)
    f.emit('message', { type: 'scan', url: 'https://peas.example/about', html, text })
    await until(() => f.posted.some((m) => m.type === 'fail'))
    expect(f.posted.find((m) => m.type === 'fail')).toMatchObject({ title: 'No recipe card here', ai: false })

    registerAiImport(
      vi.fn(async () => ({ title: 'Story soup', ingredients: [{ raw: '1 story', quantity: 1, unit: null, name: 'story' }], steps: [{ text: 'Tell it.' }] })),
      () => true,
    )
    f.posted.length = 0
    f.emit('message', { type: 'scan', url: 'https://peas.example/about', html, text })
    await until(() => f.posted.some((m) => m.type === 'fail'))
    expect(f.posted.find((m) => m.type === 'fail')).toMatchObject({ ai: true })
    // "Read it with AI": Claude reads the page text, and it ends like any import.
    f.posted.length = 0
    f.emit('message', { type: 'ai' })
    await until(() => f.posted.some((m) => m.type === 'done'))
    expect(f.posted.find((m) => m.type === 'done')!.title).toBe('Story soup')
  }, 15_000)

  it('cancel, a new page or closing stops the import', async () => {
    const f = fakePlugin()
    await attach(f.plugin, { onClosed: () => {} })
    f.emit('message', { type: 'scan', url: 'https://peas.example/soup', html: PAGE })
    f.emit('message', { type: 'page', url: 'https://peas.example/other' })
    await new Promise((r) => setTimeout(r, 2500))
    expect(f.posted.some((m) => m.type === 'done')).toBe(false)
    f.emit('message', { type: 'finished' })
    await new Promise((r) => setTimeout(r, 50))
    expect(useNav.getState().stack).toHaveLength(0)
  }, 15_000)
})
