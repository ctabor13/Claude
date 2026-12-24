// Which food an ingredient line is: its name key, then the longest name in the food table that ends on the same
// head word ("boneless skinless chicken thigh" -> "chicken thigh"). A match that drops another food word in front
// ("almond" in "almond milk" when only "milk" is known) or that misses the head word is a guess the cook checks.
import type { Ingredient } from '../../types'
import { parseIngredient } from '../parse'
import { nameKey } from './key'
import type { Food, FoodDb } from './foods'

/** Words at the end of a name that count the food rather than name it: "garlic cloves", "lemon wedges". */
export const UNIT_NOUNS: Record<string, string> = {
  clove: 'clove', leaf: 'leaf', sprig: 'sprig', stalk: 'stalk', rib: 'stalk', stick: 'stick', slice: 'slice',
  strip: 'slice', rasher: 'slice', piece: 'each', chunk: 'each', cube: 'cube', wedge: 'wedge', floret: 'floret',
  head: 'head', bunch: 'bunch', spear: 'spear', fillet: 'fillet', filet: 'fillet', link: 'link', patty: 'patty',
  half: 'half', segment: 'each', round: 'slice', crown: 'crown', heart: 'heart', sheet: 'sheet', square: 'square',
  bar: 'bar', ball: 'ball', knob: 'knob', thumb: 'thumb', pod: 'pod', cob: 'cob', ear: 'ear', block: 'block',
  ring: 'ring', bulb: 'bulb', cutlet: 'cutlet', breast: 'each', thigh: 'each', leg: 'each', steak: 'each',
}

/** Words that say the food was cooked first: the table's cooked form counts ("cooked rice", "leftover chicken"). */
const COOKED = new Set(['cooked', 'leftover', 'steamed', 'boiled', 'roasted', 'grilled', 'baked', 'shredded', 'rotisserie'])

export interface Match {
  food: Food | null
  /** a best guess for the cook to check */
  loose: boolean
  /** the line's name key (fixes and remembered matches use it) */
  key: string
  /** a size word in the name */
  size?: string
  /** a counting word that ended the name ("cloves", "leaves"), as a unit */
  unitNoun?: string
  /** the name phrase that matched */
  via?: string
}

interface Hit {
  food: Food
  loose: boolean
  via: string
  unitNoun?: string
}

/** The best food for a run of name words, or null. */
function lookup(words: string[], db: FoodDb): Hit | null {
  if (!words.length) return null
  // "chicken thighs, boneless" left in the name: those words describe it, they are not the head
  let w = words
  while (w.length > 1 && (w[w.length - 1] === 'boneless' || w[w.length - 1] === 'skinless')) w = w.slice(0, -1)
  const tries: { words: string[]; unitNoun?: string }[] = [{ words: w }]
  const last = w[w.length - 1]
  if (w.length > 1 && UNIT_NOUNS[last]) tries.push({ words: w.slice(0, -1), unitNoun: UNIT_NOUNS[last] })
  for (const t of tries) {
    const n = t.words.length
    for (let len = n; len >= 1; len--) {
      const phrase = t.words.slice(n - len).join(' ')
      const hit = db.byKey.get(phrase)
      if (!hit) continue
      const before = t.words[n - len - 1]
      // "almond milk" with only "milk" known: another food in front changes what it is
      const loose = hit.loose || (!!before && db.foodWords.has(before) && !db.byKey.has(before + ' ' + phrase))
      return { food: hit.food, loose, via: phrase, unitNoun: t.unitNoun }
    }
  }
  // Nothing ends on the head word: the longest known run elsewhere in the name, as a guess.
  const n = w.length
  for (let len = n - 1; len >= 1; len--) {
    for (let start = n - len - 1; start >= 0; start--) {
      const phrase = w.slice(start, start + len).join(' ')
      const hit = db.byKey.get(phrase)
      if (hit) return { food: hit.food, loose: true, via: phrase }
    }
  }
  return null
}

const SPLIT = /\s+(?:or|and|with|in|on|plus)\s+/

