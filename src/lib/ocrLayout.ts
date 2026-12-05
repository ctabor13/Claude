// Reading order for on-device text recognition (ML Kit). The recognizer returns blocks and lines with bounding boxes,
// but its own order often jumps between columns. Cookbook pages put the ingredients in one column and the method in
// another, or add a sidebar of tips, so this rebuilds the order from geometry:
//
//   1. lines are straightened (a photo taken at a slight angle) and measured;
//   2. columns are found from the x-extents of the lines: a gutter is an x-range inside the text that (almost) no line
//      covers, with at least a few lines on each side, side by side rather than one above the other;
//   3. lines that cross a gutter (a title, an intro paragraph) are full-width rows: they cut the page into bands, and in
//      each band every column is read top to bottom, left to right;
//   4. inside a column, lines on the same row are joined ("200 g" + "plain flour"), a bigger gap starts a new paragraph,
//      and a word split with a hyphen at the end of a line is joined again.
//
// An ingredient table (a narrow column of amounts next to the names) also leaves a gutter; it is recognised by rows
// that pair up across it, and read row by row instead.
//
// Pure functions, no plugin code: shared by the reader (ocr.ts) and the tests.
import { matchUnit, parseQuantity } from './parse'

export interface OcrRect {
  left: number
  top: number
  right: number
  bottom: number
}
export interface OcrPoint {
  x: number
  y: number
}
export interface OcrLine {
  text: string
  boundingBox?: OcrRect | null
  cornerPoints?: OcrPoint[] | null
}
export interface OcrBlock {
  text?: string
  boundingBox?: OcrRect | null
  cornerPoints?: OcrPoint[] | null
  lines?: OcrLine[] | null
}
/** What ML Kit's text recognition returns for one image (the plugin's ProcessImageResult has this shape). */
export interface OcrResult {
  text?: string
  blocks?: OcrBlock[] | null
}

interface Line {
  text: string
  l: number
  t: number
  r: number
  b: number
  /** order the recognizer gave, for stable ties */
  n: number
}

const cx = (a: Line) => (a.l + a.r) / 2
const cy = (a: Line) => (a.t + a.b) / 2
const height = (a: Line) => a.b - a.t
const width = (a: Line) => a.r - a.l

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/* ------------------------------------------------------------------------------------------- lines */

function rectOf(box?: OcrRect | null, pts?: OcrPoint[] | null): OcrRect | null {
  if (pts && pts.length >= 3 && pts.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) {
    const xs = pts.map((p) => p.x)
    const ys = pts.map((p) => p.y)
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
  }
  if (box && [box.left, box.top, box.right, box.bottom].every(Number.isFinite) && box.right > box.left && box.bottom > box.top) return box
  return null
}

/** The page's tilt in radians, from the top edges of the lines (ML Kit gives four corner points per line). */
function skewOf(blocks: OcrBlock[]): number {
  const angles: number[] = []
  for (const block of blocks) {
    for (const line of block.lines ?? []) {
      const p = line.cornerPoints
      if (!p || p.length < 4) continue
      const dx = p[1].x - p[0].x
      const dy = p[1].y - p[0].y
      const h = Math.hypot(p[3].x - p[0].x, p[3].y - p[0].y)
      // Only lines long enough to show a direction.
      if (dx > 0 && Math.hypot(dx, dy) > 3 * h) angles.push(Math.atan2(dy, dx))
    }
  }
  if (angles.length < 3) return 0
  const a = median(angles)
  const deg = Math.abs((a * 180) / Math.PI)
  return deg >= 0.4 && deg <= 25 ? a : 0
}

