// Text helpers for the organizer: one normal form for recipe text and cookbook names, so phrases match whatever
// the punctuation ("Sheet-pan", "Mac & cheese", "Crème brûlée" -> "sheet pan", "mac and cheese", "creme brulee").

/** Lowercase, no accents or apostrophes, "&" as "and", everything else that isn't a letter or digit as one space. */
export function norm(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * A crude stem, the same for a word's common forms: "cookies"/"cookie" -> "cooki", "berries"/"berry" -> "berri",
 * "tomatoes"/"tomato" -> "tomato", "bowls" -> "bowl". Only ever compared with other stems.
 */
export function stem(w: string): string {
  if (w.length <= 3) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'i'
  if (w.endsWith('ie')) return w.slice(0, -2) + 'i'
  if (w.endsWith('y')) return w.slice(0, -1) + 'i'
  if (/(ches|shes|xes|sses|oes)$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1)
  return w
}

/** Words of normalized text. */
export function words(s: string): string[] {
  return s ? s.split(' ') : []
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * One regex for a list of phrases, matched as whole words in normalized text, plurals included ("cookie" finds
 * "cookies", "dish" finds "dishes"). Phrases are written in normal form already ("mac and cheese", "sheet pan").
 */
export function phrases(list: string[]): RegExp {
  const alts = list.map((p) => escape(p).replace(/ /g, ' +')).join('|')
  return new RegExp(`\\b(?:${alts})(?:e?s)?\\b`)
}
