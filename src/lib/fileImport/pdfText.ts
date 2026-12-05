// Rebuilding readable lines from a PDF's text layer. pdf.js hands back positioned runs of text in drawing order;
// recipes need lines (one ingredient per line), paragraph breaks (one step per paragraph) and side-by-side columns
// read one after the other (ingredients on the left, method on the right). Pure functions, unit tested.

export interface PdfTextItem {
  str: string
  /** [a, b, c, d, e, f]: e, f are the baseline origin in PDF units (y grows upwards) */
  transform: number[]
  width: number
  height: number
  hasEOL?: boolean
}

interface Run {
  str: string
  x: number
  y: number
  w: number
  h: number
}

interface Line {
  runs: Run[]
  y: number
  h: number
  x0: number
  x1: number
}

/** The text of one page, with line and paragraph breaks rebuilt from positions and columns read in order. */
export function pageText(items: PdfTextItem[]): string {
  const runs = toRuns(items)
  if (!runs.length) return ''
  const boundary = columnBoundary(runs)
  if (boundary != null) {
    const left = runs.filter((r) => r.x < boundary)
    const right = runs.filter((r) => r.x >= boundary)
    return [linesToText(groupLines(left)), linesToText(groupLines(right))].filter(Boolean).join('\n\n')
  }
  return linesToText(groupLines(runs))
}

function toRuns(items: PdfTextItem[]): Run[] {
  const out: Run[] = []
  for (const it of items) {
    if (!it || typeof it.str !== 'string' || !it.str.trim()) continue
    const t = it.transform ?? [1, 0, 0, 1, 0, 0]
    const h = Math.abs(it.height) || Math.hypot(t[2] ?? 0, t[3] ?? 0) || Math.abs(t[3] ?? 0) || 10
    out.push({ str: it.str, x: t[4] ?? 0, y: t[5] ?? 0, w: Math.max(0, it.width || it.str.length * h * 0.5), h })
  }
  return out
}

/** Runs on the same baseline (within half a line) become one line, left to right. */
function groupLines(runs: Run[]): Line[] {
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Line[] = []
  for (const r of sorted) {
    const line = lines[lines.length - 1]
    if (line && Math.abs(line.y - r.y) <= Math.max(line.h, r.h) * 0.45) {
      line.runs.push(r)
      line.h = Math.max(line.h, r.h)
      line.x0 = Math.min(line.x0, r.x)
      line.x1 = Math.max(line.x1, r.x + r.w)
    } else {
      lines.push({ runs: [r], y: r.y, h: r.h, x0: r.x, x1: r.x + r.w })
    }
  }
  for (const l of lines) l.runs.sort((a, b) => a.x - b.x)
  return lines
}

function lineString(line: Line): string {
  let s = ''
  let end: number | null = null
  for (const r of line.runs) {
    if (end != null) {
      const gap = r.x - end
      const needsSpace = gap > r.h * 0.16 && !/\s$/.test(s) && !/^\s/.test(r.str)
      if (needsSpace) s += ' '
    }
    s += r.str
    end = Math.max(end ?? -Infinity, r.x + r.w)
  }
  return s.replace(/\s+/g, ' ').trim()
}

/** Lines joined with newlines; a bigger gap than usual (or a heading's larger type) leaves a blank line. */
function linesToText(lines: Line[]): string {
  if (!lines.length) return ''
  // The usual line-to-line distance, from gaps that look like plain line breaks (not paragraph or heading gaps).
  const gaps: number[] = []
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y
    const a = lines[i - 1].h
    const b = lines[i].h
    if (g > 0 && Math.abs(a - b) <= Math.max(a, b) * 0.2 && g <= Math.max(a, b) * 2.2) gaps.push(g)
  }
  const usual = median(gaps) || lines[0].h * 1.2
  const bodySize = median(lines.map((l) => l.h)) || 10
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const text = lineString(lines[i])
    if (!text) continue
    if (i > 0 && out.length) {
      const prev = lines[i - 1]
      const gap = prev.y - lines[i].y
      const heading = lines[i].h > bodySize * 1.25 || prev.h > bodySize * 1.25
      if (gap > usual * 1.45 || (heading && gap > usual * 0.9)) out.push('')
    }
    out.push(text)
  }
  return out.join('\n')
}