/** Lines with boxes in an upright frame. Null when the result has no geometry (the caller uses its plain text). */
export function linesOf(result: OcrResult): Line[] | null {
  const blocks = result.blocks ?? []
  const angle = skewOf(blocks)
  const cos = Math.cos(-angle)
  const sin = Math.sin(-angle)
  const turn = (p: OcrPoint): OcrPoint => (angle ? { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos } : p)

  const out: Line[] = []
  let missing = 0
  for (const block of blocks) {
    const lines = block.lines?.length ? block.lines : block.text ? [{ text: block.text, boundingBox: block.boundingBox, cornerPoints: block.cornerPoints }] : []
    for (const line of lines) {
      const text = (line.text ?? '').replace(/\s+/g, ' ').trim()
      if (!text) continue
      const own = rectOf(line.boundingBox, line.cornerPoints)
      // A one-line block can borrow the block's box.
      const rect = own ?? (lines.length === 1 ? rectOf(block.boundingBox, block.cornerPoints) : null)
      if (!rect) {
        missing++
        continue
      }
      const corners = line.cornerPoints && own && line.cornerPoints.length >= 3
        ? line.cornerPoints
        : [{ x: rect.left, y: rect.top }, { x: rect.right, y: rect.top }, { x: rect.right, y: rect.bottom }, { x: rect.left, y: rect.bottom }]
      const r = rectOf(null, corners.map(turn))!
      out.push({ text, l: r.left, t: r.top, r: r.right, b: r.bottom, n: out.length })
    }
  }
  if (!out.length || missing > out.length) return null
  return out
}

/* ---------------------------------------------------------------------------------------- columns */

interface Gutter {
  start: number
  end: number
}

const QUANTITY_ONLY = (s: string): boolean => {
  const text = s.replace(/^(?:about|approx\.?|scant|heaped)\s+/i, '').trim()
  if (!/^[\d½⅓⅔¼¾⅛⅜⅝⅞]/.test(text) || text.length > 16) return false
  const q = parseQuantity(text)
  if (!q) return false
  const rest = text.slice(q.length).trim()
  if (!rest) return true
  const unit = matchUnit(rest)
  return !!unit && /^[\s.)]*$/.test(rest.slice(unit.end))
}

/** A step number on its own: "1", "2.", "3)", "Step 4". */
const MARKER = /^(?:step\s*)?(\d{1,2})([.):])?$/i

/** Lines on the same row as `a` (vertical centres close, no horizontal overlap). */
function sameRow(a: Line, b: Line): boolean {
  const h = Math.min(height(a), height(b))
  if (Math.abs(cy(a) - cy(b)) > h * 0.55) return false
  const overlap = Math.min(a.r, b.r) - Math.max(a.l, b.l)
  return overlap < Math.min(width(a), width(b)) * 0.3
}

/** How much two lines overlap vertically, as a share of the shorter one. */
function vOverlap(a: Line, b: Line): number {
  return (Math.min(a.b, b.b) - Math.max(a.t, b.t)) / Math.min(height(a), height(b))
}

/**
 * Labels next to what they label: an amounts column beside the names ("200 g" | "plain flour"), or step numbers set
 * apart in the margin. Most lines on the left are only an amount or a number, and each sits beside a line on the right.
 */
function isLabelColumn(left: Line[], right: Line[]): boolean {
  if (left.length < 2) return false
  const labels = left.filter((l) => QUANTITY_ONLY(l.text) || MARKER.test(l.text))
  if (labels.length < Math.max(2, left.length * 0.7)) return false
  const paired = labels.filter((a) => right.some((b) => vOverlap(a, b) > 0.3))
  return paired.length >= labels.length * 0.6
}

/**
 * Puts a step number set apart from its text (often taller, a drop numeral) in front of the first line beside it, so
 * "1" + "Soften the onion..." reads "1. Soften the onion...". A bare number before a short lower-case line is an amount
 * ("3" + "large eggs") and keeps no dot.
 */
function attachMarkers(lines: Line[], lineH: number): Line[] {
  const out = [...lines]
  for (const m of lines) {
    const match = MARKER.exec(m.text)
    if (!match || !out.includes(m)) continue
    const beside = out
      .filter((r) => r !== m && !MARKER.test(r.text) && r.l >= m.r - lineH * 0.25 && r.l - m.r < lineH * 4 && vOverlap(m, r) > 0.3)
      .sort((a, b) => a.t - b.t || a.l - b.l)[0]
    if (!beside) continue
    const isStep = !!match[2] || /^step/i.test(m.text) || (/^[A-Z]/.test(beside.text) && beside.text.split(/\s+/).length >= 4)
    const label = isStep && !match[2] && !/^step/i.test(m.text) ? `${match[1]}.` : m.text
    out.splice(out.indexOf(beside), 1, { ...beside, text: `${label} ${beside.text}`, l: Math.min(beside.l, m.l) })
    out.splice(out.indexOf(m), 1)
  }
  return out
}

