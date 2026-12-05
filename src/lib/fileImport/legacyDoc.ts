// Word 97-2003 (.doc), best effort. The file is an OLE compound file; its "WordDocument" stream holds the text,
// laid out by a piece table in the "0Table"/"1Table" stream. When that can't be followed (very old or odd files),
// readable runs of text are pulled from the bytes instead.
import { CP1252, tidyText } from './decode'

/** The document's text, or '' when nothing readable was found. */
export function docText(bytes: Uint8Array): string {
  try {
    const cfb = readCfb(bytes)
    const word = cfb.get('WordDocument')
    if (word) {
      const flags = u16(word, 0x0a)
      if (flags & 0x0100) throw new Error('encrypted')
      const table = cfb.get(flags & 0x0200 ? '1Table' : '0Table')
      if (table) {
        const text = wordText(word, table)
        if (text.replace(/\s/g, '').length > 20) return text
      }
    }
  } catch (e) {
    if (e instanceof Error && e.message === 'encrypted') return ''
  }
  return scanText(bytes)
}

export function isEncryptedDoc(bytes: Uint8Array): boolean {
  try {
    const word = readCfb(bytes).get('WordDocument')
    return !!word && (u16(word, 0x0a) & 0x0100) !== 0
  } catch {
    return false
  }
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8)
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0

/**
 * The main text of a Word 97+ document from its WordDocument and table streams: the FIB points at the CLX, whose
 * piece table maps character positions to file offsets (8-bit Windows-1252 or UTF-16 pieces).
 */
export function wordText(word: Uint8Array, table: Uint8Array): string {
  if (u16(word, 0) !== 0xa5ec) throw new Error('not a Word 97+ document')
  const ccpText = u32(word, 0x4c)
  const fcClx = u32(word, 0x1a2)
  const lcbClx = u32(word, 0x1a6)
  if (!lcbClx || fcClx + lcbClx > table.length) throw new Error('no piece table')
  let p = fcClx
  const end = fcClx + lcbClx
  // Skip Prc entries (formatting), then the Pcdt.
  while (p < end && table[p] === 0x01) p += 3 + u16(table, p + 1)
  if (table[p] !== 0x02) throw new Error('bad piece table')
  const lcb = u32(table, p + 1)
  p += 5
  const n = Math.floor((lcb - 4) / 12)
  const cps: number[] = []
  for (let k = 0; k <= n; k++) cps.push(u32(table, p + k * 4))
  const pcds = p + (n + 1) * 4
  const cp1252 = new TextDecoder('windows-1252')
  const utf16 = new TextDecoder('utf-16le')
  let text = ''
  for (let k = 0; k < n && text.length < ccpText; k++) {
    const count = cps[k + 1] - cps[k]
    if (count <= 0) continue
    const fcRaw = u32(table, pcds + k * 8 + 2)
    const compressed = (fcRaw & 0x40000000) !== 0
    const fc = fcRaw & 0x3fffffff
    text += compressed
      ? cp1252.decode(word.subarray(fc / 2, fc / 2 + count))
      : utf16.decode(word.subarray(fc, fc + count * 2))
  }
  return cleanWordText(ccpText > 0 ? text.slice(0, ccpText) : text)
}

/** Word's special characters: paragraph marks, cell marks, fields (keep the result, drop the code). */
function cleanWordText(s: string): string {
  let out = ''
  let depth = 0
  const inCode: boolean[] = []
  for (const ch of s) {
    const c = ch.charCodeAt(0)
    if (c === 0x13) {
      depth++
      inCode[depth] = true
      continue
    }
    if (c === 0x14) {
      if (depth) inCode[depth] = false
      continue
    }
    if (c === 0x15) {
      if (depth) depth--
      continue
    }
    if (depth && inCode[depth]) continue
    if (c === 0x0d || c === 0x0b || c === 0x0c) out += '\n'
    else if (c === 0x07) out += '\t'
    else if (c === 0x1e) out += '-'
    else if (c === 0x1f || c < 0x09 || (c > 0x0d && c < 0x20)) continue
    else out += ch
  }
  return tidyText(out.replace(/\t\n/g, '\n'))
}

/* ------------------------------------------------------------- compound files */

