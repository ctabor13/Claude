// Parse one ingredient line ("2 1/2 cups all-purpose flour, sifted") into parts.

import type { Ingredient } from '../../types'
import { parseQuantity, UNICODE_FRACTION_CLASS } from './quantity'
import { CONTAINER_UNITS, convertUnit, getUnit, matchUnit } from './units'
import { collapseSpaces, stripDecorations, stripLeadingDecoration } from './util'

export type ParsedIngredient = Omit<Ingredient, 'id'>

/** Words that describe a unit ("1 heaping tbsp", "1 large can") and move to the note. */
const UNIT_MODIFIERS = /(heaping|heaped|rounded|level|scant|generous|good|large|small|medium|big|full|packed|firmly packed|lightly packed|loosely packed|healthy|extra[- ]large|x-large|xl)\s+/iy

/** Units that can stand alone without a number: "Pinch of salt" means one pinch. */
const IMPLIED_ONE_UNITS = new Set(['pinch', 'dash', 'handful', 'splash', 'knob', 'sprig', 'bunch', 'dollop', 'drizzle'])

/** Trailing phrases that are notes even without a comma: "Salt and pepper to taste". */
const TRAILING_NOTE =
  /\s+((?:or\s+)?to taste|as (?:needed|required)|if (?:needed|desired|you like)|(?:plus|and) (?:more|extra)\b.*|(?:cut|sliced|chopped|diced|torn|broken) (?:into|in) .+|for (?:garnish(?:ing)?|serving|frying|greasing|dusting|drizzling|brushing|decoration|decorating|sprinkling|topping|the (?:pan|tin|tray|dish|top)|deep[- ]frying)\b.*|at room temperature|room temperature|optional)$/i

/** Prep words at the end of a name without a comma: "1 onion finely chopped". */
const TRAILING_PREP =
  /\s+((?:(?:very|finely|roughly|coarsely|thinly|thickly|freshly|lightly|well|fresh|cut|torn|cut into [\w\s-]+)\s+)*(?:chopped|diced|minced|sliced|grated|shredded|crushed|cubed|julienned|halved|quartered|peeled|deseeded|seeded|cored|trimmed|rinsed|drained|beaten|melted|softened|sifted|zested|juiced|torn|mashed|pitted|toasted|cooked|divided|separated|squeezed|crumbled|smashed|bruised|picked)(?:\s+(?:and|&)\s+[\w\s-]+)?)$/i

const FRACTION_START = new RegExp(`^[\\d${UNICODE_FRACTION_CLASS.slice(1, -1)}]`)

interface Core {
  quantity: number | null
  quantityMax: number | null
  unit: string | null
  name: string
  notes: string[]
  /** Alternative measure, e.g. "120 ml" from "½ cup (120 ml) milk". */
  alt: string | null
  optional: boolean
}

/** Does `text` (trimmed) read as a measure, e.g. "14 oz", "14-ounce", "about 1 lb"? */
function isMeasureText(text: string): boolean {
  const t = text.trim().replace(/^(?:about|approx\.?|approximately|around|roughly|~)\s*/i, '')
  const q = parseQuantity(t)
  if (!q) return false
  let pos = q.length
  if (t[pos] === '-') pos++
  const u = matchUnit(t, pos)
  if (!u) return false
  const rest = t.slice(u.end).trim()
  return !rest || /^(?:each|total|net|\/.*|or .*|=.*)$/i.test(rest) || /^(?:\/|or)\s/.test(rest)
}

/** Split at the first comma (or " - " / ";") that is not inside brackets. */
function splitTopLevel(s: string): [string, string | null] {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0) {
      if (c === ',' || c === ';') return [s.slice(0, i), s.slice(i + 1)]
      if ((c === '-' || c === '–' || c === '—') && s[i - 1] === ' ' && s[i + 1] === ' ') return [s.slice(0, i), s.slice(i + 1)]
    }
  }
  return [s, null]
}