/** Gutters between columns, left to right. */
function findGutters(lines: Line[], lineH: number): Gutter[] {
  if (lines.length < 6) return []
  const minL = Math.min(...lines.map((l) => l.l))
  const maxR = Math.max(...lines.map((l) => l.r))
  const W = maxR - minL
  if (W <= 0) return []
  // Full-width lines (intro paragraphs) are left out of the coverage: they cross every gutter anyway.
  const narrow = lines.filter((l) => width(l) < W * 0.62)
  if (narrow.length < 6) return []

  const BINS = 240
  const step = W / BINS
  const cover = new Array<number>(BINS).fill(0)
  for (const l of narrow) {
    const a = Math.max(0, Math.floor((l.l - minL) / step))
    const b = Math.min(BINS - 1, Math.ceil((l.r - minL) / step) - 1)
    for (let i = a; i <= b; i++) cover[i]++
  }

  const valid = (g: Gutter): boolean => {
    if (g.end - g.start < Math.max(lineH * 0.6, W * 0.012)) return false
    const left = lines.filter((l) => l.r <= g.start + step)
    const right = lines.filter((l) => l.l >= g.end - step)
    // A real column has a few lines on each side...
    if (left.length < 3 || right.length < 3) return false
    // ...side by side, not one above the other...
    const top = Math.max(Math.min(...left.map((l) => l.t)), Math.min(...right.map((l) => l.t)))
    const bottom = Math.min(Math.max(...left.map((l) => l.b)), Math.max(...right.map((l) => l.b)))
    if (bottom - top < lineH * 1.5) return false
    // ...and the column on the right starts at a common left edge (centred headings and right-aligned bits don't).
    const edge = Math.min(...right.map((l) => l.l))
    if (right.filter((l) => l.l - edge <= lineH * 2).length < Math.max(3, right.length * 0.4)) return false
    // Amounts next to names, or step numbers in the margin: labels, read with the line they label.
    return !isLabelColumn(left, right)
  }

  /** The valley was found without the long lines: a main column's long lines next to a sidebar end inside it. */
  const refine = (s: number, e: number): Gutter => {
    let start = s
    for (const l of lines) if (l.l < s && l.r < e && l.r > start) start = l.r
    return { start, end: e }
  }

  // A title or a heading may cross the gutter: allow up to a few lines over it, fewest first.
  const most = Math.min(3, Math.floor(narrow.length * 0.15))
  for (let k = 0; k <= most; k++) {
    const found: Gutter[] = []
    let i = 0
    while (i < BINS) {
      if (cover[i] > k) {
        i++
        continue
      }
      let j = i
      while (j + 1 < BINS && cover[j + 1] <= k) j++
      // Only gaps inside the text, wide enough to be a gutter rather than a word space.
      if (i > 0 && j < BINS - 1) {
        const g = refine(minL + i * step, minL + (j + 1) * step)
        if (valid(g)) found.push(g)
      }
      i = j + 1
    }
    if (found.length) return found
  }
  return []
}

/* ---------------------------------------------------------------------------------------- reading */

interface Row {
  text: string
  t: number
  b: number
}

/** Lines of one column, grouped into rows, top to bottom. */
function rowsOf(lines: Line[]): Row[] {
  const sorted = [...lines].sort((a, b) => cy(a) - cy(b) || a.l - b.l || a.n - b.n)
  const groups: Line[][] = []
  for (const line of sorted) {
    const g = groups[groups.length - 1]
    if (g && g.every((x) => sameRow(x, line))) g.push(line)
    else groups.push([line])
  }
  return groups.map((g) => {
    g.sort((a, b) => a.l - b.l)
    const text = g.map((x) => x.text).join(' ')
    return { text, t: Math.min(...g.map((x) => x.t)), b: Math.max(...g.map((x) => x.b)) }
  })
}

/** Rows into text: paragraphs separated by a blank line, hyphenated words joined. */
function rowsToText(rows: Row[], lineH: number): string {
  if (!rows.length) return ''
  const gaps: number[] = []
  for (let i = 1; i < rows.length; i++) gaps.push(rows[i].t - rows[i - 1].b)
  const usual = median(gaps.filter((g) => g > -lineH))
  const breakAt = Math.max(lineH * 0.75, usual * 1.8 + lineH * 0.15)

  const out: string[] = []
  let current = ''
  for (let i = 0; i < rows.length; i++) {
    const text = rows[i].text
    if (i === 0) {
      current = text
      continue
    }
    const gap = rows[i].t - rows[i - 1].b
    if (gap > breakAt) {
      out.push(current, '')
      current = text
    } else if (/[A-Za-zÀ-ɏ]-$/.test(current) && /^[a-zß-ÿ]/.test(text)) {
      current = current.slice(0, -1) + text
    } else {
      out.push(current)
      current = text
    }
  }
  out.push(current)
  return out.join('\n')
}

