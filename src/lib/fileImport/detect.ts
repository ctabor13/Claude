// What is this file? Magic bytes first (names and MIME types lie), then the MIME type, then the extension.
import { decodeText, looksBinary } from './decode'
import type { FileKind } from './types'

export interface Detected {
  kind: FileKind
  /** for images: the MIME type to label the blob with */
  mime?: string
}

const latin1 = (bytes: Uint8Array, from = 0, to = bytes.length) => {
  let s = ''
  const end = Math.min(to, bytes.length)
  for (let i = Math.max(0, from); i < end; i++) s += String.fromCharCode(bytes[i])
  return s
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]{1,12})$/i.exec(name.trim())
  return m ? m[1].toLowerCase() : ''
}

/** Sniffs the first bytes (and, for zips and OLE files, the entry names) to tell what a file is. */
export function detectKind(bytes: Uint8Array, name = '', mime = ''): Detected {
  const ext = extensionOf(name)
  const type = mime.toLowerCase().split(';')[0].trim()

  const magic = fromMagic(bytes, ext)
  if (magic) return magic

  // Text-based formats: look at the start of the text.
  if (bytes.length && !looksBinary(bytes)) {
    const fromText = fromContent(decodeText(bytes.subarray(0, 8192)), ext, type)
    if (fromText) return { kind: fromText }
  }

  const byMime = fromMime(type)
  if (byMime) return byMime
  const byExt = fromExtension(ext)
  if (byExt) return byExt
  if (bytes.length && !looksBinary(bytes)) return { kind: 'text' }
  return { kind: 'unknown' }
}

