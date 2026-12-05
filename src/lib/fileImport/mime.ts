// MIME messages: emails (.eml) and saved web pages (.mht / .mhtml). Headers, multipart bodies, transfer encodings.
import { base64ToBytes, decodeHeaderWords, decodeText, quotedPrintableToBytes } from './decode'

export interface MimePart {
  headers: Record<string, string>
  /** content type without parameters, lowercased */
  type: string
  params: Record<string, string>
  /** the decoded body */
  bytes: Uint8Array
  /** a file name, for attachments */
  filename?: string
  children: MimePart[]
}

export function parseMime(raw: string): MimePart {
  const text = raw.replace(/\r\n/g, '\n')
  const split = text.indexOf('\n\n')
  const head = split === -1 ? text : text.slice(0, split)
  const body = split === -1 ? '' : text.slice(split + 2)
  const headers = parseHeaders(head)
  const [type, params] = contentType(headers['content-type'] ?? 'text/plain')
  const part: MimePart = { headers, type, params, bytes: new Uint8Array(0), children: [] }
  const disposition = headers['content-disposition'] ?? ''
  const fname = /filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i.exec(disposition)?.[1] ?? params.name
  if (fname) part.filename = decodeHeaderWords(safeDecodeURI(fname.trim()))
  if (headers.subject) headers.subject = decodeText(latin1ToBytes(headers.subject))

  if (type.startsWith('multipart/') && params.boundary) {
    const boundary = '--' + params.boundary
    const pieces = body.split(boundary)
    // pieces[0] is the preamble; the last starts with "--" (the closing boundary).
    for (let i = 1; i < pieces.length; i++) {
      let piece = pieces[i]
      if (piece.startsWith('--')) break
      piece = piece.replace(/^[ \t]*\n/, '')
      part.children.push(parseMime(piece.replace(/\n$/, '')))
    }
    return part
  }
  part.bytes = decodeBody(body, headers['content-transfer-encoding'])
  return part
}

function safeDecodeURI(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function parseHeaders(head: string): Record<string, string> {
  const out: Record<string, string> = {}
  const unfolded = head.replace(/\n[ \t]+/g, ' ')
  for (const line of unfolded.split('\n')) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].toLowerCase()
    if (!(key in out)) out[key] = m[2].trim()
  }
  return out
}

function contentType(value: string): [string, Record<string, string>] {
  const [type, ...rest] = value.split(';')
  const params: Record<string, string> = {}
  for (const p of rest) {
    const m = /^\s*([\w*-]+)\s*=\s*"?([^"]*)"?\s*$/.exec(p)
    if (m) params[m[1].toLowerCase()] = m[2]
  }
  return [type.trim().toLowerCase(), params]
}

function decodeBody(body: string, encoding = ''): Uint8Array {
  const enc = encoding.trim().toLowerCase()
  if (enc === 'base64') {
    try {
      return base64ToBytes(body)
    } catch {
      return new Uint8Array(0)
    }
  }
  if (enc === 'quoted-printable') return quotedPrintableToBytes(body)
  // 7bit / 8bit / binary: the message was read byte for byte (latin1), so each character is one byte.
  return latin1ToBytes(body)
}

/** One character per byte, so MIME parts can be decoded later with their own charset. */
export function bytesToLatin1(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return s
}

function latin1ToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}

export function partText(part: MimePart): string {
  return decodeText(part.bytes, part.params.charset)
}

/** Every leaf part, depth first. */
export function leaves(part: MimePart): MimePart[] {
  return part.children.length ? part.children.flatMap(leaves) : [part]
}

/* ------------------------------------------------------------------ emails */

export interface Email {
  subject?: string
  text: string
  html?: string
  attachments: { name: string; type: string; bytes: Uint8Array }[]
}

export function readEmail(bytes: Uint8Array): Email {
  const root = parseMime(bytesToLatin1(bytes))
  const subject = root.headers.subject ? decodeHeaderWords(root.headers.subject).replace(/^((re|fwd?|fw|aw|wg)\s*:\s*)+/i, '').trim() : undefined
  let text = ''
  let html: string | undefined
  const attachments: Email['attachments'] = []
  for (const leaf of leaves(root)) {
    const isAttachment = /attachment/i.test(leaf.headers['content-disposition'] ?? '') || (!!leaf.filename && !leaf.type.startsWith('text/'))
    if (!isAttachment && leaf.type === 'text/plain' && !text) text = partText(leaf)
    else if (!isAttachment && leaf.type === 'text/html' && !html) html = partText(leaf)
    else if (leaf.bytes.length && (isAttachment || !leaf.type.startsWith('text/') && !leaf.type.startsWith('multipart/'))) {
      attachments.push({ name: leaf.filename ?? 'attachment', type: leaf.type, bytes: leaf.bytes })
    }
  }
  return { subject: subject || undefined, text: cleanEmailText(text), html, attachments }
}

/**
 * The message itself, without what is quoted below it: "> " lines, "On Tue, Anna wrote:", forwarded-message headers,
 * signatures and "Sent from my phone".
 */
export function cleanEmailText(text: string): string {
  const out: string[] = []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    if (/^>/.test(t)) continue
    if (/^(on\s.{4,120}\swrote:|le\s.{4,120}\sa écrit\s?:|am\s.{4,120}\sschrieb:)$/i.test(t)) continue
    if (/^-{2,}\s*(forwarded message|original message)\s*-{2,}$/i.test(t) || /^begin forwarded message:?$/i.test(t)) {
      // skip the forwarded message's header block (From:, Date:, Subject:, To:)
      while (i + 1 < lines.length && /^\s*(from|date|sent|subject|to|cc):/i.test(lines[i + 1])) i++
      continue
    }
    if (t === '--' || t === '-- ') break // signature
    if (/^(sent from my|get outlook for|sent with)\b/i.test(t)) continue
    out.push(line)
  }
  return out.join('\n').trim()
}

/* ------------------------------------------------------------------ MHTML */

export interface SavedPage {
  html: string
  url?: string
}

export function readMhtml(bytes: Uint8Array): SavedPage | null {
  const root = parseMime(bytesToLatin1(bytes))
  const url = root.headers['snapshot-content-location'] || root.headers['content-location'] || undefined
  const page = leaves(root).find((p) => p.type === 'text/html')
  if (!page) return null
  return { html: partText(page), url: url || page.headers['content-location'] || undefined }
}
