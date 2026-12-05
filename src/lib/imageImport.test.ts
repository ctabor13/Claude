import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OcrBlock, OcrResult } from './ocrLayout'
import type { ParsedRecipe } from './parse'
import type { AiImportInput } from './importRecipe'

/* readRecipeFromImages picks AI or on-device reading from the platform and the saved key, so each test loads it
   fresh with the platform it needs. The OCR plugin is replaced by recognised text fixtures. */

const CH = 9
function lines(x: number, y: number, texts: string[]): OcrBlock {
  return {
    lines: texts.map((text, i) => ({ text, boundingBox: { left: x, top: y + i * 30, right: x + text.length * CH, bottom: y + i * 30 + 20 } })),
  }
}

const PAGE_1: OcrResult = {
  blocks: [lines(60, 40, ['Shortbread']), lines(60, 100, ['Ingredients', '250 g plain flour', '75 g caster sugar', '175 g butter, cubed'])],
}
const PAGE_2: OcrResult = {
  blocks: [lines(60, 40, ['Method', '1. Rub the butter into the flour and sugar.', '2. Press into a tin and bake for 30 minutes at 160C.', '3. Cut into fingers while warm.'])],
}

async function load(opts: { native: boolean; ocr?: (image: Blob, index: number) => Promise<OcrResult> }) {
  vi.resetModules()
  vi.doMock('./platform', async (orig) => ({ ...(await orig<typeof import('./platform')>()), isNative: opts.native }))
  const recognize = vi.fn(opts.ocr ?? (async () => ({ blocks: [] })))
  vi.doMock('./ocr', async (orig) => ({ ...(await orig<typeof import('./ocr')>()), recognize }))
  const imageImport = await import('./imageImport')
  const importRecipe = await import('./importRecipe')
  return { ...imageImport, registerAiImport: importRecipe.registerAiImport, recognize }
}

const blobs = (...names: string[]) => names.map((n) => new File([n], `${n}.jpg`, { type: 'image/jpeg' }))

beforeEach(() => {
  vi.doUnmock('./platform')
  vi.doUnmock('./ocr')
})
afterEach(() => {
  vi.useRealTimers()
})

