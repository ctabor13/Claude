// Classic recipe-program text formats, each holding any number of recipes:
//  - Meal-Master (.mmf, .mm): "MMMMM----- Recipe via Meal-Master" ... "MMMMM", fixed ingredient columns
//    (amount 7, unit 2, text), one or two ingredient columns, "-continued" lines, "---FILLING---" section lines.
//  - MasterCook (.mxp): "* Exported from MasterCook *" blocks with an Amount / Measure / Ingredient table.
import { parseIngredient, parseServings, type ParsedRecipe } from '../parse'
import { toTags } from '../parse/meta'
import { textToSteps } from '../importRecipe'

/* ---------------------------------------------------------------- Meal-Master */

const MM_UNITS: Record<string, string> = {
  x: '', sm: 'small', md: 'medium', lg: 'large', cn: 'can', pk: 'package', pn: 'pinch', dr: 'drop', ds: 'dash',
  ct: 'carton', bn: 'bunch', sl: 'slice', ea: '', t: 'tsp', ts: 'tsp', T: 'tbsp', tb: 'tbsp', Tb: 'tbsp', TB: 'tbsp',
  fl: 'fl oz', c: 'cup', pt: 'pint', qt: 'quart', ga: 'gallon', oz: 'oz', lb: 'lb', ml: 'ml', cb: 'cubic cm',
  cl: 'cl', dl: 'dl', l: 'liter', mg: 'mg', cg: 'cg', dg: 'dg', g: 'g', kg: 'kg',
}

const MM_HEADER = /^(?:MMMMM|-----)-*\s*Recipe via Meal-Master/i
const MM_END = /^(?:MMMMM|-----)\s*$/
const MM_SECTION = /^(?:MMMMM|-----)-*-+\s*([^-].*?)\s*-+\s*$/

export const isMealMaster = (text: string) => /^(?:MMMMM|-----)-*\s*Recipe via Meal-Master/im.test(text)

/** Every recipe in a Meal-Master file. */
export function parseMealMaster(text: string): ParsedRecipe[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ParsedRecipe[] = []
  let i = 0
  while (i < lines.length) {
    if (!MM_HEADER.test(lines[i].trim())) {
      i++
      continue
    }
    const body: string[] = []
    i++
    while (i < lines.length && !MM_END.test(lines[i].trim()) && !MM_HEADER.test(lines[i].trim())) body.push(lines[i++])
    if (i < lines.length && MM_END.test(lines[i].trim())) i++
    const r = mealMasterRecipe(body)
    if (r) out.push(r)
  }
  return out
}

/** One ingredient from the fixed columns: amount (0-6), unit (8-9), text (11+). */
function mmIngredient(col: string): { amount: string; unit: string; text: string } | null {
  if (!col.trim()) return null
  const padded = col.padEnd(11)
  const amount = padded.slice(0, 7).trim()
  const unit = padded.slice(8, 10).trim()
  const text = padded.slice(11).trim()
  if (padded[7] !== ' ' || padded[10] !== ' ') return null
  if (amount && !/^[\d\s/.-]+$/.test(amount)) return null
  if (unit && !(unit in MM_UNITS)) return null
  if (!text) return null
  return { amount, unit, text }
}

function mmLine(i: { amount: string; unit: string; text: string }): string {
  const unit = MM_UNITS[i.unit] ?? i.unit
  return [i.amount, unit, i.text].filter(Boolean).join(' ')
}

function mealMasterRecipe(body: string[]): ParsedRecipe | null {
  const r: ParsedRecipe = { ingredients: [], steps: [] }
  let k = 0
  // Header fields
  for (; k < body.length; k++) {
    const line = body[k]
    const m = /^\s*(Title|Categories|Yield|Servings)\s*:\s*(.*)$/i.exec(line)
    if (m) {
      const key = m[1].toLowerCase()
      const value = m[2].trim()
      if (key === 'title') r.title = value
      else if (key === 'categories') {
        const tags = toTags(value.replace(/,\s*/g, ','))
        if (tags.length && !(tags.length === 1 && tags[0] === 'none')) r.tags = tags
      } else {
        const y = parseServings(value)
        if (y.servings) r.servings = y.servings
        if (y.label) r.servingsLabel = y.label
      }
      continue
    }
    if (line.trim()) break
  }
  // Ingredients (one or two columns), then the directions.
  const ings: { line: string; group: string | null }[] = []
  let group: string | null = null
  const directions: string[] = []
  let inDirections = false
  for (; k < body.length; k++) {
    const line = body[k].replace(/\t/g, '        ')
    const section = MM_SECTION.exec(line.trim())
    if (section) {
      const name = tidySection(section[1])
      if (inDirections) directions.push('', name + ':')
      else group = name
      continue
    }
    if (inDirections) {
      directions.push(line)
      continue
    }
    if (!line.trim()) continue
    // "-continued" text belongs to the ingredient above.
    const cont = /^\s{8,}-+\s*(\S.*)$/.exec(line)
    if (cont && ings.length) {
      ings[ings.length - 1].line += ' ' + cont[1].trim()
      continue
    }
    const left = mmIngredient(line.length > 41 ? line.slice(0, 39) : line)
    if (!left) {
      inDirections = true
      directions.push(line)
      continue
    }
    if (line.length > 41) {
      // Two-column layout: the second ingredient starts at column 41.
      const right = mmIngredient(line.slice(41))
      if (right) {
        ings.push({ line: mmLine({ ...left, text: line.slice(11, 39).trim() }), group })
        ings.push({ line: mmLine(right), group })
        continue
      }
      ings.push({ line: mmLine({ ...left, text: line.slice(11).trim() }), group })
      continue
    }
    ings.push({ line: mmLine(left), group })
  }
  r.ingredients = ings.map((x) => {
    try {
      return parseIngredient(x.line, x.group)
    } catch {
      return { raw: x.line, quantity: null, unit: null, name: x.line, group: x.group }
    }
  })
  r.steps = paragraphsToSteps(directions)
  if (!r.ingredients.length && !r.steps.length) return null
  return r
}