/** Reads one region (the page, or one column of a band) in order. */
function readRegion(all: Line[], lineH: number, depth: number): string[] {
  const lines = dropPageNumbers(all, lineH)
  if (!lines.length) return []
  const gutters = depth < 2 ? findGutters(lines, lineH) : []
  if (!gutters.length) return [rowsToText(rowsOf(attachMarkers(lines, lineH)), lineH)]

  // Anything reaching into a gutter (a title, an intro paragraph) belongs to no column: it is a full-width row.
  const tol = lineH * 0.25
  const crosses = (l: Line) => gutters.some((g) => Math.min(l.r, g.end) - Math.max(l.l, g.start) > tol)
  const spanning = lines.filter(crosses).sort((a, b) => cy(a) - cy(b))
  const inColumns = lines.filter((l) => !crosses(l))
  const columnOf = (l: Line) => gutters.filter((g) => (g.start + g.end) / 2 < cx(l)).length

  // Full-width rows cut the page into bands; each band is read column by column.
  const parts: string[] = []
  let from = -Infinity
  let run: Line[] = []
  const flushRun = () => {
    if (run.length) parts.push(rowsToText(rowsOf(attachMarkers(run, lineH)), lineH))
    run = []
  }
  const readBand = (to: number) => {
    const band = inColumns.filter((l) => cy(l) > from && cy(l) <= to)
    if (!band.length) return
    flushRun()
    for (let c = 0; c <= gutters.length; c++) {
      parts.push(...readRegion(band.filter((l) => columnOf(l) === c), lineH, depth + 1))
    }
  }
  for (const s of spanning) {
    readBand(cy(s))
    run.push(s)
    from = cy(s)
  }
  readBand(Infinity)
  flushRun()
  return parts.filter((p) => p.trim())
}

/** Drops a page number: a digits-only first or last row of a page (or of one page of a spread), set well apart. */
function dropPageNumbers(lines: Line[], lineH: number): Line[] {
  if (lines.length < 4) return lines
  const byY = [...lines].sort((a, b) => cy(a) - cy(b))
  const drop = new Set<Line>()
  for (const edge of [byY[0], byY[byY.length - 1]]) {
    if (!/^\d{1,4}$/.test(edge.text)) continue
    const others = lines.filter((l) => l !== edge)
    if (others.some((l) => sameRow(l, edge))) continue
    const nearest = Math.min(...others.map((l) => Math.max(l.t - edge.b, edge.t - l.b)))
    if (nearest > lineH * 1.5) drop.add(edge)
  }
  return drop.size ? lines.filter((l) => !drop.has(l)) : lines
}

/** The text of one recognised page, in reading order. */
export function pageText(result: OcrResult): string {
  const lines = linesOf(result)
  if (!lines) return (result.text ?? (result.blocks ?? []).map((b) => b.text ?? '').join('\n\n')).trim()
  const lineH = median(lines.map(height)) || 12
  return readRegion(lines, lineH, 0).join('\n\n').trim()
}

/**
 * Joins the pages of one recipe. A sentence or list that runs over the page break is kept together: when a page
 * ends mid-sentence and the next starts in lower case, the two are joined without a paragraph break.
 */
export function joinPages(pages: string[]): string {
  let out = ''
  for (const raw of pages) {
    const page = raw.trim()
    if (!page) continue
    if (!out) {
      out = page
      continue
    }
    const continues = /^[a-zß-ÿ(]/.test(page)
    if (continues && /[A-Za-z]-$/.test(out)) out = out.slice(0, -1) + page
    else if (continues && !/[.!?:)]["”’]?$/.test(out)) out += '\n' + page
    else out += '\n\n' + page
  }
  return out
}

/** How much readable text there is: letters, and words of two or more letters. */
export function textAmount(text: string): { letters: number; words: number } {
  const letters = (text.match(/\p{L}/gu) ?? []).length
  const words = (text.match(/\p{L}{2,}/gu) ?? []).length
  return { letters, words }
}
