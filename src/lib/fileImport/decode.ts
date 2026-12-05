// Bytes -> text: encodings (BOMs, UTF-8, UTF-16, Windows-1252), HTML -> readable text, base64 and quoted-printable.

/** Decodes text whatever its encoding: a BOM wins, then strict UTF-8, then UTF-16 without a BOM, then Windows-1252. */
export function decodeText(bytes: Uint8Array, charset?: string | null): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return utf8(bytes.subarray(3))
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return decodeWith('utf-16le', bytes.subarray(2))
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return decodeWith('utf-16be', bytes.subarray(2))
  const named = charset?.trim().toLowerCase().replace(/^["']|["']$/g, '')
  if (named && !/^(utf-?8|us-ascii|ascii)$/.test(named)) {
    const out = tryDecode(named, bytes)
    if (out != null) return out
  }
  const strict = tryDecode('utf-8', bytes, true)
  if (strict != null) return strict
  const utf16 = sniffUtf16(bytes)
  if (utf16) return decodeWith(utf16, bytes)
  return decodeWith('windows-1252', bytes)
}

function utf8(bytes: Uint8Array): string {
  return decodeWith('utf-8', bytes)
}

function decodeWith(label: string, bytes: Uint8Array): string {
  return tryDecode(label, bytes) ?? new TextDecoder('utf-8').decode(bytes)
}

function tryDecode(label: string, bytes: Uint8Array, fatal = false): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes)
  } catch {
    return null
  }
}

/** UTF-16 without a BOM: every other byte is zero in Latin text. */
function sniffUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(bytes.length, 2048) & ~1
  if (n < 8) return null
  let evenZero = 0
  let oddZero = 0
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero++
    if (bytes[i + 1] === 0) oddZero++
  }
  const half = n / 2
  if (oddZero > half * 0.6 && evenZero < half * 0.1) return 'utf-16le'
  if (evenZero > half * 0.6 && oddZero < half * 0.1) return 'utf-16be'
  return null
}

/** Windows-1252 code page as a 256-character string: CP1252[byte] is the character. */
export const CP1252: string = (() => {
  const all = new Uint8Array(256)
  for (let i = 0; i < 256; i++) all[i] = i
  try {
    return new TextDecoder('windows-1252').decode(all)
  } catch {
    return String.fromCharCode(...all)
  }
})()

/** True when the bytes are clearly not text (NULs, lots of control characters). */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 4096)
  if (!n) return false
  if (sniffUtf16(bytes)) return false
  let control = 0
  for (let i = 0; i < n; i++) {
    const b = bytes[i]
    if (b === 0) return true
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) control++
  }
  return control / n > 0.08
}

/** Windows line endings, zero-width characters and non-breaking spaces out; trailing spaces trimmed. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍﻿⁠]/g, '')
    .replace(/[  ]/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/* ------------------------------------------------------------------ HTML -> text */

const BLOCK = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'thead',
  'tfoot', 'tr', 'ul', 'caption', 'center',
])
const HEADING = /^h[1-6]$/
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'canvas', 'button', 'select', 'head', 'title'])

/**
 * Readable text from HTML: one line per block, headings set apart by blank lines, list items as "• " lines,
 * table cells side by side. Scripts, styles and navigation chrome are dropped.
 */
export function htmlToText(html: string): string {
  if (typeof DOMParser === 'undefined') return tidyText(stripTagsLoosely(html))
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return elementText(doc.body ?? doc.documentElement)
}

export function elementText(root: Element): string {
  const out: string[] = []
  let line = ''
  const flush = (blank = false) => {
    const t = line.replace(/[ \t ]+/g, ' ').trim()
    if (t) out.push(t)
    line = ''
    if (blank && out.length && out[out.length - 1] !== '') out.push('')
  }
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      line += node.nodeValue ?? ''
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (SKIP.has(tag) || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return
    if (tag === 'br') {
      flush()
      return
    }
    if (tag === 'img') return
    const heading = HEADING.test(tag)
    const block = heading || BLOCK.has(tag)
    if (block) flush(heading || tag === 'p' || tag === 'section' || tag === 'article' || tag === 'table')
    if (tag === 'li') line += '• '
    if (tag === 'td' || tag === 'th') line += ' '
    for (const child of el.childNodes) walk(child)
    if (tag === 'td' || tag === 'th') line += ' '
    if (block) flush(heading || tag === 'p' || tag === 'ul' || tag === 'ol' || tag === 'table')
  }
  walk(root)
  flush()
  return tidyText(out.join('\n'))
}

function stripTagsLoosely(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : all
      } catch {
        return all
      }
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

/* --------------------------------------------------------- MIME transfer encodings */

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=_-]/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(clean.replace(/=+$/, '').padEnd(Math.ceil(clean.replace(/=+$/, '').length / 4) * 4, '='))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function quotedPrintableToBytes(s: string): Uint8Array {
  const body = s.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(body.slice(i + 1, i + 3))) {
      out.push(parseInt(body.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const code = body.charCodeAt(i)
      if (code < 256) out.push(code)
      else out.push(...new TextEncoder().encode(c))
    }
  }
  return new Uint8Array(out)
}

/** "=?UTF-8?Q?Grandma=E2=80=99s_pie?=" style header words. */
export function decodeHeaderWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_all, charset: string, enc: string, data: string) => {
    try {
      const bytes = enc.toLowerCase() === 'b' ? base64ToBytes(data) : quotedPrintableToBytes(data.replace(/_/g, ' '))
      return decodeText(bytes, charset)
    } catch {
      return data
    }
  }).replace(/\?=\s+=\?/g, '')
}

/** A Uint8Array that owns exactly its bytes (for Blob / APIs that want an ArrayBuffer). */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
    ? bytes.buffer
    : (bytes.slice().buffer as ArrayBuffer)
}