/** The food for one ingredient line, using the cook's remembered matches first. */
export function matchName(name: string, db: FoodDb, remembered: Record<string, string> = {}): Match {
  const { key, size } = nameKey(name)
  const mine = remembered[key]
  if (mine && db.byId.has(mine)) return { food: db.byId.get(mine)!, loose: false, key, size, via: key }
  if (!key) return { food: null, loose: false, key, size }
  const words = key.split(' ')
  const whole = db.byKey.get(key)
  if (whole) return { food: whole.food, loose: whole.loose, key, size, via: key }
  // "butter or margarine", "salt and pepper", "tomatoes with juices": the first part that is a food
  const parts = key.split(SPLIT).filter(Boolean)
  if (parts.length > 1) {
    for (let i = 0; i < parts.length; i++) {
      const pw = parts[i].split(' ')
      let hit = lookup(pw, db)
      // "red fresno or bird's eye chile": the first part shares the last part's head word
      if (!hit && pw.length <= 2 && i < parts.length - 1) {
        const head = parts[parts.length - 1].split(' ').pop()!
        hit = lookup([...pw, head], db)
      }
      if (hit) return { ...hit, key, size }
    }
  }
  const hit = lookup(words, db)
  return hit ? { ...hit, key, size } : { food: null, loose: false, key, size }
}

const MINCED = /minced|crushed|sliced|chopped|grated|peeled|smashed|pressed/i
const SPOONS = new Set(['tsp', 'tbsp', 'pinch', 'dash', 'smidgen'])

/** Matches a whole ingredient line: the name, then what the amount and note say about it. */
export function matchIngredient(ing: Ingredient, db: FoodDb, remembered: Record<string, string> = {}): Match {
  const m = matchName(ing.name, db, remembered)
  if (!m.food || remembered[m.key]) return m
  const words = new Set(m.key.split(' '))
  // "2 peppers" are bell peppers; "1/2 tsp pepper" is black pepper
  if (m.via === 'pepper' && m.food.id === 'black-pepper' && ing.quantity != null && (!ing.unit || ing.unit === 'cup')) {
    const bell = db.byId.get('bell-pepper-red')
    if (bell) return { ...m, food: bell, loose: true }
  }
  // "1/2 tsp red pepper" is the ground spice; "1 red pepper" a bell pepper
  if (m.via === 'red pepper' && m.food.id === 'bell-pepper-red' && ing.unit && SPOONS.has(ing.unit)) {
    const cayenne = db.byId.get('cayenne')
    if (cayenne) return { ...m, food: cayenne }
  }
  // "4 cloves, minced" is garlic; "3 whole cloves" are the spice
  if (m.via === 'clove' && m.food.id === 'cloves' && !ing.unit && MINCED.test(ing.note ?? '')) {
    const garlic = db.byId.get('garlic')
    if (garlic) return { ...m, food: garlic, unitNoun: 'clove' }
  }
  // the cooked form: "cooked rice", "leftover chicken"
  if (m.food.ck && [...words].some((w) => COOKED.has(w))) {
    const ck = db.byId.get(m.food.ck)
    if (ck) return { ...m, food: ck }
  }
  // "1 can diced tomatoes", "1 can corn": the canned form when the fresh one has no can size
  if ((ing.unit === 'can' || ing.unit === 'tin') && !m.food.u.can) {
    const canned = db.byKey.get('canned ' + (m.via ?? m.key))
    if (canned) return { ...m, food: canned.food }
  }
  return m
}

/** "large egg yolks plus 2 whole eggs": the line after "plus", as an ingredient of its own. */
export function plusLine(ing: Ingredient): Ingredient | null {
  const m = /^(.*?)\s+plus\s+((?:\d|one\b|two\b|three\b|four\b|a\b|an\b).*)$/i.exec(ing.name)
  if (!m) return null
  const p = parseIngredient(m[2])
  if (p.quantity == null || !p.name) return null
  return { ...p, id: ing.id + '+', group: ing.group ?? null }
}

/** The name before "plus 2 whole eggs". */
export function namePart(ing: Ingredient): string {
  const m = /^(.*?)\s+plus\s+(?:\d|one\b|two\b|three\b|four\b|a\b|an\b)/i.exec(ing.name)
  return m ? m[1] : ing.name
}
