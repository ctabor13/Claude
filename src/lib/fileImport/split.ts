// Finding several recipes in one text (a cookbook PDF, a document of family recipes): recipes repeat the same
// structure, a title, then an ingredients heading, then a method heading. Each ingredients heading that follows a
// method heading starts a new recipe; its title is the nearest title-like line above it.

const ING_HEAD =
  /^(?:#{1,4}\s*)?(?:the\s+)?(?:ingredients?|ingredient\s+list|what\s+you(?:['’]ll|\s+will)?\s+need|you(?:['’]ll|\s+will)\s+need|zutaten|ingrédients|ingredientes|ingredienti)\b(?:\s*\([^)]*\))?\s*[:：]?\s*$/i
/** "Ingredients for the sauce" style headings: a group inside the same recipe, never a new recipe. */
const ING_GROUP_HEAD = /^(?:#{1,4}\s*)?ingredients?\s+(?:for|to)\s+/i
const METHOD_HEAD =
  /^(?:#{1,4}\s*)?(?:the\s+)?(?:instructions?|directions?|method|steps?|preparation|prep(?:aration)?\s+steps|how\s+to\s+(?:make|prepare|cook)(?:\s+(?:it|this|them))?|procedure|zubereitung|préparation|preparación|procedimento|to\s+make)\b(?:\s*\([^)]*\))?\s*[:：]?\s*$/i
/** Lines between a title and its ingredients that aren't the title: yields, times, short notes. */
const META = /^(?:serves|servings?|makes|yields?|prep(?:aration)?(?:\s+time)?|cook(?:ing)?(?:\s+time)?|total(?:\s+time)?|time|difficulty|level|course|cuisine|category|categories|author|by|source|from|tags?|keywords?|calories)\b/i

const clean = (s: string) => s.replace(/^[\s•*#>·-]+|[\s*_:]+$/g, '').trim()

function titleLike(line: string): boolean {
  const t = clean(line)
  if (t.length < 3 || t.length > 80) return false
  if (!/\p{L}{2}/u.test(t)) return false
  if (/[.!?;,]$/.test(t)) return false
  if (/^[\d½¼¾⅓⅔(]/.test(t)) return false
  if (META.test(t)) return false
  if (ING_HEAD.test(line.trim()) || METHOD_HEAD.test(line.trim())) return false
  if (/^(?:page\s*)?\d+$/i.test(t)) return false
  return t.split(/\s+/).length <= 12
}

/**
 * Splits a text into one chunk per recipe. Returns a single chunk (the whole text) unless at least two recipes with
 * both an ingredients heading and a method heading are found.
 */
export function splitRecipes(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const kinds = lines.map((l) => {
    const t = l.trim()
    if (!t || t.length > 60) return null
    if (ING_GROUP_HEAD.test(t)) return null
    if (ING_HEAD.test(t)) return 'ing' as const
    if (METHOD_HEAD.test(t)) return 'method' as const
    return null
  })

  // Recipe starts: the first ingredients heading, and every one after a method heading.
  const starts: number[] = []
  const methodAfter: boolean[] = []
  let sawMethod = false
  for (let i = 0; i < lines.length; i++) {
    if (kinds[i] === 'ing') {
      if (!starts.length || sawMethod) {
        starts.push(i)
        methodAfter.push(false)
        sawMethod = false
      }
    } else if (kinds[i] === 'method' && starts.length) {
      sawMethod = true
      methodAfter[methodAfter.length - 1] = true
    }
  }
  const complete = methodAfter.filter(Boolean).length
  if (starts.length < 2 || complete < 2 || complete < starts.length * 0.6) return [text]

  // Each recipe begins at its title: the nearest title-like line above its ingredients heading that stands on its
  // own (a blank line or the previous recipe's end above it), not crossing into the previous recipe's method heading.
  const begins: number[] = []
  for (let r = 0; r < starts.length; r++) {
    const h = starts[r]
    let floor = 0
    if (r > 0) {
      // the previous recipe's method heading
      for (let j = h - 1; j > starts[r - 1]; j--) {
        if (kinds[j] === 'method') {
          floor = j + 2
          break
        }
      }
    }
    let begin = h
    let seen = 0
    for (let j = h - 1; j >= floor && seen < 10; j--) {
      const t = lines[j].trim()
      if (!t) continue
      seen++
      if (titleLike(t) && (j === 0 || !lines[j - 1].trim() || j === floor)) {
        begin = j
        break
      }
    }
    if (begin === h) {
      // No blank line above any title: take the nearest title-like line just above the heading.
      seen = 0
      for (let j = h - 1; j >= floor && seen < 3; j--) {
        if (!lines[j].trim()) continue
        seen++
        if (titleLike(lines[j])) {
          begin = j
          break
        }
      }
    }
    // Nothing title-like: start right at the heading.
    begins.push(Math.max(begin, r > 0 ? floor : 0))
  }

  const chunks: string[] = []
  for (let r = 0; r < begins.length; r++) {
    const from = begins[r]
    const to = r + 1 < begins.length ? begins[r + 1] : lines.length
    const chunk = lines.slice(from, to).join('\n').trim()
    if (chunk) chunks.push(chunk)
  }
  return chunks.length >= 2 ? chunks : [text]
}
