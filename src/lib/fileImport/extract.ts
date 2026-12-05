// One file in, everything recipe-like out: works out what the file is and pulls out its text, structured recipes,
// scanned pages and pictures. Archives and email attachments are opened and read entry by entry.
import { recipesFromRows, parseCsv } from './csv'
import { decodeText, htmlToText, looksBinary, tidyText, toArrayBuffer } from './decode'
import { detectKind, extensionOf, KIND_LABEL } from './detect'
import { readJsonValue, parseJsonLoose, isPaprika, paprikaRecipe } from './json'
import { docText, isEncryptedDoc } from './legacyDoc'
import { isMasterCook, isMealMaster, parseMasterCook, parseMealMaster } from './mealmaster'
import { cleanEmailText, readEmail, readMhtml } from './mime'
import { loadZip, readDocx, readEpub, readOdt, xlsxRows } from './office'
import { readPdf } from './pdf'
import { rtfToText } from './rtf'
import { savedPageUrl, structuredRecipesInHtml } from './web'
import { emptyMaterial, FileImportError, mergeMaterial, throwIfAborted, type FileKind, type Material, type ReadContext } from './types'

export interface FileInput {
  name: string
  type: string
  bytes: Uint8Array
}

/** Biggest file read at all. */
export const MAX_FILE_BYTES = 150 * 1024 * 1024
/** Most entries read from one archive, and how much they may unpack to. */
const MAX_ZIP_ENTRIES = 400
const MAX_ZIP_BYTES = 400 * 1024 * 1024
const MAX_DEPTH = 3

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i

export async function extractMaterial(input: FileInput, ctx: ReadContext): Promise<{ kind: FileKind; material: Material }> {
  const { kind, mime } = detectKind(input.bytes, input.name, input.type)
  throwIfAborted(ctx.signal)
  const material = await readKind(kind, input, ctx, mime)
  material.label ??= KIND_LABEL[kind]
  return { kind, material }
}

async function readKind(kind: FileKind, input: FileInput, ctx: ReadContext, mime?: string): Promise<Material> {
  const { bytes } = input
  const out = emptyMaterial()
  switch (kind) {
    case 'pdf':
      return readPdf(bytes, ctx)
    case 'docx':
      return readDocx(bytes, ctx)
    case 'odt':
      return readOdt(bytes, ctx)
    case 'epub':
      return readEpub(bytes, ctx)
    case 'doc': {
      ctx.onProgress(0.15, 'Reading Word document')
      if (isEncryptedDoc(bytes)) throw new FileImportError('locked', 'This Word document is protected with a password.', 'Open it in Word, remove the password, and save it as .docx or PDF.')
      const text = docText(bytes)
      if (text.replace(/\s/g, '').length < 40) throw legacyDoc()
      out.texts.push({ text })
      out.notes.push('Older Word file: the text was read on a best-effort basis.')
      return out
    }
    case 'rtf':
      ctx.onProgress(0.2, 'Reading rich text')
      out.texts.push({ text: rtfToText(decodeText(bytes)) })
      return out
    case 'html': {
      ctx.onProgress(0.2, 'Reading web page')
      const html = decodeText(bytes, charsetOf(bytes))
      return htmlMaterial(html, savedPageUrl(html))
    }
    case 'mhtml': {
      ctx.onProgress(0.2, 'Reading saved web page')
      const page = readMhtml(bytes)
      if (!page) throw new FileImportError('empty', 'This saved page has no web page inside it.')
      return htmlMaterial(page.html, page.url ?? savedPageUrl(page.html))
    }
    case 'email':
      return readEmailFile(input, ctx)
    case 'json': {
      ctx.onProgress(0.2, 'Reading JSON')
      const text = decodeText(bytes)
      const root = parseJsonLoose(text)
      if (root === undefined) return textMaterial(text)
      const found = readJsonValue(root)
      if (!found) throw new FileImportError('norecipe', 'This JSON file doesn’t hold any recipes we recognise.', 'Exports in schema.org (JSON-LD) format work best. Most recipe apps can export that.')
      return found
    }
    case 'csv': {
      ctx.onProgress(0.2, 'Reading spreadsheet')
      return rowsMaterial(parseCsv(decodeText(bytes)))
    }
    case 'xlsx':
      ctx.onProgress(0.2, 'Reading spreadsheet')
      return rowsMaterial(await xlsxRows(bytes))
    case 'mealmaster':
    case 'mastercook':
    case 'text':
    case 'markdown':
    case 'xml':
      ctx.onProgress(0.2, 'Reading text')
      return textMaterial(decodeText(bytes), kind)
    case 'paprika':
    case 'gzip':
      return readCompressed(kind, input, ctx)
    case 'zip':
      return readZip(bytes, ctx)
    case 'image': {
      ctx.onProgress(0.2, 'Looking at the photo')
      const blob = new Blob([toArrayBuffer(bytes)], { type: mime || input.type || 'image/jpeg' })
      if (!(await decodable(blob))) {
        const heic = /hei[cf]/.test(blob.type)
        throw new FileImportError(
          'unsupported',
          heic ? 'HEIC photos can’t be opened here.' : 'This picture format can’t be opened here.',
          'Share or save it as a JPEG (most gallery apps can convert it), or take a screenshot of it.',
        )
      }
      out.scans.push([blob])
      return out
    }
    case 'spreadsheet':
      throw new FileImportError('unsupported', 'This kind of spreadsheet can’t be read here.', 'Save it as CSV or Excel (.xlsx), with columns like Title, Ingredients and Instructions, and import that.')
    case 'presentation':
      throw new FileImportError('unsupported', 'Presentations can’t be read here yet.', 'Export it as a PDF and import that instead.')
    case 'pages':
      throw new FileImportError('unsupported', 'Apple Pages documents can’t be read here.', 'In Pages, choose File > Export To > PDF or Word, then import that.')
    case 'unknown':
      if (!looksBinary(bytes)) return textMaterial(decodeText(bytes))
      throw new FileImportError(
        'unsupported',
        'We couldn’t read this kind of file.',
        'Try a PDF, Word document, web page, photo, text file or a recipe app’s export.',
      )
  }
}