function tidy(s: string): string {
  return collapseSpaces(s)
    .replace(/^[\s,;:.\-–—]+/, '')
    .replace(/[\s,;:\-–—]+$/, '')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
}

/** Read the name/note part after the amount and unit. */
function readNameAndNotes(text: string, core: Core): void {
  let rest = text.replace(/^\s*of\s+/i, '')

  // Parentheticals inside the name become notes (or the alternative measure).
  rest = rest.replace(/\s*[([]([^()[\]]*)[)\]]/g, (_, inner: string) => {
    const t = inner.trim()
    if (!t) return ' '
    if (/^(?:opt\.?|optional)$/i.test(t)) {
      core.optional = true
      return ' '
    }
    if (!core.alt && core.unit != null && !CONTAINER_UNITS.has(core.unit) && isMeasureText(t)) core.alt = t
    else core.notes.push(t)
    return ' '
  })

  let [name, note] = splitTopLevel(rest)
  name = collapseSpaces(name)
  let trailing: RegExpMatchArray | null
  while ((trailing = name.match(TRAILING_NOTE)) && trailing.index! > 0) {
    note = note ? `${trailing[1]}, ${note}` : trailing[1]
    name = name.slice(0, trailing.index)
  }
  const prep = name.match(TRAILING_PREP)
  if (prep && prep.index! > 0) {
    note = note ? `${prep[1]}, ${note}` : prep[1]
    name = name.slice(0, prep.index)
  }
  core.name = tidy(name)
  if (note) {
    const n = tidy(note)
    if (n) core.notes.push(n)
  }
}

/** Parse the measured part of a line (no bullets, no "optional:" prefix). */
function parseCore(input: string): Core {
  const core: Core = { quantity: null, quantityMax: null, unit: null, name: '', notes: [], alt: null, optional: false }
  const s = input
  let pos = 0

  const q = parseQuantity(s)
  // "00 flour" and "5-spice powder" are names, not amounts.
  const badStart = q && (q.value === 0 || (s[q.length] === '-' && /^-[a-z]/i.test(s.slice(q.length)) && !matchUnit(s, q.length + 1)))
  if (q && !badStart) {
    core.quantity = q.value
    core.quantityMax = q.max ?? null
    pos = q.length
  } else {
    // "Pinch of salt", "Handful of basil"
    const u = matchUnit(s, 0)
    if (u && IMPLIED_ONE_UNITS.has(u.unit) && /^\s*(?:of\s+)?\S/i.test(s.slice(u.end))) {
      core.quantity = 1
      core.unit = u.unit
      readNameAndNotes(s.slice(u.end), core)
      return core
    }
    return parseTrailingMeasure(s, core)
  }

  // "2 x 400g tins", "2x 400 g"
  const xMatch = /^\s*[x×]\s*(?=[\d½¼¾⅓⅔⅛⅜⅝⅞])/i.exec(s.slice(pos))
  if (xMatch) {
    const sizeStart = pos + xMatch[0].length
    const size = readSize(s, sizeStart)
    if (size) {
      core.notes.push(size.text)
      pos = size.end
    }
  }

  // "1-inch piece", "14-ounce can"
  if (s[pos] === '-' && matchUnit(s, pos + 1)) pos++

  // "1 (14 oz) can", "2 (6-ounce) salmon fillets"
  const paren = /^\s*\(([^()]*)\)/.exec(s.slice(pos))
  if (paren) {
    const inner = paren[1].trim()
    if (inner) core.notes.push(inner)
    pos += paren[0].length
  }

  // "1 14-oz can", "2 15.5 ounce cans": a size before a container unit.
  if (!paren && !xMatch) {
    const size = readSize(s, pos)
    if (size) {
      const after = matchUnitWithModifier(s, size.end)
      if (after && CONTAINER_UNITS.has(after.unit)) {
        core.notes.push(size.text)
        pos = size.end
      }
    }
  }

  // Unit, possibly preceded by a modifier ("1 heaping tbsp", "1 large can").
  const unit = matchUnitWithModifier(s, pos)
  if (unit) {
    const restAfter = s.slice(unit.end).replace(/^\s*(?:of\s+)?/i, '')
    const def = getUnit(unit.unit)
    // "4 ribs" or "6 cloves" alone: the unit word is really the name.
    if (!restAfter.trim() && def?.kind === 'count') {
      readNameAndNotes(s.slice(pos), core)
      return core
    }
    core.unit = unit.unit
    if (unit.modifier) core.notes.push(unit.modifier.toLowerCase())
    pos = unit.end

    // "1 cup + 2 tbsp", "1 cup plus 2 tablespoons"
    const plus = /^\s*(?:\+|plus|and)\s+/i.exec(s.slice(pos))
    if (plus) {
      const second = readSize(s, pos + plus[0].length)
      if (second && core.quantity != null) {
        const extra = convertUnit(second.quantity, second.unit, core.unit)
        if (extra != null) {
          core.quantity += extra
          if (core.quantityMax != null) core.quantityMax += extra
          pos = second.end
        }
      }
    }

    // "½ cup (120 ml) milk", "200g / 7oz butter"
    const alt = /^\s*\(([^()]*)\)/.exec(s.slice(pos))
    if (alt) {
      const inner = alt[1].trim()
      // After a container it is the size ("1 package (8 oz) cream cheese"), otherwise an alternative measure.
      if (isMeasureText(inner) && !CONTAINER_UNITS.has(core.unit)) core.alt = inner
      else if (/^(?:opt\.?|optional)$/i.test(inner)) core.optional = true
      else if (inner) core.notes.push(inner)
      pos += alt[0].length
    } else {
      const slash = /^\s*\/\s*/.exec(s.slice(pos))
      if (slash) {
        const size = readSize(s, pos + slash[0].length)
        if (size) {
          core.alt = size.text
          pos = size.end
        }
      }
    }

    // "1 inch piece of ginger" -> 1 inch ginger
    if (def?.kind === 'length') {
      const piece = /^\s*(?:piece|pieces|chunk|chunks|knob|knobs)\b(?:\s+of)?/i.exec(s.slice(pos))
      if (piece) pos += piece[0].length
    }
  }

  readNameAndNotes(s.slice(pos), core)
  return core
}