function fromMagic(b: Uint8Array, ext: string): Detected | null {
  if (b.length < 4) return null
  if (latin1(b, 0, 1024).includes('%PDF-')) return { kind: 'pdf' }
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06])) return { kind: zipKind(b, ext) }
  if (startsWith(b, [0x1f, 0x8b])) return { kind: ext === 'paprikarecipe' ? 'paprika' : 'gzip' }
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { kind: oleKind(b, ext) }
  if (latin1(b, 0, 6) === '{\\rtf1' || latin1(b, 0, 5) === '{\\rtf') return { kind: 'rtf' }
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg' }
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return { kind: 'image', mime: 'image/png' }
  if (latin1(b, 0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif' }
  if (latin1(b, 0, 4) === 'RIFF' && latin1(b, 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' }
  if (latin1(b, 0, 2) === 'BM' && b.length > 26 && b[14] >= 12 && b[15] === 0) return { kind: 'image', mime: 'image/bmp' }
  if (latin1(b, 4, 8) === 'ftyp') {
    const brand = latin1(b, 8, 12)
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return { kind: 'image', mime: 'image/heic' }
    if (/^avi[fs]$/.test(brand)) return { kind: 'image', mime: 'image/avif' }
  }
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return { kind: 'image', mime: 'image/tiff' }
  return null
}

/** Office files, books and app exports are all zips: the entry names tell them apart. */
function zipKind(b: Uint8Array, ext: string): FileKind {
  // The "mimetype" entry of ODF and EPUB files is stored first and uncompressed.
  const head = latin1(b, 30, 120)
  if (head.startsWith('mimetypeapplication/epub+zip')) return 'epub'
  if (head.startsWith('mimetypeapplication/vnd.oasis.opendocument.text')) return 'odt'
  if (head.startsWith('mimetypeapplication/vnd.oasis.opendocument.spreadsheet')) return 'spreadsheet'
  if (head.startsWith('mimetypeapplication/vnd.oasis.opendocument.presentation')) return 'presentation'
  // Entry names live in the local headers and in the central directory at the end.
  const names = latin1(b, 0, 65536) + latin1(b, b.length - 262144)
  if (names.includes('word/document.xml')) return 'docx'
  if (names.includes('xl/workbook.xml') || names.includes('xl/worksheets/')) return 'xlsx'
  if (names.includes('ppt/presentation.xml') || names.includes('ppt/slides/')) return 'presentation'
  if (names.includes('.paprikarecipe') || ext === 'paprikarecipes') return 'paprika'
  if (names.includes('Index/Document.iwa') || ext === 'pages') return 'pages'
  if (ext === 'numbers') return 'spreadsheet'
  if (ext === 'key') return 'presentation'
  if (ext === 'docx' || ext === 'docm' || ext === 'dotx') return 'docx'
  if (ext === 'epub') return 'epub'
  if (ext === 'odt') return 'odt'
  if (ext === 'xlsx') return 'xlsx'
  return 'zip'
}

/** Word 97-2003, Excel 97-2003, Outlook messages... share one container format (OLE2 / CFB). */
function oleKind(b: Uint8Array, ext: string): FileKind {
  const wide = (s: string) => [...s].map((c) => c + '\0').join('')
  const all = latin1(b, 0, Math.min(b.length, 4 * 1024 * 1024))
  if (all.includes(wide('WordDocument'))) return 'doc'
  if (all.includes(wide('Workbook')) || all.includes(wide('Book'))) return 'spreadsheet'
  if (all.includes(wide('PowerPoint Document'))) return 'presentation'
  if (ext === 'xls') return 'spreadsheet'
  if (ext === 'ppt') return 'presentation'
  return 'doc'
}

const MM_START = /^(?:MMMMM|-----)-+\s*Recipe via Meal-Master/im
const MXP_START = /^\s*\*\s*Exported from\s+MasterCook/im

function fromContent(head: string, ext: string, type: string): FileKind | null {
  const s = head.replace(/^﻿/, '')
  const t = s.trimStart()
  if (MM_START.test(s)) return 'mealmaster'
  if (MXP_START.test(s)) return 'mastercook'
  if (/^\{\\rtf/.test(t)) return 'rtf'
  // MHTML ("Save page as: single file") and emails are MIME messages: headers, then a blank line.
  const headers = /^((?:[A-Za-z][\w-]*:[^\n]*\n(?:[ \t][^\n]*\n)*){2,})\r?\n/.exec(s.replace(/\r\n/g, '\n'))
  if (headers) {
    const h = headers[1]
    if (/^content-type:\s*multipart\/related/im.test(h) || /^snapshot-content-location:/im.test(h)) return 'mhtml'
    if (/^(from|to|subject|date|message-id|received|return-path|delivered-to):/im.test(h) && /^(from|subject):/im.test(h)) return 'email'
  }
  if (/^(\{|\[)/.test(t)) {
    if (ext === 'csv' || ext === 'tsv') return 'csv'
    return 'json'
  }
  if (/^<\?xml/i.test(t)) {
    if (/<html[\s>]/i.test(s)) return 'html'
    return 'xml'
  }
  if (/^<!doctype\s+html|^<html[\s>]|^<head[\s>]|^<body[\s>]|^<meta\s|^<!--\s*saved from url/i.test(t)) return 'html'
  if (ext === 'csv' || ext === 'tsv' || type === 'text/csv' || type === 'text/tab-separated-values') return 'csv'
  if (ext === 'md' || ext === 'markdown' || type === 'text/markdown') return 'markdown'
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml' || type === 'text/html') return 'html'
  if (/<(div|p|span|table|h[1-6]|ul|li|br)[\s>/]/i.test(s) && (s.match(/<\/?[a-z][^>]*>/gi)?.length ?? 0) > 6) return 'html'
  return null
}

function fromMime(type: string): Detected | null {
  if (!type || type === 'application/octet-stream') return null
  if (type === 'application/pdf') return { kind: 'pdf' }
  if (type.includes('wordprocessingml')) return { kind: 'docx' }
  if (type === 'application/msword') return { kind: 'doc' }
  if (type === 'application/vnd.oasis.opendocument.text') return { kind: 'odt' }
  if (type === 'application/epub+zip') return { kind: 'epub' }
  if (type === 'application/rtf' || type === 'text/rtf') return { kind: 'rtf' }
  if (type === 'text/html' || type === 'application/xhtml+xml') return { kind: 'html' }
  if (type === 'multipart/related' || type === 'application/x-mimearchive') return { kind: 'mhtml' }
  if (type === 'message/rfc822') return { kind: 'email' }
  if (type === 'application/json' || type === 'application/ld+json') return { kind: 'json' }
  if (type === 'text/csv' || type === 'text/tab-separated-values') return { kind: 'csv' }
  if (type.includes('spreadsheetml')) return { kind: 'xlsx' }
  if (type.includes('ms-excel') || type.includes('opendocument.spreadsheet')) return { kind: 'spreadsheet' }
  if (type.includes('presentation') || type.includes('powerpoint')) return { kind: 'presentation' }
  if (type === 'text/markdown') return { kind: 'markdown' }
  if (type.startsWith('image/')) return { kind: 'image', mime: type }
  if (type === 'application/zip' || type === 'application/x-zip-compressed') return { kind: 'zip' }
  if (type === 'application/gzip' || type === 'application/x-gzip') return { kind: 'gzip' }
  if (type.startsWith('text/')) return { kind: 'text' }
  if (type.endsWith('/xml') || type.endsWith('+xml')) return { kind: 'xml' }
  return null
}

const EXT: Record<string, FileKind> = {
  pdf: 'pdf', docx: 'docx', docm: 'docx', dotx: 'docx', doc: 'doc', dot: 'doc', odt: 'odt', epub: 'epub', rtf: 'rtf',
  html: 'html', htm: 'html', xhtml: 'html', mht: 'mhtml', mhtml: 'mhtml', eml: 'email', txt: 'text', text: 'text',
  md: 'markdown', markdown: 'markdown', json: 'json', jsonld: 'json', csv: 'csv', tsv: 'csv', xlsx: 'xlsx',
  xls: 'spreadsheet', ods: 'spreadsheet', numbers: 'spreadsheet', ppt: 'presentation', pptx: 'presentation',
  key: 'presentation', pages: 'pages', mmf: 'mealmaster', mm: 'mealmaster', mxp: 'mastercook', mx2: 'xml',
  paprikarecipes: 'paprika', paprikarecipe: 'paprika', zip: 'zip', gz: 'gzip', xml: 'xml',
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', heic: 'image', heif: 'image', avif: 'image', bmp: 'image',
}

function fromExtension(ext: string): Detected | null {
  const kind = EXT[ext]
  if (!kind) return null
  if (kind === 'image') return { kind, mime: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` }
  return { kind }
}

/** What to call each kind on a file card. */
export const KIND_LABEL: Record<FileKind, string> = {
  pdf: 'PDF',
  docx: 'Word document',
  doc: 'Word 97-2003 document',
  odt: 'OpenDocument text',
  epub: 'EPUB book',
  rtf: 'Rich text',
  html: 'Web page',
  mhtml: 'Saved web page',
  email: 'Email',
  text: 'Text',
  markdown: 'Markdown',
  json: 'JSON',
  csv: 'Spreadsheet (CSV)',
  xlsx: 'Excel spreadsheet',
  mealmaster: 'Meal-Master',
  mastercook: 'MasterCook',
  paprika: 'Paprika export',
  gzip: 'Compressed file',
  xml: 'XML',
  image: 'Photo',
  zip: 'Zip archive',
  spreadsheet: 'Spreadsheet',
  presentation: 'Presentation',
  pages: 'Pages document',
  unknown: 'File',
}
