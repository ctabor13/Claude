// PDFs with pdf.js (lazy-loaded, legacy build so older Android WebViews work): the text layer with lines rebuilt from
// positions, or, for scanned pages with no text, the pages rendered to JPEG and read like photos.
import { joinPages, pageText, type PdfTextItem } from './pdfText'
import { FileImportError, emptyMaterial, throwIfAborted, type Material, type ReadContext } from './types'

/** Text pages read at most (a whole cookbook still reads in a few seconds). */
export const MAX_TEXT_PAGES = 80
/** Scanned pages rendered at most (they are read as photos of one recipe). */
export const MAX_SCAN_PAGES = 4
/** Long side of a rendered page: the size photos are read at. */
const RENDER_SIDE = 1568

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

let loading: Promise<PdfJs> | null = null

/** pdf.js and its worker, loaded on first use. */
export function loadPdfJs(): Promise<PdfJs> {
  loading ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
    if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    return pdfjs
  })().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

/**
 * Scanned PDFs from office scanners are mostly JBIG2 / CCITT (black and white) or JPEG 2000 images, which pdf.js
 * decodes with WebAssembly modules it fetches by file name. Vite gives each file its own hashed URL, so this hands
 * them over one by one instead of from one folder.
 */
const WASM: Record<string, () => Promise<{ default: string }>> = {
  'jbig2.wasm': () => import('pdfjs-dist/wasm/jbig2.wasm?url'),
  'openjpeg.wasm': () => import('pdfjs-dist/wasm/openjpeg.wasm?url'),
}

class BinaryData {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const load = kind === 'wasmUrl' ? WASM[filename] : undefined
    if (!load) throw new Error(`No ${kind} data for ${filename}`)
    const res = await fetch((await load()).default)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  }
}

export async function readPdf(bytes: Uint8Array, ctx: ReadContext, pdfjs?: PdfJs): Promise<Material> {
  ctx.onProgress(0.04, 'Reading PDF')
  const lib = pdfjs ?? (await loadPdfJs())
  throwIfAborted(ctx.signal)
  const task = lib.getDocument({
    // pdf.js takes ownership of (detaches) the buffer it is given.
    data: bytes.slice(),
    verbosity: 0,
    BinaryDataFactory: BinaryData,
    useWorkerFetch: false,
    // Text and scanned images only: no fonts to embed in the page, no annotations, no forms.
    disableFontFace: true,
    enableXfa: false,
  })
  const abort = () => void task.destroy()
  ctx.signal?.addEventListener('abort', abort)
  try {
    let doc: Awaited<typeof task.promise>
    try {
      doc = await task.promise
    } catch (e) {
      throwIfAborted(ctx.signal)
      if ((e as { name?: string })?.name === 'PasswordException') {
        throw new FileImportError('locked', 'This PDF is protected with a password.', 'Open it, save or print a copy without the password, then try again.')
      }
      throw new FileImportError('damaged', 'This PDF couldn’t be opened. It may be damaged.', 'Try saving or printing it to PDF again, or take a screenshot of the recipe.')
    }
    const total = doc.numPages
    const count = Math.min(total, MAX_TEXT_PAGES)
    const pages: string[] = []
    let withText = 0
    for (let i = 1; i <= count; i++) {
      throwIfAborted(ctx.signal)
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const text = pageText(content.items as PdfTextItem[])
      pages.push(text)
      if (text.replace(/\s/g, '').length >= 30) withText++
      page.cleanup()
      ctx.onProgress(0.04 + 0.5 * (i / count), count > 1 ? `Reading page ${i} of ${count}` : 'Reading the page')
    }

    const out = emptyMaterial()
    const text = joinPages(pages)
    // A text layer worth reading: enough words on at least one page. (Scans sometimes carry a few stray characters.)
    if (withText > 0 && text.replace(/\s/g, '').length >= 120) {
      ctx.onProgress(0.56, `Found text on ${withText} ${withText === 1 ? 'page' : 'pages'}`)
      out.texts.push({ text })
      if (total > count) out.notes.push(`Read the first ${count} of ${total} pages.`)
      return out
    }

    // Scanned: render the first pages as photos.
    const scanCount = Math.min(total, MAX_SCAN_PAGES)
    ctx.onProgress(0.5, `No text inside: scanning ${scanCount} ${scanCount === 1 ? 'page' : 'pages'}`)
    const images: Blob[] = []
    for (let i = 1; i <= scanCount; i++) {
      throwIfAborted(ctx.signal)
      const page = await doc.getPage(i)
      images.push(await renderPage(page))
      page.cleanup()
      ctx.onProgress(0.5 + 0.2 * (i / scanCount), scanCount > 1 ? `Scanning page ${i} of ${scanCount}` : 'Scanning the page')
    }
    out.scans.push(images)
    if (total > scanCount) out.notes.push(`Scanned the first ${scanCount} of ${total} pages.`)
    return out
  } finally {
    ctx.signal?.removeEventListener('abort', abort)
    void task.destroy().catch(() => {})
  }
}

type PdfPage = Awaited<ReturnType<Awaited<ReturnType<PdfJs['getDocument']>['promise']>['getPage']>>

async function renderPage(page: PdfPage): Promise<Blob> {
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(3, RENDER_SIDE / Math.max(base.width, base.height))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  await page.render({ canvas, viewport, background: '#ffffff' }).promise
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  canvas.width = canvas.height = 0
  if (!blob) throw new FileImportError('damaged', 'This PDF’s pages couldn’t be turned into pictures.', 'Take a screenshot of the recipe and import that instead.')
  return blob
}
