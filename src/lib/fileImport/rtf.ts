// Rich Text Format to plain text: control words stripped, paragraphs and tabs kept, \'hh and \uN characters decoded,
// and everything that isn't body text (font tables, pictures, headers, field codes) skipped.
import { CP1252, tidyText } from './decode'

const SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl',
  'footerr', 'footerf', 'footnote', 'object', 'themedata', 'colorschememapping', 'datastore', 'latentstyles',
  'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'mmathPr', 'fldinst', 'filetbl', 'revtbl',
  'pgdsctbl', 'bkmkstart', 'bkmkend', 'nonshppict', 'operator', 'author', 'title', 'company', 'comment', 'doccomm',
  'keywords', 'subject', 'template', 'userprops', 'wgrffmtfilter', 'xe', 'tc', 'atnid', 'atnauthor', 'annotation',
])

const SYMBOLS: Record<string, string> = {
  par: '\n', line: '\n', sect: '\n\n', page: '\n\n', row: '\n', cell: '\t', tab: '\t', emdash: '—', endash: '–',
  bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ', qmspace: ' ',
}

export function rtfToText(rtf: string): string {
  let out = ''
  const stack: { skip: boolean; uc: number }[] = []
  let state = { skip: false, uc: 1 }
  let skipChars = 0
  let i = 0
  const emit = (s: string) => {
    if (skipChars > 0) {
      skipChars--
      return
    }
    if (!state.skip) out += s
  }
  while (i < rtf.length) {
    const ch = rtf[i]
    if (ch === '{') {
      stack.push(state)
      state = { ...state }
      i++
      continue
    }
    if (ch === '}') {
      state = stack.pop() ?? { skip: false, uc: 1 }
      i++
      continue
    }
    if (ch === '\r' || ch === '\n') {
      i++
      continue
    }
    if (ch !== '\\') {
      emit(ch)
      i++
      continue
    }
    // A control symbol or control word.
    const next = rtf[i + 1]
    if (next === undefined) break
    if (next === '\\' || next === '{' || next === '}') {
      emit(next)
      i += 2
      continue
    }
    if (next === "'") {
      const hex = rtf.slice(i + 2, i + 4)
      const byte = parseInt(hex, 16)
      if (Number.isFinite(byte)) emit(CP1252[byte & 0xff])
      i += 4
      continue
    }
    if (next === '*') {
      state.skip = true
      i += 2
      continue
    }
    if (next === '~') {
      emit(' ')
      i += 2
      continue
    }
    if (next === '_') {
      emit('-')
      i += 2
      continue
    }
    if (next === '\n' || next === '\r') {
      // "\<newline>" is a paragraph break.
      emit('\n')
      i += 2
      continue
    }
    const m = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(i + 1, i + 46))
    if (!m) {
      i += 2
      continue
    }
    i += 1 + m[0].length
    const word = m[1]
    const param = m[2] != null ? Number(m[2]) : null
    if (SKIP_DESTINATIONS.has(word)) {
      state.skip = true
      continue
    }
    if (word === 'uc' && param != null) {
      state.uc = param
      continue
    }
    if (word === 'u' && param != null) {
      const code = param < 0 ? param + 65536 : param
      if (!state.skip) out += String.fromCharCode(code)
      skipChars = state.uc
      continue
    }
    const sym = SYMBOLS[word]
    if (sym) emit(sym)
  }
  return tidyText(out.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n'))
}