/** A page: its structured recipes when it has any (all of them), else its text (and HTML) to read. */
function htmlMaterial(html: string, url?: string): Material {
  const out = emptyMaterial()
  const structured = structuredRecipesInHtml(html, url)
  if (structured.length) {
    out.recipes.push(...structured)
    if (/itemprop=["']?recipeDirections/i.test(html)) out.label = structured.length > 1 ? 'Recipe Keeper export' : 'Recipe Keeper recipe'
    return out
  }
  out.texts.push({ text: htmlToText(html), html, sourceUrl: url })
  return out
}

/** JPEG, PNG, WebP and GIF always open; HEIC, AVIF, TIFF and BMP only where the WebView can decode them. */
async function decodable(blob: Blob): Promise<boolean> {
  if (/^image\/(jpeg|png|webp|gif)$/.test(blob.type) || typeof createImageBitmap !== 'function') return true
  try {
    const bitmap = await createImageBitmap(blob)
    bitmap.close()
    return true
  } catch {
    return false
  }
}

function legacyDoc() {
  return new FileImportError(
    'legacy',
    'This older Word file (.doc) couldn’t be read.',
    'Open it in Word or Google Docs and save it as .docx or PDF, then import that.',
  )
}

function charsetOf(bytes: Uint8Array): string | undefined {
  const head = decodeText(bytes.subarray(0, 2048))
  return /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
}

/** Plain text: classic recipe formats are recognised by their content, Markdown and XML are tidied first. */
function textMaterial(raw: string, kind?: FileKind): Material {
  const out = emptyMaterial()
  const text = tidyText(raw)
  if (!text) throw new FileImportError('empty', 'This file is empty.')
  if (isMealMaster(text)) {
    out.recipes.push(...parseMealMaster(text).map((recipe) => ({ recipe })))
    out.label = 'Meal-Master'
    if (out.recipes.length) return out
  }
  if (isMasterCook(text)) {
    out.recipes.push(...parseMasterCook(text).map((recipe) => ({ recipe })))
    out.label = 'MasterCook'
    if (out.recipes.length) return out
  }
  if (kind === 'xml') {
    out.texts.push({ text: tidyText(htmlToText(text.replace(/<\?xml[^>]*>/, '').replace(/<\/(\w+:)?(\w+)>/g, '</$2>\n'))) })
    return out
  }
  out.texts.push({ text: kind === 'markdown' || /^#{1,4}\s|\*\*\w/m.test(text) ? unMarkdown(text) : text })
  return out
}

/** Markdown down to plain lines: headings, emphasis and links unwrapped. */
export function unMarkdown(md: string): string {
  return md
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, '\n$1\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 $2')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '• ')
    .replace(/^>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function rowsMaterial(rows: string[][]): Material {
  const out = emptyMaterial()
  const recipes = recipesFromRows(rows)
  if (!recipes.length) {
    throw new FileImportError(
      'norecipe',
      'This spreadsheet doesn’t have recipe columns we recognise.',
      'Give the first row headings like Title, Ingredients and Instructions, one recipe per row.',
    )
  }
  out.recipes.push(...recipes.map((recipe) => ({ recipe })))
  return out
}

/* -------------------------------------------------------------------- email */

async function readEmailFile(input: FileInput, ctx: ReadContext): Promise<Material> {
  ctx.onProgress(0.15, 'Reading email')
  const mail = readEmail(input.bytes)
  const out = emptyMaterial()
  // The plain-text part when there is one; otherwise the HTML part without the quoted earlier messages.
  const html = mail.text ? undefined : mail.html?.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '').replace(/<div[^>]+class=["']?gmail_quote[\s\S]*$/i, '')
  const text = mail.text || (html ? cleanEmailText(htmlToText(html)) : '')
  if (text.trim()) out.texts.push({ text, html, title: mail.subject })
  if (ctx.depth < MAX_DEPTH) {
    let k = 0
    for (const a of mail.attachments.slice(0, 12)) {
      k++
      try {
        const sub = await extractMaterial(
          { name: a.name, type: a.type, bytes: a.bytes },
          { ...ctx, name: a.name, depth: ctx.depth + 1, onProgress: (p, label) => ctx.onProgress(0.15 + 0.4 * ((k - 1 + p) / mail.attachments.length), label) },
        )
        // An email's signature logo isn't the recipe: only big pictures count.
        if (sub.material.scans.length && a.bytes.length < 40_000) continue
        mergeMaterial(out, sub.material)
      } catch (e) {
        if (isAbort(e)) throw e
        out.notes.push(`The attachment ${a.name} couldn’t be read.`)
      }
    }
  }
  if (!out.texts.length && !out.recipes.length && !out.scans.length) throw new FileImportError('empty', 'This email is empty.')
  return out
}

/* --------------------------------------------------------------- compressed */

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new FileImportError('unsupported', 'Compressed files can’t be opened on this device.', 'Update Android System WebView (or Chrome) and try again.')
  }
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes)
      c.close()
    },
  }).pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size > MAX_ZIP_BYTES) throw new FileImportError('toobig', 'This file unpacks to something too big to read here.')
  }
  const out = new Uint8Array(size)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