/** Streams of an OLE compound file (CFB) by name. */
export function readCfb(b: Uint8Array): Map<string, Uint8Array> {
  if (u32(b, 0) !== 0xe011cfd0 || u32(b, 4) !== 0xe11ab1a1) throw new Error('not a compound file')
  const sectorSize = 1 << u16(b, 30)
  const miniSize = 1 << u16(b, 32)
  const firstDir = u32(b, 48)
  const cutoff = u32(b, 56)
  const firstMiniFat = u32(b, 60)
  const firstDifat = u32(b, 68)
  const numDifat = u32(b, 72)
  const sector = (s: number) => b.subarray(sectorSize * (s + 1), sectorSize * (s + 2))
  const END = 0xfffffffe

  // DIFAT -> FAT sectors -> FAT
  const fatSectors: number[] = []
  for (let k = 0; k < 109; k++) {
    const s = u32(b, 76 + k * 4)
    if (s < 0xfffffffa) fatSectors.push(s)
  }
  let d = firstDifat
  for (let k = 0; k < numDifat && d < 0xfffffffa; k++) {
    const sec = sector(d)
    for (let j = 0; j < sectorSize / 4 - 1; j++) {
      const s = u32(sec, j * 4)
      if (s < 0xfffffffa) fatSectors.push(s)
    }
    d = u32(sec, sectorSize - 4)
  }
  const fat: number[] = []
  for (const s of fatSectors) {
    const sec = sector(s)
    for (let j = 0; j < sectorSize / 4; j++) fat.push(u32(sec, j * 4))
  }
  const maxSectors = Math.ceil(b.length / Math.min(sectorSize, miniSize)) + 2
  const chain = (start: number, table: number[], limit = maxSectors) => {
    const out: number[] = []
    for (let s = start; s < END && s < table.length && out.length < limit; s = table[s]) out.push(s)
    return out
  }
  const readChain = (start: number, size?: number) => {
    const sectors = chain(start, fat)
    const out = new Uint8Array(sectors.length * sectorSize)
    sectors.forEach((s, k) => out.set(sector(s), k * sectorSize))
    return size != null ? out.subarray(0, size) : out
  }

  // Directory
  const dir = readChain(firstDir)
  const entries: { name: string; type: number; start: number; size: number }[] = []
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = u16(dir, o + 64)
    if (!len) continue
    const name = new TextDecoder('utf-16le').decode(dir.subarray(o, o + Math.max(0, len - 2)))
    entries.push({ name, type: dir[o + 66], start: u32(dir, o + 116), size: u32(dir, o + 120) })
  }
  const root = entries.find((e) => e.type === 5)
  const miniStream = root ? readChain(root.start, root.size) : new Uint8Array(0)
  const miniFatBytes = firstMiniFat < END ? readChain(firstMiniFat) : new Uint8Array(0)
  const miniFat: number[] = []
  for (let j = 0; j + 4 <= miniFatBytes.length; j += 4) miniFat.push(u32(miniFatBytes, j))

  const streams = new Map<string, Uint8Array>()
  for (const e of entries) {
    if (e.type !== 2) continue
    if (e.size < cutoff) {
      const sectors = chain(e.start, miniFat)
      const out = new Uint8Array(sectors.length * miniSize)
      sectors.forEach((s, k) => out.set(miniStream.subarray(s * miniSize, (s + 1) * miniSize), k * miniSize))
      streams.set(e.name, out.subarray(0, e.size))
    } else {
      streams.set(e.name, readChain(e.start, e.size))
    }
  }
  return streams
}

/* ------------------------------------------------------------------- fallback */

/** Long runs of readable text (UTF-16 or 8-bit) anywhere in the file, minus the names Word stores for its styles. */
export function scanText(b: Uint8Array): string {
  const runs: string[] = []
  // UTF-16LE runs
  let cur = ''
  for (let i = 0; i + 1 < b.length; i += 2) {
    const c = b[i] | (b[i + 1] << 8)
    if ((c >= 0x20 && c < 0x7f) || (c >= 0xa0 && c <= 0x24f) || (c >= 0x370 && c <= 0x52f) || (c >= 0x2010 && c <= 0x2044) || c === 0x20ac || c === 0x0d || c === 0x09) cur += String.fromCharCode(c)
    else {
      if (cur.length >= 24) runs.push(cur)
      cur = ''
    }
  }
  if (cur.length >= 24) runs.push(cur)
  // 8-bit runs, when there was little UTF-16 text
  if (runs.join('').length < 200) {
    cur = ''
    for (let i = 0; i < b.length; i++) {
      const c = b[i]
      if ((c >= 0x20 && c < 0x7f) || c >= 0xa0 || c === 0x0d || c === 0x09) cur += CP1252[c]
      else {
        if (cur.length >= 24) runs.push(cur)
        cur = ''
      }
    }
    if (cur.length >= 24) runs.push(cur)
  }
  // A run's edges often catch a stray byte pair from the binary around it.
  const trimmed = runs.map((r) => r.replace(/^[^A-Za-z0-9"'(“‘]+/, '').replace(/[^A-Za-z0-9.!?:)"'”’\r]+$/, ''))
  const useful = trimmed.filter((r) => /[a-z]{3}/i.test(r) && r.split(/\s+/).length >= 3 && !/(Times New Roman|Default Paragraph Font|Normal\.dot|Microsoft Office Word|WordDocument|SummaryInformation|Calibri|Cambria|Arial)/.test(r))
  return tidyText(useful.join('\n').replace(/\r/g, '\n'))
}
