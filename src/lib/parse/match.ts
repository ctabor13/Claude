// Which ingredients does a step mention? Used to highlight them in cook mode.

import type { Ingredient } from '../../types'
import { singularize, stripAccents } from './util'

/** Words that never identify an ingredient on their own. */
const STOP = new Set([
  'and', 'or', 'the', 'a', 'an', 'of', 'with', 'for', 'to', 'in', 'into', 'on', 'at', 'by', 'from', 'plus', 'more',
  'about', 'some', 'any', 'each', 'your', 'you', 'other', 'extra', 'few', 'little', 'taste', 'serving', 'garnish',
  'optional', 'needed', 'desired', 'divided', 'fresh', 'freshly', 'large', 'small', 'medium', 'big', 'jumbo',
  'chopped', 'minced', 'diced', 'sliced', 'grated', 'shredded', 'crushed', 'ground', 'cubed', 'halved', 'quartered',
  'peeled', 'seeded', 'deseeded', 'cored', 'trimmed', 'rinsed', 'drained', 'softened', 'melted', 'beaten', 'sifted',
  'packed', 'finely', 'roughly', 'coarsely', 'thinly', 'lightly', 'cut', 'piece', 'pieces', 'inch', 'room',
  'temperature', 'cold', 'warm', 'hot', 'boneless', 'skinless', 'bone', 'skin', 'organic', 'ripe', 'good', 'quality',
  'virgin', 'unsalted', 'salted', 'all', 'purpose',
  'uncooked', 'raw', 'store', 'bought', 'homemade', 'low', 'sodium', 'reduced', 'fat', 'free', 'full', 'canned',
  'tinned', 'mashed', 'pitted', 'leaves', 'leaf', 'sprig', 'stalk', 'bunch', 'can', 'jar', 'package', 'cup', 'tbsp',
  'tsp', 'ounce', 'pound', 'gram', 'well', 'such', 'like', 'plenty', 'splash', 'pinch', 'dash', 'handful',
])

/**
 * Descriptive words kept inside multi-word names ("green onion", "dark chocolate")
 * so the full phrase can match, but never enough on their own.
 */
const WEAK = new Set([
  'light', 'dark', 'red', 'green', 'yellow', 'white', 'black', 'brown', 'golden', 'purple', 'orange', 'sweet', 'mild',
  'spicy', 'hot', 'baby', 'mixed', 'toasted', 'roasted', 'smoked', 'dried', 'dry', 'frozen', 'firm', 'soft', 'whole',
  'thick', 'thin', 'cooked', 'plain', 'italian', 'greek', 'english', 'french', 'flat', 'curly', 'heavy', 'double',
  'single', 'sharp', 'aged', 'wild', 'sea', 'kosher', 'coarse', 'fine', 'granulated', 'powdered', 'instant',
])

/**
 * Words that name a part of a bigger ingredient ("chicken thighs", "egg yolks").
 * When a step says "the chicken", ingredients whose head is a part of chicken win.
 */
const PART_HEADS = new Set([
  'breast', 'thigh', 'wing', 'drumstick', 'leg', 'fillet', 'filet', 'loin', 'tenderloin', 'chop', 'steak', 'shoulder',
  'belly', 'shank', 'rib', 'mince', 'yolk', 'white', 'floret', 'tail', 'cutlet', 'tender', 'strip', 'half',
])

interface Word {
  w: string
  index: number
}

function words(text: string): Word[] {
  const out: Word[] = []
  const re = /[a-z]+(?:'[a-z]+)?/g
  const norm = stripAccents(text.toLowerCase())
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(norm))) out.push({ w: singularize(m[0].replace(/'s$/, '')), index: i++ })
  return out
}

interface Alt {
  ing: number
  tokens: string[]
  head: string
}

/** The identifying words of one ingredient name, split on "and" / "or". */
function alternatives(ing: Ingredient, index: number): Alt[] {
  const name = (ing.name || '').replace(/\([^)]*\)/g, ' ').split(',')[0]
  const out: Alt[] = []
  for (const part of name.split(/\s+(?:and|or|&)\s+|\s*\/\s*/i)) {
    const all = words(part).map((t) => t.w)
    let tokens = all.filter((w) => w.length >= 3 && !STOP.has(w))
    // Trailing descriptive words are not the head: "chilies, dried" is already split off by the comma.
    while (tokens.length > 1 && WEAK.has(tokens[tokens.length - 1])) tokens = tokens.slice(0, -1)
    // A name made only of stop words ("cloves") still identifies itself.
    if (!tokens.length || tokens.every((t) => WEAK.has(t))) tokens = all.filter((w) => w.length >= 3 && !['and', 'the', 'for', 'with'].includes(w))
    if (tokens.length) out.push({ ing: index, tokens, head: tokens[tokens.length - 1] })
  }
  return out
}

/**
 * Indices (into `ingredients`) of the ingredients a step mentions, in
 * ingredient order.
 *
 * Matching works on singular word forms, so "eggs" finds "3 large eggs" and
 * "garlic" finds "2 cloves garlic, minced". Precedence:
 * 1. full multi-word names ("olive oil"), whose words are then used up;
 * 2. the head noun ("oil" finds "olive oil", "pepper" finds "black pepper");
 * 3. other words of a name ("chicken" finds "chicken thighs") when no
 *    ingredient has that word as its head, preferring cuts and parts
 *    ("chicken thighs" over "chicken stock").
 * Prep, size and colour words never match on their own.
 */
export function ingredientsInStep(stepText: string, ingredients: Ingredient[]): number[] {
  if (!stepText || !ingredients.length) return []
  const stepWords = words(stepText)
  if (!stepWords.length) return []
  const alts = ingredients.flatMap((ing, i) => alternatives(ing, i))
  const found = new Set<number>()
  /** Step word index -> the phrase that claimed it. Identical phrases may share words. */
  const used = new Map<number, string>()

  // 1. Phrases, longest first.
  const phrases = alts.filter((a) => a.tokens.length >= 2).sort((a, b) => b.tokens.length - a.tokens.length)
  for (const alt of phrases) {
    const key = alt.tokens.join(' ')
    for (let i = 0; i + alt.tokens.length <= stepWords.length; i++) {
      let ok = true
      for (let k = 0; k < alt.tokens.length; k++) {
        const owner = used.get(i + k)
        if (stepWords[i + k].w !== alt.tokens[k] || (owner !== undefined && owner !== key)) {
          ok = false
          break
        }
      }
      if (ok) {
        found.add(alt.ing)
        for (let k = 0; k < alt.tokens.length; k++) used.set(i + k, key)
      }
    }
  }

  const free = stepWords.filter((sw) => !used.has(sw.index))
  const freeSet = new Set(free.map((sw) => sw.w))

  // 2. Head nouns.
  const heads = new Set(alts.map((a) => a.head))
  for (const alt of alts) {
    if (found.has(alt.ing)) continue
    if (freeSet.has(alt.head)) found.add(alt.ing)
  }

  // 3. Modifier words that are nobody's head.
  const byWord = new Map<string, Alt[]>()
  for (const alt of alts) {
    if (found.has(alt.ing)) continue
    for (const t of alt.tokens.slice(0, -1)) {
      if (WEAK.has(t) || heads.has(t) || !freeSet.has(t)) continue
      const list = byWord.get(t) ?? []
      list.push(alt)
      byWord.set(t, list)
    }
  }
  for (const list of byWord.values()) {
    const parts = list.filter((a) => PART_HEADS.has(a.head))
    for (const alt of parts.length ? parts : list) found.add(alt.ing)
  }

  return [...found].sort((a, b) => a - b)
}