/** A quantity immediately followed by a unit: "400g", "14-oz", "15.5 ounce". */
function readSize(s: string, pos: number): { text: string; quantity: number; unit: string; end: number } | null {
  const rest = s.slice(pos)
  const q = parseQuantity(rest)
  if (!q) return null
  let p = q.length
  if (rest[p] === '-') p++
  const u = matchUnit(rest, p)
  if (!u) return null
  const def = getUnit(u.unit)
  if (!def || (def.kind !== 'mass' && def.kind !== 'volume')) return null
  return { text: collapseSpaces(rest.slice(0, u.end)), quantity: q.value, unit: u.unit, end: pos + u.end }
}

function matchUnitWithModifier(s: string, pos: number): { unit: string; end: number; modifier: string | null } | null {
  let p = pos
  while (p < s.length && /\s/.test(s[p])) p++
  UNIT_MODIFIERS.lastIndex = p
  const mod = UNIT_MODIFIERS.exec(s)
  if (mod) {
    const u = matchUnit(s, p + mod[0].length)
    if (u) return { ...u, modifier: mod[1] }
  }
  const u = matchUnit(s, p)
  return u ? { ...u, modifier: null } : null
}

/**
 * Lines with the amount at the end: "Flour: 2 cups", "Butter - 100g, softened",
 * "Sugar 100g", "Eggs x 3", "Chicken thighs (500g)".
 */