/**
 * Finds the x where a second column starts: many lines have text starting at the same x after a wide gap (or start
 * there on their own), and the right-hand text reads like prose rather than the names in an ingredient table.
 */
function columnBoundary(runs: Run[]): number | null {
  if (runs.length < 8) return null
  const lines = groupLines(runs)
  if (lines.length < 5) return null
  const xs = runs.map((r) => r.x).sort((a, b) => a - b)
  const left = xs[Math.floor(xs.length * 0.05)]
  const right = Math.max(...runs.map((r) => r.x + r.w))
  const width = right - left
  if (width <= 0) return null

  // Where each line's segments start (a segment starts after a gap wider than ~2.5 characters' height).
  const starts: { x: number; line: number; withLeft: boolean; text: string }[] = []
  lines.forEach((l, li) => {
    let end: number | null = null
    let segStart: Run | null = null
    let segText = ''
    const push = () => {
      if (segStart && segStart.x > left + width * 0.2) {
        starts.push({ x: segStart.x, line: li, withLeft: segStart !== l.runs[0], text: segText.trim() })
      }
    }
    for (const r of l.runs) {
      if (end == null || r.x - end > r.h * 2.5) {
        push()
        segStart = r
        segText = ''
      }
      segText += (segText ? ' ' : '') + r.str
      end = Math.max(end ?? -Infinity, r.x + r.w)
    }
    push()
  })
  if (starts.length < 3) return null

  // Cluster starts by x.
  const tol = Math.max(6, width * 0.025)
  let best: typeof starts = []
  for (const s of starts) {
    const group = starts.filter((o) => Math.abs(o.x - s.x) <= tol)
    if (group.length > best.length) best = group
  }
  if (best.length < 3) return null
  const linesIn = new Set(best.map((s) => s.line))
  if (linesIn.size < Math.max(3, lines.length * 0.25)) return null
  const withLeft = best.filter((s) => s.withLeft).length
  const rightOnly = best.length - withLeft
  if (withLeft < 2) return null
  const avgRight = best.reduce((n, s) => n + s.text.length, 0) / best.length
  if (rightOnly < 2 && avgRight < 32) return null
  return Math.min(...best.map((s) => s.x)) - 1
}

function median(ns: number[]): number {
  if (!ns.length) return 0
  const s = [...ns].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) / 2)]
}

/* -------------------------------------------------------------- whole documents */

const PAGE_NUMBER = /^(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i

/**
 * Drops running headers and footers (the same first or last line on several pages, page numbers) and joins pages
 * with blank lines.
 */
export function joinPages(pages: string[]): string {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\d+/g, '#')
  const edgeCount = new Map<string, number>()
  const split = pages.map((p) => p.split('\n'))
  for (const lines of split) {
    const edges = new Set([...lines.slice(0, 2), ...lines.slice(-2)].map(norm).filter(Boolean))
    for (const e of edges) edgeCount.set(e, (edgeCount.get(e) ?? 0) + 1)
  }
  const repeated = (s: string) => pages.length >= 3 && (edgeCount.get(norm(s)) ?? 0) >= Math.max(3, Math.ceil(pages.length * 0.4))
  const cleaned = split.map((lines) => {
    const out = [...lines]
    const isEdgeJunk = (s: string) => !!s.trim() && (PAGE_NUMBER.test(s.trim()) || repeated(s))
    for (let k = 0; k < 2 && out.length && (isEdgeJunk(out[0]) || !out[0].trim()); k++) out.shift()
    for (let k = 0; k < 2 && out.length && (isEdgeJunk(out[out.length - 1]) || !out[out.length - 1].trim()); k++) out.pop()
    return out.join('\n').trim()
  })
  return cleaned.filter(Boolean).join('\n\n')
}
