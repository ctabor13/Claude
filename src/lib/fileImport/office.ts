// Office documents and books: Word (.docx, through mammoth), OpenDocument text (.odt), EPUB and Excel (.xlsx).
// All of them are zips of XML; mammoth and JSZip load on first use.
import { decodeHtmlEntities, htmlToText, tidyText, toArrayBuffer } from './decode'
import { emptyMaterial, FileImportError, type Material, type ReadContext } from './types'
import type JSZipType from 'jszip'

export async function loadZip(bytes: Uint8Array): Promise<JSZipType> {
  const { default: JSZip } = await import('jszip')
  try {
    return await JSZip.loadAsync(bytes)
  } catch {
    throw new FileImportError('damaged', 'This file couldn’t be opened. It may be damaged or only partly downloaded.', 'Try downloading or saving it again.')
  }
}

/** Biggest picture kept from a Word file as a cover candidate. */
const MAX_PICTURE = 6_000_000

/* ------------------------------------------------------------------ Word */

/** Word: text with headings and lists through mammoth; pictures kept as cover candidates. */
export async function readDocx(bytes: Uint8Array, ctx: ReadContext): Promise<Material> {
  ctx.onProgress(0.1, 'Opening Word document')
  const out = emptyMaterial()
  const pictures: Blob[] = []
  let text = ''
  try {
    const { default: mammoth } = await import('mammoth/mammoth.browser.min.js')
    const result = await mammoth.convertToHtml(
      { arrayBuffer: toArrayBuffer(bytes) },
      {
        ignoreEmptyParagraphs: true,
        convertImage: mammoth.images.imgElement(async (image) => {
          try {
            const data = await image.readAsArrayBuffer()
            if (data.byteLength > 8000 && data.byteLength < MAX_PICTURE && /^image\/(jpe?g|png|webp|gif)/.test(image.contentType)) {
              pictures.push(new Blob([data], { type: image.contentType }))
            }
          } catch {
            /* a picture that can't be read is just skipped */
          }
          return { src: '' }
        }),
      },
    )
    text = htmlToText(result.value)
  } catch {
    // mammoth couldn't read it: pull the paragraphs out of the XML directly.
    text = await docxXmlText(bytes)
  }
  ctx.onProgress(0.45, 'Reading the text')
  if (!text.trim()) throw new FileImportError('empty', 'This Word document has no text in it.', 'If the recipe is a picture inside the document, save the picture and import that instead.')
  out.texts.push({ text })
  out.pictures.push(...pictures)
  return out
}

/** Word's document.xml read directly: paragraphs, headings set apart, list items as "• " lines. */
export async function docxXmlText(bytes: Uint8Array): Promise<string> {
  const zip = await loadZip(bytes)
  const xml = await zip.file('word/document.xml')?.async('string')
  if (!xml) throw new FileImportError('damaged', 'This Word document couldn’t be read.', 'Open it in Word or Google Docs and save it again as .docx or PDF.')
  const lines: string[] = []
  for (const p of xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? []) {
    const style = /<w:pStyle\s+w:val="([^"]+)"/.exec(p)?.[1] ?? ''
    const listItem = /<w:numPr>/.test(p)
    const parts: string[] = []
    for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g)) {
      parts.push(m[0].startsWith('<w:tab') ? '\t' : m[0].startsWith('<w:br') || m[0].startsWith('<w:cr') ? '\n' : m[1])
    }
    const text = decodeHtmlEntities(parts.join('')).trim()
    if (!text) {
      lines.push('')
      continue
    }
    const heading = /^(heading|title|subtitle)/i.test(style)
    if (heading) lines.push('')
    lines.push(listItem ? '• ' + text : text)
    if (heading) lines.push('')
  }
  return tidyText(lines.join('\n'))
}

/* ------------------------------------------------------------- OpenDocument */