function parseTrailingMeasure(s: string, core: Core): Core {
  // "Name: 2 cups" / "Name - 100 g, softened"
  const sep = /^([^:]{1,60}?)\s*(?::|\s[-–—]\s)\s*(.+)$/.exec(s)
  if (sep && FRACTION_START.test(sep[2].trim())) {
    const inner = parseCore(sep[2].trim())
    if (inner.quantity != null) {
      return {
        ...inner,
        name: tidy(sep[1]),
        notes: [inner.name, ...inner.notes].filter(Boolean),
        optional: inner.optional,
      }
    }
  }
  // "Eggs x 3"
  const times = /^(.+?)\s+[x×]\s*(\d+)\s*$/i.exec(s)
  if (times) {
    core.quantity = parseInt(times[2], 10)
    readNameAndNotes(times[1], core)
    return core
  }
  // "Sugar 100g", "Milk 250 ml", "Chicken thighs (500g)"
  const tail = /^(.*?\S)\s*\(?\s*((?:\d|[½¼¾⅓⅔⅛])[^()]*?)\)?\s*$/.exec(s)
  if (tail && /\p{L}/u.test(tail[1])) {
    const q = parseQuantity(tail[2])
    if (q) {
      let p = q.length
      if (tail[2][p] === '-') p++
      const u = matchUnit(tail[2], p)
      if (u && !tail[2].slice(u.end).trim()) {
        core.quantity = q.value
        core.quantityMax = q.max ?? null
        core.unit = u.unit
        readNameAndNotes(tail[1], core)
        return core
      }
    }
  }
  readNameAndNotes(s, core)
  return core
}

const JUICE_ZEST = /^(?:the\s+)?((?:finely\s+)?(?:grated\s+)?(?:zest\s+(?:and|&)\s+juice|juice\s+(?:and|&)\s+zest|juice|zest|rind))\s+(?:of|from)\s+(.+)$/i

/**
 * Parse an ingredient line.
 *
 * Handles amounts in every common notation (see `parseQuantity`), units and
 * their abbreviations, sizes ("1 (14 oz) can" -> 1 can, note "14 oz"),
 * alternative measures ("½ cup (120 ml) milk" -> note "(120 ml)", which
 * `formatIngredient` uses for metric display), "Juice of 1 lemon"
 * (-> 1 lemon, note "juiced"), "Pinch of salt", amounts at the end
 * ("Flour: 2 cups"), notes after a comma or in brackets, trailing "to taste",
 * "optional" markers, and leading bullets, checkboxes and list numbers.
 */
export function parseIngredient(line: string, group: string | null = null): ParsedIngredient {
  const raw = line.trim()
  let s = collapseSpaces(raw.replace(/[​⁠﻿]/g, ''))
  s = stripLeadingDecoration(s)
  // List numbering "1. ", "2) " (but not "1.5 cups")
  s = s.replace(/^\d{1,2}[.)]\s+(?=\S)/, '')
  s = stripLeadingDecoration(s)

  let optional = false
  s = s.replace(/^[([]?\s*optional\b\s*[)\]]?\s*[:\-–—]?\s*/i, (m) => {
    if (!m.trim()) return m
    optional = true
    return ''
  })
  s = s.replace(/\s*[([]\s*(?:opt\.?|optional)\s*[)\]]\s*/gi, () => {
    optional = true
    return ' '
  })
  s = s.replace(/[\s,]*\boptional\s*$/i, () => {
    optional = true
    return ''
  })
  s = s.trim()

  let core: Core
  let extraNote: string | null = null
  const jz = JUICE_ZEST.exec(s)
  if (jz) {
    core = parseCore(jz[2])
    const what = jz[1].toLowerCase()
    extraNote = /zest|rind/.test(what) && /juice/.test(what) ? 'zested and juiced' : /juice/.test(what) ? 'juiced' : 'zested'
  } else {
    core = parseCore(s)
  }

  const notes = core.notes.filter((n) => {
    if (/^(?:opt\.?|optional)$/i.test(n)) {
      optional = true
      return false
    }
    return true
  })
  if (extraNote) notes.unshift(extraNote)
  let note = notes.join(', ')
  // "optional" inside the note: "for garnish, optional"
  note = note.replace(/(?:^|,\s*)\(?optional\)?(?=,|$)/gi, () => {
    optional = true
    return ''
  })
  note = tidy(note)
  if (core.alt) note = note ? `${note} (${core.alt})` : `(${core.alt})`

  return {
    raw,
    quantity: core.quantity,
    quantityMax: core.quantityMax,
    unit: core.unit,
    name: core.name,
    note: note || null,
    group: group ?? null,
    optional: optional || core.optional,
  }
}

