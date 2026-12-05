// Reading a recipe out of images: photos or scans of cookbook pages, recipe cards, screenshots, scanned PDF pages.
// One entry point for every importer (photo scan, files, shares): readRecipeFromImages(images, opts).
//
// - With an Anthropic key saved, Claude reads all the pages together, in order (ai.ts).
// - Without one, in the Android app, ML Kit reads the text of each page on the phone (ocr.ts), the reading order is
//   rebuilt from the layout (ocrLayout.ts: columns, sidebars, amounts tables), the pages are joined and the heuristic
//   recipe parser turns the text into a recipe. No internet needed.
// - In a browser without a key there is no way to read the text: a clear message says so.
//
// The OCR code and the plugin load on first use, so none of this weighs on the main bundle.
import type { ParsedRecipe } from './parse'
import { aiImportAvailable, aiImportHandler, importFromText } from './importRecipe'
import { isNative } from './platform'
import { devStub } from './nativeStub'

/** Most pages one recipe can have (the scanner's page limit and what AI reads in one go). */
export const MAX_IMAGE_PAGES = 10

export interface ImageReadOptions {
  /** where the images came from (a page, a file name), kept as the recipe's source when it is a link */
  sourceUrl?: string | null
  /** 0..1 progress with a short label ("Reading page 2 of 3"), for progress bars */
  onProgress?: (progress: number, label: string) => void
  signal?: AbortSignal
}

export type ImageReadErrorKind =
  /** no images */
  | 'empty'
  /** more than MAX_IMAGE_PAGES */
  | 'toomany'
  /** a browser without an AI key: nothing can read the text */
  | 'nokey'
  /** the phone found (almost) no text */
  | 'unreadable'
  /** text was found, but no ingredients or steps in it (`text` holds it) */
  | 'norecipe'
  /** without a key, images that aren't files on the phone (gallery picks) can't be read */
  | 'nofile'
  /** cancelled through the signal */
  | 'cancelled'
  /** anything else (an AI error, with its message) */
  | 'failed'

/** Thrown when the images can't be read; the message is safe to show. */
export class ImageReadError extends Error {
  kind: ImageReadErrorKind
  /** for 'unreadable' and 'norecipe': whatever text was read, so the person can fix it up by hand */
  text?: string
  constructor(message: string, kind: ImageReadErrorKind = 'failed', text?: string) {
    super(message)
    this.name = 'ImageReadError'
    this.kind = kind
    this.text = text
  }
}

export const DEVICE_NOTE = 'Read on your phone without AI. Check it over before saving.'

const MESSAGES = {
  empty: 'Add a photo of the recipe first.',
  toomany: `That's more than ${MAX_IMAGE_PAGES} pages. Remove a few and try again.`,
  nokey:
    'Reading recipes from photos in the browser needs an Anthropic key. Add one in Settings, under Import, or use the Android app, which reads pages right on the phone.',
  unreadable:
    "We couldn't make out much text there. Try again in brighter light, with the page flat and filling the frame. With an Anthropic key in Settings, AI can read harder pages too.",
  norecipe: "We read the text, but couldn't find ingredients or steps in it. You can tidy it up by hand.",
  nofile:
    'Photos from your gallery can only be read with AI for now. Add them with Scan pages instead (the scanner can import from your gallery too), or add an Anthropic key in Settings.',
  cancelled: 'Cancelled.',
}

export type ImageReadMode = 'ai' | 'device' | 'none'

/** How images would be read right now: by Claude, on the phone, or not at all (a browser without a key). */
export function imageReadMode(): ImageReadMode {
  if (aiImportAvailable() && aiImportHandler()) return 'ai'
  if (isNative || devStub()?.ocr) return 'device'
  return 'none'
}

/** Reads one recipe from one or more images (several pages of the same recipe, in order). */
export async function readRecipeFromImages(images: Blob[], opts: ImageReadOptions = {}): Promise<ParsedRecipe> {
  if (!images.length) throw new ImageReadError(MESSAGES.empty, 'empty')
  if (images.length > MAX_IMAGE_PAGES) throw new ImageReadError(MESSAGES.toomany, 'toomany')
  checkAbort(opts.signal)
  const mode = imageReadMode()
  if (mode === 'ai') {
    try {
      return await readWithAi(images, opts)
    } catch (e) {
      // No connection: the phone can still read the pages itself.
      if (!(e instanceof ImageReadError) || e.kind !== 'failed' || !offline(e) || !(isNative || devStub()?.ocr)) throw e
      return readOnDevice(images, opts, "Couldn't reach Claude, so this was read on your phone. Check it over before saving.")
    }
  }
  if (mode === 'device') return readOnDevice(images, opts)
  throw new ImageReadError(MESSAGES.nokey, 'nokey')
}

