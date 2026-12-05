// Spreadsheets (CSV, TSV, the first sheet of an .xlsx): one recipe per row, with the columns matched by name.
import type { ParsedRecipe } from '../parse'
import { recipeFromFields, type RecipeFields } from './structured'

/** RFC 4180 CSV (quoted fields, doubled quotes, newlines inside quotes), with the delimiter guessed. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'))
  const delim = [',', ';', '\t', '|'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
      continue
    }
    if (c === '"' && field === '') quoted = true
    else if (c === delim) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim()))
}

type Field = keyof RecipeFields

const COLUMNS: [Field, RegExp][] = [
  ['title', /^(recipe\s*)?(name|title)$|^recipe$|^dish$/i],
  ['ingredients', /ingredient/i],
  ['steps', /^(instructions?|directions?|method|steps?|preparation|procedure|how to( make)?)$/i],
  ['description', /^(description|summary|intro(duction)?|about)$/i],
  ['servings', /^(servings?|serves|yields?|portions?|makes)$/i],
  ['prep', /^prep(aration)?[\s_-]*(time)?(\s*\(min(utes)?\))?$/i],
  ['cook', /^cook(ing)?[\s_-]*(time)?(\s*\(min(utes)?\))?$/i],
  ['total', /^total[\s_-]*(time)?(\s*\(min(utes)?\))?$|^time$/i],
  ['tags', /^(tags?|keywords?|categor(y|ies))$/i],
  ['course', /^(course|meal|type)$/i],
  ['cuisine', /^cuisine$/i],
  ['author', /^(author|by|chef)$/i],
  ['sourceUrl', /^(url|link|source[\s_-]*url|web(site|page)?)$/i],
  ['sourceName', /^(source|from)$/i],
  ['image', /^(image|photo|picture)([\s_-]*url)?$/i],
]

/** Which column is which, or null when the header has no recipe-like columns. */
export function mapHeader(header: string[]): Partial<Record<Field, number>> | null {
  const map: Partial<Record<Field, number>> = {}
  header.forEach((h, i) => {
    const name = h.trim()
    for (const [field, re] of COLUMNS) {
      if (map[field] == null && re.test(name)) {
        map[field] = i
        break
      }
    }
  })
  if (map.ingredients == null && map.steps == null) return null
  return map
}

/** One recipe per row. Empty when the sheet doesn't have recipe columns. */
export function recipesFromRows(rows: string[][]): ParsedRecipe[] {
  if (rows.length < 2) return []
  const map = mapHeader(rows[0])
  if (!map) return []
  const out: ParsedRecipe[] = []
  for (const row of rows.slice(1)) {
    const fields: RecipeFields = {}
    for (const [field, col] of Object.entries(map) as [Field, number][]) {
      let value: string = row[col] ?? ''
      // A single-line list cell: "2 eggs; 1 cup flour | ..." -> one per line
      if ((field === 'ingredients' || field === 'steps') && !value.includes('\n')) {
        if (/[;|]/.test(value)) value = value.split(/\s*[;|]\s*/).join('\n')
        else if (field === 'steps') value = value.replace(/\s+(?=(?:step\s*)?\d{1,2}[.)]\s)/gi, '\n')
      }
      fields[field] = value
    }
    const r = recipeFromFields(fields)
    if (r) out.push(r)
  }
  return out
}