describe('readRecipeFromImages with an AI key', () => {
  it('sends every page to the AI handler at once, in order', async () => {
    const { readRecipeFromImages, registerAiImport, recognize } = await load({ native: true })
    const handler = vi.fn(async (_input: AiImportInput): Promise<ParsedRecipe> => ({ title: 'Shortbread', ingredients: [], steps: [{ text: 'Bake.' }] }))
    registerAiImport(handler, () => true)
    const pages = blobs('p1', 'p2', 'p3')
    const progress: string[] = []
    const out = await readRecipeFromImages(pages, { sourceUrl: 'https://example.com/book', onProgress: (_p, label) => progress.push(label) })

    expect(handler).toHaveBeenCalledTimes(1)
    const input = handler.mock.calls[0][0]
    expect(input.images).toEqual(pages)
    expect(input.images![0]).toBe(pages[0])
    expect(input.images![2]).toBe(pages[2])
    expect(input.image).toBe(pages[0])
    expect(input.sourceUrl).toBe('https://example.com/book')
    expect(recognize).not.toHaveBeenCalled()
    expect(out.title).toBe('Shortbread')
    expect(out.sourceUrl).toBe('https://example.com/book')
    expect(progress[0]).toBe('Reading 3 pages')
    expect(progress.at(-1)).toBe('Done')
  })

  it('passes the AI error on as a message to show', async () => {
    const { readRecipeFromImages, registerAiImport, ImageReadError } = await load({ native: false })
    registerAiImport(async () => {
      throw new Error('That API key was not accepted. Check it in Settings.')
    }, () => true)
    const err = await readRecipeFromImages(blobs('p1')).catch((e) => e)
    expect(err).toBeInstanceOf(ImageReadError)
    expect(err.kind).toBe('failed')
    expect(err.message).toBe('That API key was not accepted. Check it in Settings.')
  })

  it('reads on the phone when Claude cannot be reached', async () => {
    const { readRecipeFromImages, registerAiImport } = await load({ native: true, ocr: async (_img, i) => [PAGE_1, PAGE_2][i] })
    registerAiImport(async () => {
      throw new Error('Could not reach Claude. Check your connection.')
    }, () => true)
    const out = await readRecipeFromImages(blobs('p1', 'p2'))
    expect(out.ingredients).toHaveLength(3)
    expect(out.note).toMatch(/Couldn't reach Claude/)
  })

  it('can be cancelled', async () => {
    const { readRecipeFromImages, registerAiImport } = await load({ native: false })
    registerAiImport(() => new Promise<ParsedRecipe>(() => {}), () => true)
    const ctrl = new AbortController()
    const reading = readRecipeFromImages(blobs('p1'), { signal: ctrl.signal })
    ctrl.abort()
    await expect(reading).rejects.toMatchObject({ kind: 'cancelled' })
  })
})

describe('readRecipeFromImages on the phone, without a key', () => {
  it('reads each page in order, joins them and parses one recipe', async () => {
    const byName: Record<string, OcrResult> = { 'p1.jpg': PAGE_1, 'p2.jpg': PAGE_2 }
    const { readRecipeFromImages, registerAiImport, recognize, DEVICE_NOTE } = await load({ native: true, ocr: async (img) => byName[(img as File).name] })
    registerAiImport(null)
    const labels: string[] = []
    const pages = blobs('p1', 'p2')
    const out = await readRecipeFromImages(pages, { onProgress: (_p, l) => labels.push(l) })

    expect(recognize.mock.calls.map((c) => c[0])).toEqual(pages)
    expect(recognize.mock.calls.map((c) => c[1])).toEqual([0, 1])
    expect(labels).toEqual(['Reading page 1 of 2', 'Reading page 2 of 2', 'Putting it together', 'Done'])
    expect(out.title).toBe('Shortbread')
    expect(out.ingredients.map((i) => i.raw)).toEqual(['250 g plain flour', '75 g caster sugar', '175 g butter, cubed'])
    expect(out.steps.map((s) => s.text)).toEqual([
      'Rub the butter into the flour and sugar.',
      'Press into a tin and bake for 30 minutes at 160C.',
      'Cut into fingers while warm.',
    ])
    expect(out.note).toBe(DEVICE_NOTE)
  })

  it('keeps the order the pages were given in', async () => {
    const byName: Record<string, OcrResult> = { 'a.jpg': PAGE_2, 'b.jpg': PAGE_1 }
    const { readRecipeFromImages, registerAiImport } = await load({ native: true, ocr: async (img) => byName[(img as File).name] })
    registerAiImport(null)
    // Method first, then the ingredients: the text keeps that order (the title is then read as part of the method page).
    const out = await readRecipeFromImages(blobs('a', 'b'))
    expect(out.steps[0].text).toBe('Rub the butter into the flour and sugar.')
    const swapped = await readRecipeFromImages(blobs('b', 'a'))
    expect(swapped.title).toBe('Shortbread')
    expect(swapped.ingredients).toHaveLength(3)
  })

  it('says so kindly when it finds almost no text', async () => {
    const { readRecipeFromImages, registerAiImport } = await load({ native: true, ocr: async () => ({ blocks: [lines(10, 10, ['~ |', 'll'])] }) })
    registerAiImport(null)
    const err = await readRecipeFromImages(blobs('dark')).catch((e) => e)
    expect(err.kind).toBe('unreadable')
    expect(err.message).toMatch(/brighter light/)
    expect(err.message).toMatch(/Anthropic key/)
    expect(err.message).not.toMatch(/—/)
  })

  it('hands back the text when there is no recipe in it', async () => {
    // A contents page: plenty of words, no ingredients or steps.
    const contents = { blocks: [lines(10, 10, ['Contents', 'Soups and stews 12', 'Salads and dressings 34', 'Breads and bakes 56', 'Puddings and cakes 78'])] }
    const { readRecipeFromImages, registerAiImport } = await load({ native: true, ocr: async () => contents })
    registerAiImport(null)
    const err = await readRecipeFromImages(blobs('contents')).catch((e) => e)
    expect(err.kind).toBe('norecipe')
    expect(err.text).toContain('Salads and dressings 34')
  })

  it('names a page it could not read and still reads the rest', async () => {
    const { readRecipeFromImages, registerAiImport } = await load({
      native: true,
      ocr: async (_img, i) => {
        if (i === 1) throw new Error('boom')
        return i === 0 ? PAGE_1 : PAGE_2
      },
    })
    registerAiImport(null)
    const out = await readRecipeFromImages(blobs('p1', 'bad', 'p3'))
    expect(out.ingredients).toHaveLength(3)
    expect(out.note).toMatch(/Page 2 couldn't be read\.$/)
  })

  it('explains that gallery photos need AI when none of them are files on the phone', async () => {
    const { readRecipeFromImages, registerAiImport } = await load({
      native: true,
      ocr: async () => {
        // The error class of the module graph imageImport sees.
        const { OcrNoFileError } = await import('./ocr')
        throw new OcrNoFileError('no file')
      },
    })
    registerAiImport(null)
    const err = await readRecipeFromImages(blobs('gallery')).catch((e) => e)
    expect(err.kind).toBe('nofile')
    expect(err.message).toMatch(/Scan pages/)
  })
})

describe('readRecipeFromImages in a browser', () => {
  it('asks for a key when there is none', async () => {
    const { readRecipeFromImages, registerAiImport, recognize, imageReadMode } = await load({ native: false })
    registerAiImport(null)
    expect(imageReadMode()).toBe('none')
    const err = await readRecipeFromImages(blobs('p1')).catch((e) => e)
    expect(err.kind).toBe('nokey')
    expect(err.message).toMatch(/needs an Anthropic key/)
    expect(recognize).not.toHaveBeenCalled()
  })

  it('refuses no pages and too many pages', async () => {
    const { readRecipeFromImages, MAX_IMAGE_PAGES } = await load({ native: false })
    await expect(readRecipeFromImages([])).rejects.toMatchObject({ kind: 'empty' })
    await expect(readRecipeFromImages(blobs(...Array.from({ length: MAX_IMAGE_PAGES + 1 }, (_, i) => `p${i}`)))).rejects.toMatchObject({ kind: 'toomany' })
  })
})