function offline(e: Error): boolean {
  return (typeof navigator !== 'undefined' && navigator.onLine === false) || /reach claude|connection/i.test(e.message)
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new ImageReadError(MESSAGES.cancelled, 'cancelled')
}

/** Resolves or rejects with `work`, or rejects as cancelled as soon as the signal fires. */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new ImageReadError(MESSAGES.cancelled, 'cancelled'))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/* ------------------------------------------------------------------------------------------------ AI */

async function readWithAi(images: Blob[], opts: ImageReadOptions): Promise<ParsedRecipe> {
  const handler = aiImportHandler()!
  const n = images.length
  const stages = [n > 1 ? `Reading ${n} pages` : 'Reading the photo', 'Finding the ingredients', 'Reading the method', 'Tidying up']
  // One request reads every page, so progress is an estimate that eases towards the end until the answer is in.
  const expected = 9000 + 4000 * n
  const started = Date.now()
  const tick = () => {
    const t = Date.now() - started
    const p = 0.06 + 0.86 * (1 - Math.exp(-t / expected))
    opts.onProgress?.(p, stages[Math.min(stages.length - 1, Math.floor((t / expected) * 2.2))])
  }
  tick()
  const timer = setInterval(tick, 400)
  try {
    const recipe = await abortable(handler({ image: images[0], images, sourceUrl: opts.sourceUrl ?? null }), opts.signal)
    opts.onProgress?.(1, 'Done')
    return { ...recipe, sourceUrl: recipe.sourceUrl || opts.sourceUrl || undefined }
  } catch (e) {
    if (e instanceof ImageReadError) throw e
    throw new ImageReadError(e instanceof Error && e.message ? e.message : 'Something went wrong while reading the pages.', 'failed')
  } finally {
    clearInterval(timer)
  }
}

/* -------------------------------------------------------------------------------------------- device */

async function readOnDevice(images: Blob[], opts: ImageReadOptions, note = DEVICE_NOTE): Promise<ParsedRecipe> {
  const [{ recognize, OcrNoFileError }, { pageText, joinPages, textAmount }] = await Promise.all([import('./ocr'), import('./ocrLayout')])
  const n = images.length
  const texts: string[] = []
  const unread: number[] = []
  let noFile = 0
  for (let i = 0; i < n; i++) {
    checkAbort(opts.signal)
    opts.onProgress?.((i + 0.15) / (n + 0.4), n > 1 ? `Reading page ${i + 1} of ${n}` : 'Reading the page')
    try {
      texts.push(pageText(await abortable(recognize(images[i], i), opts.signal)))
    } catch (e) {
      if (e instanceof ImageReadError) throw e
      if (e instanceof OcrNoFileError) noFile++
      unread.push(i + 1)
      texts.push('')
    }
  }
  opts.onProgress?.(n / (n + 0.4), 'Putting it together')
  if (noFile === n) throw new ImageReadError(MESSAGES.nofile, 'nofile')

  const text = joinPages(texts)
  const { letters, words } = textAmount(text)
  if (letters < 40 || words < 8) throw new ImageReadError(MESSAGES.unreadable, 'unreadable', text || undefined)

  const recipe = importFromText(text, { sourceUrl: opts.sourceUrl ?? null })
  if (!recipe.ingredients.length && !recipe.steps.length) throw new ImageReadError(MESSAGES.norecipe, 'norecipe', text)
  const skipped = unread.length
    ? unread.length === 1
      ? ` Page ${unread[0]} couldn't be read.`
      : ` Pages ${unread.slice(0, -1).join(', ')} and ${unread[unread.length - 1]} couldn't be read.`
    : ''
  opts.onProgress?.(1, 'Done')
  return { ...recipe, note: note + skipped }
}