// ---------------------------------------------------------------------------
// Section headers
// ---------------------------------------------------------------------------

/** Single words that are almost always a component heading when they stand alone. */
const SECTION_WORDS = new Set([
  'dough', 'sauce', 'filling', 'topping', 'toppings', 'frosting', 'icing', 'glaze', 'crust', 'marinade',
  'dressing', 'garnish', 'garnishes', 'batter', 'crumble', 'streusel', 'assembly', 'vinaigrette', 'ganache',
  'base', 'rub', 'meringue', 'custard', 'brine', 'decoration', 'decorations', 'drizzle', 'compote', 'coating',
  'breading',
])

function sentenceCase(s: string): string {
  const lower = s.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

export interface HeaderOptions {
  /** Treat short ALL CAPS lines as headers (default true). Turn off for text typed in caps. */
  allowAllCaps?: boolean
}

/**
 * Detect a section heading inside an ingredient or step list and return its
 * clean text, or null. Recognises:
 * - short lines ending with a colon ("For the sauce:", "Make the dough:")
 * - lines starting with "For the" ("For the topping")
 * - short ALL CAPS lines ("SAUCE" -> "Sauce")
 * - markdown-style headings ("## Dough", "**Dough**", "--- Dough ---", "[Dough]")
 * - a lone component word ("Dough", "Frosting", "To serve")
 */
export function isSectionHeader(line: string, opts: HeaderOptions = {}): string | null {
  const original = line.trim()
  if (!original) return null
  const markdown = /^(?:#{1,6}\s|\*\*.+\*\*$|__.+__$|\[.+\]$|[-=_*]{2,}\s*\S.*\S\s*[-=_*]{2,}$)/.test(original)
  let s = stripDecorations(original)
  s = s.replace(/^\[(.+)\]$/, '$1').replace(/^[-=_*\s]+|[-=_*\s]+$/g, '').trim()
  if (!s || s.length > 60) return null
  if (FRACTION_START.test(s)) return null

  const colon = /[:：]\s*$/.test(s)
  const core = s.replace(/\s*[:：]\s*$/, '').trim()
  if (!core || /[:：]/.test(core)) return null
  const words = core.split(/\s+/)
  if (words.length > 8) return null
  if (!/\p{L}/u.test(core)) return null
  if (/https?:|www\./i.test(core)) return null

  const forThe = /^for\s+(?:the\s+)?\S/i.test(core) && words.length <= 6
  const toServe = /^to\s+(?:serve|finish|garnish|assemble|decorate)\b/i.test(core) && words.length <= 4
  const sentenceLike = /[.!?]$/.test(core) || (/,/.test(core) && !forThe)
  const letters = core.replace(/[^\p{L}]/gu, '')
  const allCaps = letters.length >= 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()

  const clean = (t: string) => {
    const c = collapseSpaces(t)
    return allCaps ? sentenceCase(c) : c.charAt(0).toUpperCase() + c.slice(1)
  }

  if (colon) {
    if (sentenceLike || words.length > 7 || /\b(?:following|below)\b/i.test(core)) return null
    // "Salt:" alone could be an ingredient label, but in a list it is still a heading.
    return clean(core)
  }
  if (sentenceLike) return null
  if (forThe || toServe) return clean(core)
  if (markdown && words.length <= 6) return clean(core)
  if (allCaps && (opts.allowAllCaps ?? true) && words.length <= 5) return clean(core)
  if (words.length <= 2 && SECTION_WORDS.has(words[words.length - 1].toLowerCase()) && (words.length === 1 || /^(?:the|cake|pie|tart|cookie|pizza|main|optional)$/i.test(words[0]))) {
    return clean(core)
  }
  return null
}