/** A single gzipped file: a .paprikarecipe (gzipped JSON) or anything .gz. */
async function readCompressed(kind: FileKind, input: FileInput, ctx: ReadContext): Promise<Material> {
  if (kind === 'paprika' && input.bytes[0] === 0x50 && input.bytes[1] === 0x4b) return readZip(input.bytes, ctx, 'Paprika export')
  ctx.onProgress(0.15, 'Unpacking')
  let inner: Uint8Array
  try {
    inner = await gunzip(input.bytes)
  } catch (e) {
    if (e instanceof FileImportError) throw e
    throw new FileImportError('damaged', 'This compressed file couldn’t be unpacked. It may be damaged.')
  }
  if (ctx.depth >= MAX_DEPTH) throw new FileImportError('unsupported', 'This file is packed too many times over to read.')
  const name = input.name.replace(/\.(gz|tgz)$/i, '')
  const sub = await extractMaterial({ name, type: '', bytes: inner }, { ...ctx, name, depth: ctx.depth + 1 })
  if (kind === 'paprika') sub.material.label = 'Paprika recipe'
  return sub.material
}

/* ---------------------------------------------------------------------- zip */

const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError'

function dirOf(path: string) {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i + 1)
}

/** "images/../a.jpg" -> "a.jpg", relative to the entry's folder. */
function resolvePath(base: string, rel: string): string {
  const parts = (rel.startsWith('/') ? rel.slice(1) : base + rel).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (p === '..') out.pop()
    else if (p && p !== '.') out.push(p)
  }
  return out.join('/')
}