function tidySection(s: string): string {
  const t = s.trim().replace(/^for\s+/i, 'For ')
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t
}

/** Hard-wrapped direction lines -> one step per paragraph (or per numbered line). */
function paragraphsToSteps(lines: string[]): { text: string; group: string | null }[] {
  const paras: string[] = []
  let cur: string[] = []
  const flush = () => {
    if (cur.length) paras.push(cur.join(' ').replace(/\s+/g, ' ').trim())
    cur = []
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flush()
      continue
    }
    if (/:$/.test(line) && line.length < 50 && !cur.length) {
      paras.push(line)
      continue
    }
    if (/^(?:\d{1,2}[.)]|step\s*\d+)/i.test(line)) flush()
    cur.push(line)
  }
  flush()
  const text = paras.filter((p) => p && (!/^(?:source|recipe by|from|posted by|formatted by|typed by)\s*:/i.test(p) || p.length > 120)).join('\n\n')
  return textToSteps(text).map(({ text: t, group }) => ({ text: t, group: group ?? null }))
}

/* ----------------------------------------------------------------- MasterCook */

export const isMasterCook = (text: string) => /^\s*\*\s*Exported from\s+MasterCook/im.test(text)

/** Every recipe in a MasterCook .mxp export. */
export function parseMasterCook(text: string): ParsedRecipe[] {
  const blocks = text.replace(/\r\n?/g, '\n').split(/^\s*\*\s*Exported from\s+MasterCook[^\n]*\n/im).slice(1)
  return blocks.map(masterCookRecipe).filter((r): r is ParsedRecipe => !!r)
}

function masterCookRecipe(block: string): ParsedRecipe | null {
  const lines = block.split('\n')
  const r: ParsedRecipe = { ingredients: [], steps: [] }
  let k = 0
  while (k < lines.length && !lines[k].trim()) k++
  r.title = lines[k]?.trim() || undefined
  k++
  // Header fields up to the ingredient table's dashed rule.
  let rule: string | null = null
  for (; k < lines.length; k++) {
    const line = lines[k]
    if (/^-{4,}\s+-{4,}/.test(line.trim())) {
      rule = line
      k++
      break
    }
    const by = /Recipe By\s*:\s*(.*)$/i.exec(line)
    if (by?.[1].trim()) r.author = by[1].trim()
    const size = /Serving Size\s*:\s*(\d+)/i.exec(line)
    if (size) r.servings = Number(size[1]) || undefined
    const prep = /Preparation Time\s*:\s*(\d+):(\d{2})/i.exec(line)
    if (prep) r.prepMinutes = Number(prep[1]) * 60 + Number(prep[2]) || undefined
    const cats = /Categories\s*:\s*(.*)$/i.exec(line)
    if (cats) {
      const tags = toTags(cats[1].trim().split(/\s{2,}/).join(','))
      if (tags.length) r.tags = [...(r.tags ?? []), ...tags]
    }
    if (/^\s{10,}\S/.test(line) && r.tags && !/:/.test(line)) r.tags.push(...toTags(line.trim().split(/\s{2,}/).join(',')))
  }
  if (!rule) return null
  // Column positions from the dashes: "--------  ------------  --------------------------------"
  const spans = [...rule.matchAll(/-+/g)].map((m) => m.index ?? 0)
  const [, measureAt = 10, nameAt = 24] = spans
  let group: string | null = null
  for (; k < lines.length; k++) {
    const line = lines[k]
    if (!line.trim()) break
    const amount = line.slice(0, measureAt).trim()
    const measure = line.slice(measureAt, nameAt).trim()
    let name = line.slice(nameAt).trim()
    if (!amount && !measure && /^[*\-=]+.*[*\-=]+$|^[A-Z][A-Z\s]+:?$/.test(name)) {
      group = name.replace(/^[*\-=\s]+|[*\-=:\s]+$/g, '')
      group = group.charAt(0) + group.slice(1).toLowerCase()
      continue
    }
    if (!amount && !measure && r.ingredients.length && /^--/.test(name)) {
      const last = r.ingredients[r.ingredients.length - 1]
      last.note = [last.note, name.replace(/^-+\s*/, '')].filter(Boolean).join(', ')
      continue
    }
    name = name.replace(/\s+--\s+/, ', ')
    const raw = [amount, measure, name].filter(Boolean).join(' ')
    try {
      r.ingredients.push(parseIngredient(raw, group))
    } catch {
      r.ingredients.push({ raw, quantity: null, unit: null, name: raw, group })
    }
  }
  // Directions until the "- - - - -" rule; anything after is nutrition and notes.
  const directions: string[] = []
  for (; k < lines.length; k++) {
    const line = lines[k]
    if (/^\s*(?:-\s){4,}-?\s*$/.test(line)) break
    if (/^\s*(Source|Copyright|Description|Yield|Start to Finish Time|S\(Internet address\))\s*:/i.test(line)) continue
    directions.push(line)
  }
  r.steps = paragraphsToSteps(directions)
  if (!r.ingredients.length && !r.steps.length) return null
  return r
}
