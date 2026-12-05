// Reading Claude's answers for the Ask tab: the video it suggests ("[[watch: how to temper eggs]]") becomes a chip,
// and the light formatting it may use (paragraphs, "- " lists, "1." lists, **bold**) becomes blocks. Works on a
// half-written answer too, so it can render while it streams.

export interface AnswerParts {
  /** the text without the video markers */
  text: string
  /** YouTube searches it suggests */
  videos: string[]
}

const MARKER = /\[\[\s*watch\s*:\s*([^\]\n]{2,80}?)\s*\]\]/gi

/** Splits off the video suggestions. A marker still being written at the end is hidden until it is complete. */
export function answerParts(raw: string): AnswerParts {
  const videos: string[] = []
  let text = raw.replace(MARKER, (_, q: string) => {
    const s = q.trim()
    if (s && !videos.includes(s)) videos.push(s)
    return ''
  })
  text = text.replace(/\[\[?[^\]\n]*$/, '')
  return { text: text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), videos }
}

export type Inline = { text: string; bold?: boolean }
export type Block = { kind: 'p'; parts: Inline[] } | { kind: 'ul' | 'ol'; items: Inline[][] }

/** **bold** spans in a line. */
export function inline(s: string): Inline[] {
  const out: Inline[] = []
  let i = 0
  for (const m of s.matchAll(/\*\*([^*]+)\*\*/g)) {
    if (m.index! > i) out.push({ text: s.slice(i, m.index) })
    out.push({ text: m[1], bold: true })
    i = m.index! + m[0].length
  }
  if (i < s.length) out.push({ text: s.slice(i).replace(/\*\*/g, '') })
  return out
}

/** Paragraphs and lists. Headings become bold paragraphs. */
export function blocks(text: string): Block[] {
  const out: Block[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) {
      out.push({ kind: 'p', parts: [] })
      continue
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(t)
    const num = /^\d{1,2}[.)]\s+(.*)$/.exec(t)
    const kind = bullet ? 'ul' : num ? 'ol' : null
    if (kind) {
      const body = inline((bullet ?? num)![1])
      const last = out[out.length - 1]
      if (last && last.kind === kind) last.items.push(body)
      else out.push({ kind, items: [body] })
      continue
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(t)
    const parts = heading ? [{ text: heading[1].replace(/\*\*/g, ''), bold: true }] : inline(t)
    const last = out[out.length - 1]
    // consecutive lines are one paragraph
    if (last && last.kind === 'p' && last.parts.length) last.parts.push({ text: ' ' }, ...parts)
    else out.push({ kind: 'p', parts })
  }
  return out.filter((b) => b.kind !== 'p' || b.parts.length)
}