/** Every entry of a zip, read like a file of its own; photos next to a recipe become its cover. */
async function readZip(bytes: Uint8Array, ctx: ReadContext, label?: string): Promise<Material> {
  ctx.onProgress(0.05, 'Opening archive')
  const zip = await loadZip(bytes)
  if (ctx.depth >= MAX_DEPTH) throw new FileImportError('unsupported', 'This archive is packed too many times over to read.')
  const all = Object.values(zip.files).filter((e) => !e.dir && !/(^|\/)(__MACOSX|\.[^/]*)(\/|$)/.test(e.name) && !/(^|\/)(thumbs\.db|desktop\.ini)$/i.test(e.name))
  const images = new Map(all.filter((e) => IMAGE_EXT.test(e.name)).map((e) => [e.name.toLowerCase(), e]))
  const docs = all.filter((e) => !IMAGE_EXT.test(e.name)).slice(0, MAX_ZIP_ENTRIES)
  const out = emptyMaterial()
  if (label) out.label = label
  const imageBlob = async (path: string) => {
    const e = images.get(path.toLowerCase())
    if (!e) return undefined
    const data = await e.async('uint8array')
    const ext = extensionOf(e.name)
    return new Blob([toArrayBuffer(data)], { type: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg' })
  }
  const usedImages = new Set<string>()

  if (!docs.length) {
    // Only pictures: each is a photo of a recipe.
    const pics = [...images.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).slice(0, 12)
    for (const e of pics) {
      const blob = await imageBlob(e.name)
      if (blob) out.scans.push([blob])
    }
    if (images.size > pics.length) out.notes.push(`Read the first ${pics.length} of ${images.size} photos.`)
    if (!out.scans.length) throw new FileImportError('empty', 'This archive is empty.')
    return out
  }

  let unpacked = 0
  let failed = 0
  let firstError: unknown = null
  const paprika = docs.every((e) => /\.paprikarecipe$/i.test(e.name))
  if (paprika) out.label = 'Paprika export'
  for (let k = 0; k < docs.length; k++) {
    throwIfAborted(ctx.signal)
    const entry = docs[k]
    const short = entry.name.split('/').pop() ?? entry.name
    ctx.onProgress(0.05 + 0.5 * (k / docs.length), docs.length > 1 ? `Reading ${k + 1} of ${docs.length}: ${short}` : `Reading ${short}`)
    try {
      const data = await entry.async('uint8array')
      unpacked += data.length
      if (unpacked > MAX_ZIP_BYTES) {
        out.notes.push('The archive was too big to read all of it.')
        break
      }
      let sub: Material
      if (paprika) {
        const root = parseJsonLoose(decodeText(await gunzip(data)))
        const r = root && typeof root === 'object' && isPaprika(root as Record<string, unknown>) ? paprikaRecipe(root as Record<string, unknown>) : null
        sub = emptyMaterial()
        if (r) sub.recipes.push(r)
      } else {
        sub = (
          await extractMaterial(
            { name: entry.name, type: '', bytes: data },
            { ...ctx, name: entry.name, depth: ctx.depth + 1, onProgress: (p, l) => docs.length === 1 && ctx.onProgress(0.05 + 0.5 * p, l) },
          )
        ).material
      }
      const dir = dirOf(entry.name)
      // Photos the recipes point to (Recipe Keeper's images/...), else a photo in the same folder as a lone recipe.
      for (const r of sub.recipes) {
        if (r.cover || !r.coverPath) continue
        const path = resolvePath(dir, r.coverPath)
        r.cover = await imageBlob(path)
        if (r.cover) usedImages.add(path.toLowerCase())
      }
      const lone = sub.recipes.length + sub.texts.length === 1 ? (sub.recipes[0] ?? sub.texts[0]) : null
      if (lone && !lone.cover && !('recipe' in lone && lone.recipe.image)) {
        const near = [...images.keys()].find((p) => !usedImages.has(p) && (dirOf(p) === dir.toLowerCase() || dirOf(p).startsWith(dir.toLowerCase() + 'images/')) && (dir !== '' || docs.length === 1))
        if (near) {
          lone.cover = await imageBlob(near)
          usedImages.add(near)
        }
      }
      if (sub.label && /Recipe Keeper|Paprika/.test(sub.label)) out.label = sub.label
      mergeMaterial(out, sub)
    } catch (e) {
      if (isAbort(e)) throw e
      failed++
      firstError ??= e
    }
  }
  if (!out.recipes.length && !out.texts.length && !out.scans.length && !out.backup) {
    if (firstError) throw firstError
    throw new FileImportError('empty', 'Nothing in this archive could be read.')
  }
  if (failed) out.notes.push(`${failed} ${failed === 1 ? 'file' : 'files'} inside couldn’t be read.`)
  return out
}