export async function readOdt(bytes: Uint8Array, ctx: ReadContext): Promise<Material> {
  ctx.onProgress(0.1, 'Opening document')
  const zip = await loadZip(bytes)
  const xml = await zip.file('content.xml')?.async('string')
  if (!xml) throw new FileImportError('damaged', 'This document couldn’t be read.', 'Save it again as .docx or PDF and try that.')
  const text = tidyText(
    decodeHtmlEntities(
      xml
        .replace(/<text:tab\/>/g, '\t')
        .replace(/<text:s(?:\s+text:c="(\d+)")?\/>/g, (_m, n: string | undefined) => ' '.repeat(Number(n) || 1))
        .replace(/<text:line-break\/>/g, '\n')
        .replace(/<text:list-item[^>]*>/g, '\n• ')
        .replace(/<text:h[^>]*>/g, '\n\n')
        .replace(/<\/text:h>/g, '\n\n')
        .replace(/<\/text:p>/g, '\n')
        .replace(/<office:annotation[\s\S]*?<\/office:annotation>/g, '')
        .replace(/<[^>]+>/g, ''),
    ).replace(/•\s*\n+\s*/g, '• '),
  )
  if (!text) throw new FileImportError('empty', 'This document has no text in it.')
  const out = emptyMaterial()
  out.texts.push({ text })
  return out
}

/* --------------------------------------------------------------------- EPUB */

/** Chapters in reading order (the spine), as text. Cookbooks become many recipes. */
export async function readEpub(bytes: Uint8Array, ctx: ReadContext): Promise<Material> {
  ctx.onProgress(0.06, 'Opening book')
  const zip = await loadZip(bytes)
  const container = (await zip.file('META-INF/container.xml')?.async('string')) ?? ''
  const opfPath = /full-path="([^"]+)"/.exec(container)?.[1]
  const opf = opfPath ? ((await zip.file(opfPath)?.async('string')) ?? '') : ''
  const base = opfPath?.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const manifest = new Map<string, string>()
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = /\bid="([^"]+)"/.exec(m[0])?.[1]
    const href = /\bhref="([^"]+)"/.exec(m[0])?.[1]
    const type = /\bmedia-type="([^"]+)"/.exec(m[0])?.[1] ?? ''
    if (id && href && /html/.test(type)) manifest.set(id, base + decodeURIComponent(href))
  }
  let order = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => manifest.get(m[1])).filter((p): p is string => !!p)
  if (!order.length) order = Object.keys(zip.files).filter((n) => /\.x?html?$/i.test(n)).sort()
  const chapters: string[] = []
  for (let i = 0; i < order.length; i++) {
    const html = await zip.file(order[i])?.async('string')
    if (html) chapters.push(htmlToText(html))
    if (i % 4 === 0) ctx.onProgress(0.06 + 0.4 * (i / order.length), `Reading chapter ${i + 1} of ${order.length}`)
  }
  const text = chapters.filter(Boolean).join('\n\n')
  if (!text.trim()) throw new FileImportError('empty', 'This book has no text we could read.', 'Books with copy protection (DRM) can’t be read by other apps.')
  const out = emptyMaterial()
  out.texts.push({ text })
  return out
}

/* --------------------------------------------------------------------- Excel */

/** The first worksheet as rows of cell text. */
export async function xlsxRows(bytes: Uint8Array): Promise<string[][]> {
  const zip = await loadZip(bytes)
  const shared: string[] = []
  const sst = await zip.file('xl/sharedStrings.xml')?.async('string')
  for (const si of sst?.match(/<si>[\s\S]*?<\/si>/g) ?? []) {
    shared.push(decodeHtmlEntities([...si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')))
  }
  const sheetName = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => sheetNo(a) - sheetNo(b))[0]
  const sheet = sheetName ? await zip.file(sheetName)?.async('string') : null
  if (!sheet) throw new FileImportError('empty', 'This spreadsheet is empty.')
  const rows: string[][] = []
  for (const row of sheet.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
    const cells: string[] = []
    for (const c of row.match(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c)?.[1]
      const col = ref ? colIndex(ref) : cells.length
      const type = /\bt="([^"]+)"/.exec(c)?.[1]
      let value = ''
      if (type === 's') value = shared[Number(/<v>([^<]*)<\/v>/.exec(c)?.[1])] ?? ''
      else if (type === 'inlineStr') value = decodeHtmlEntities([...c.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))
      else value = decodeHtmlEntities(/<v>([^<]*)<\/v>/.exec(c)?.[1] ?? '')
      while (cells.length < col) cells.push('')
      cells[col] = value
    }
    rows.push(cells)
  }
  return rows
}

function sheetNo(name: string) {
  return Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0)
}

function colIndex(letters: string): number {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}
