// Cooking techniques and terms spotted in a recipe ("fold", "deglaze", "stiff peaks"), for Cooking help. Only the names
// and how to find them live here, because the recipe and cook screens mark them in the step text; what each one means
// (glossary.ts) loads with the help panel.
//
// A term is found as a whole word in any of its forms ("fold", "folds", "folded", "folding") and never inside another
// word ("unfold", "twofold", "temperature"). Where a word only means the technique in some places ("cream the butter"
// but not "heavy cream", "reduce until syrupy" but not "reduce the heat") the pattern says which.

export interface Term {
  id: string
  /** how it is named in the help: "Fold", "Cream butter and sugar" */
  label: string
  /** a regular expression source for the term in running text (case-insensitive) */
  pattern: string
  /** also look for it in the ingredient list ("zest of 1 lemon", "carrots, julienned") */
  inIngredients?: boolean
  /** what comes after "how to" when it isn't the label ("proof dough") */
  how?: string
  /** a thing rather than something you do ("ribbon stage") */
  noun?: boolean
}

/** A verb in its common forms: fold -> folds, folded, folding; braise -> braises, braised, braising. */
export function verbForms(base: string): string {
  if (/[^aeiou]y$/.test(base)) return base.slice(0, -1) + '(?:y|ies|ied|ying)'
  if (base.endsWith('e')) return base.slice(0, -1) + '(?:e|es|ed|ing)'
  if (/(?:s|sh|ch|x|z)$/.test(base)) return base + '(?:es|ed|ing)?'
  return base + '(?:s|ed|ing)?'
}

const v = verbForms
const BUTTERISH = String.raw`(?:(?:softened|soft|room[- ]temperature|cold|cubed|unsalted|salted|vegan)\s+)*`

/** The terms, longest phrases first where two could start at the same word ("reverse sear" before "sear"). */
export const TERMS: Term[] = [
  { id: 'stretch-fold', label: 'Stretch and fold', pattern: String.raw`stretch(?:es|ed|ing)?[- ]and[- ]folds?` },
  { id: 'reverse-sear', label: 'Reverse sear', pattern: String.raw`reverse[- ]sear(?:s|ed|ing)?` },
  {
    id: 'fold',
    label: 'Fold',
    // not folding something over or in half ("fold the tortilla in half", "fold it over"): that's just folding
    pattern: String.raw`${v('fold')}(?!\s+(?:(?:it|them|this|that|the\s+\w+(?:\s+\w+)?)\s+)?(?:over|in\s+(?:half|thirds|quarters)|into\s+(?:half|thirds|quarters|a\s+(?:triangle|square|rectangle|parcel|packet|envelope|cone|ball))))`,
  },
  {
    id: 'cream',
    label: 'Cream butter and sugar',
    // "cream the softened butter and sugar", "creaming": the verb, never "heavy cream" or "cream cheese"
    pattern: String.raw`(?<!(?:sour|heavy|whipping|whipped|ice|double|single|clotted|coconut|light)\s)cream(?:s|ed|ing)?(?=\s+(?:together\s+)?(?:the\s+)?${BUTTERISH}(?:butter|shortening|margarine|sugars?)\b)|creaming`,
  },
  { id: 'temper', label: 'Temper', pattern: v('temper') },
  { id: 'deglaze', label: 'Deglaze', pattern: v('deglaze') },
  { id: 'ice-bath', label: 'Ice bath', how: 'use an ice bath', pattern: String.raw`ice[- ]water\s+bath|ice\s+bath|shock(?:ed|ing)?(?=\s+(?:them|it|the\s+\w+)\s+in\s+(?:an?\s+)?ice)` },
  { id: 'blanch', label: 'Blanch', pattern: v('blanch') },
  { id: 'julienne', label: 'Julienne', pattern: v('julienne'), inIngredients: true },
  { id: 'chiffonade', label: 'Chiffonade', pattern: 'chiffonade(?:d)?', inIngredients: true },
  { id: 'brunoise', label: 'Brunoise', pattern: 'brunoise', inIngredients: true },
  { id: 'sear', label: 'Sear', pattern: v('sear') },
  { id: 'knead', label: 'Knead', pattern: v('knead') },
  { id: 'windowpane', label: 'Windowpane test', how: 'do the windowpane test', pattern: String.raw`window[- ]?pane(?:\s+test)?` },
  { id: 'proof', label: 'Proof (let it rise)', how: 'proof dough', pattern: String.raw`${v('proof')}|prov(?:e|es|ed|ing)(?=\s+(?:for|until|in|at|overnight|again|the)\b)` },
  { id: 'punch-down', label: 'Punch down', pattern: String.raw`punch(?:es|ed|ing)?\s+(?:(?:it|the\s+dough)\s+)?down` },
  { id: 'autolyse', label: 'Autolyse', pattern: 'autolys(?:e|es|ed|is|ing)' },
  { id: 'laminate', label: 'Laminate', pattern: `${v('laminate')}|lamination` },
  { id: 'zest', label: 'Zest', pattern: v('zest'), inIngredients: true },
  { id: 'emulsify', label: 'Emulsify', pattern: 'emulsif(?:y|ies|ied|ying)|emulsions?' },
  { id: 'roux', label: 'Roux', how: 'make a roux', pattern: 'roux' },
  { id: 'slurry', label: 'Slurry', how: 'make a cornstarch slurry', pattern: 'slurr(?:y|ies)' },
  { id: 'sous-vide', label: 'Sous vide', pattern: 'sous[- ]vide' },
  { id: 'spatchcock', label: 'Spatchcock', pattern: v('spatchcock'), inIngredients: true },
  { id: 'butterfly', label: 'Butterfly', pattern: 'butterfl(?:y|ies|ied|ying)', inIngredients: true },
  { id: 'truss', label: 'Truss', pattern: v('truss'), inIngredients: true },
  { id: 'braise', label: 'Braise', pattern: v('braise') },
  { id: 'caramelize', label: 'Caramelize', pattern: 'carameli[sz](?:e|es|ed|ing|ation)' },
  {
    id: 'reduce',
    label: 'Reduce',
    // "reduce by half", "reduce until syrupy", "let it reduce", "a reduction"; never "reduce the heat"
    pattern: String.raw`reduc(?:e|es|ed|ing)(?!\s+(?:the\s+)?(?:heat|oven|temperature|temp|speed|flame|power|setting))(?=[^.;]{0,40}?\b(?:by\s+(?:half|a\s+third|a\s+quarter|about|one|two|\d)|until\s+(?:thick|syrupy|glossy|reduced|slightly|it|the|nearly|almost|about|only)|to\s+(?:a\s+(?:glaze|syrup)|about|\d)))|(?<=\b(?:let|allow|leave)\s+(?:it\s+|the\s+(?:sauce|liquid|wine|stock|mixture)\s+)?(?:to\s+)?)reduce|reductions?`,
  },
  { id: 'baste', label: 'Baste', pattern: v('baste') },
  { id: 'brine', label: 'Brine', pattern: String.raw`(?:dry[- ])?${v('brine')}` },
  { id: 'bloom', label: 'Bloom', pattern: v('bloom') },
  { id: 'render', label: 'Render fat', pattern: v('render') },
  { id: 'sweat', label: 'Sweat', pattern: v('sweat') },
  { id: 'dredge', label: 'Dredge', pattern: v('dredge') },
  { id: 'score', label: 'Score', pattern: v('score') },
  { id: 'poach', label: 'Poach', pattern: v('poach') },
  { id: 'macerate', label: 'Macerate', pattern: v('macerate') },
  { id: 'scald', label: 'Scald', pattern: v('scald') },
  { id: 'parboil', label: 'Parboil', pattern: v('parboil') },
  { id: 'flambe', label: 'Flambé', pattern: 'flamb[eé](?:e?d|s|ing|eing)?' },
  { id: 'confit', label: 'Confit', pattern: 'confit' },
  { id: 'velvet', label: 'Velveting', how: 'velvet meat', pattern: String.raw`velvet(?:ed|ing)|(?<!red\s)velvet(?=\s+(?:the\s+)?(?:chicken|beef|pork|shrimp|prawns|meat))` },
  { id: 'wok-hei', label: 'Wok hei', how: 'get wok hei at home', pattern: String.raw`wok\s+hei` },
  { id: 'blind-bake', label: 'Blind bake', pattern: String.raw`blind[- ]?bak(?:e|es|ed|ing)` },
  { id: 'dock', label: 'Dock', pattern: String.raw`dock(?:s|ed|ing)?(?=\s+(?:the\s+)?(?:base|bottom|dough|pastry|crust|shell|tart))` },
  {
    id: 'cut-in',
    label: 'Cut in butter',
    pattern: String.raw`cut(?:s|ting)?\s+in\s+(?:the\s+)?${BUTTERISH}(?:butter|shortening|lard)|cut(?:s|ting)?\s+(?:the\s+)?${BUTTERISH}(?:butter|shortening|lard)\s+into\s+(?:the\s+)?(?:flour|dry)`,
  },
  { id: 'peaks', label: 'Soft and stiff peaks', how: 'whip to soft or stiff peaks', pattern: String.raw`(?:soft|stiff|firm|medium)(?:[- ](?:to|or)[- ](?:soft|stiff|firm|medium))?[- ]peaks?` },
  { id: 'ribbon', label: 'Ribbon stage', noun: true, pattern: String.raw`ribbon\s+stage|(?:forms?|falls?|leaves?)\s+(?:a\s+)?(?:thick\s+)?ribbons?` },
  { id: 'water-bath', label: 'Water bath', how: 'bake in a water bath', pattern: String.raw`water\s+bath|bain[- ]marie` },
  { id: 'double-boiler', label: 'Double boiler', how: 'use a double boiler', pattern: String.raw`double[- ]boiler` },
  { id: 'al-dente', label: 'Al dente', how: 'cook pasta al dente', pattern: String.raw`al\s+dente` },
  { id: 'nappe', label: 'Coats the back of a spoon', noun: true, pattern: String.raw`coats?\s+the\s+back\s+of\s+(?:a|the)\s+(?:wooden\s+|metal\s+)?spoon|nappe` },
  { id: 'brown-butter', label: 'Brown butter', pattern: String.raw`brown(?:s|ed|ing)?\s+(?:the\s+)?butter|beurre\s+noisette`, inIngredients: true },
  { id: 'clarify', label: 'Clarified butter', how: 'clarify butter', pattern: 'clarif(?:y|ies|ied|ying)', inIngredients: true },
  { id: 'tent', label: 'Tent with foil', pattern: String.raw`tent(?:s|ed|ing)?\s+(?:(?:it|them|loosely)\s+)*(?:with|in)\s+(?:aluminum\s+|aluminium\s+)?foil|loosely\s+tent(?:ed)?` },
  { id: 'carryover', label: 'Carryover cooking', noun: true, pattern: String.raw`carry[- ]?over\s+cooking` },
  { id: 'pulse', label: 'Pulse', pattern: v('pulse') },
  { id: 'egg-wash', label: 'Egg wash', how: 'brush on an egg wash', pattern: String.raw`egg\s+wash` },
]

const BY_ID = new Map(TERMS.map((t) => [t.id, t]))

/** "Watch how to fold", "Watch how to make a roux", "Watch a video on carryover cooking". */
export function watchLabel(t: Term): string {
  if (t.how) return `Watch how to ${t.how}`
  if (t.noun) return `Watch a video on ${t.label.toLowerCase()}`
  return `Watch how to ${t.label.toLowerCase()}`
}

/** The term with this id. */
export function termById(id: string): Term | undefined {
  return BY_ID.get(id)
}

// Not part of a longer word on either side: letters and digits in any script (so "flambé" and "unfold" work).
const COMPILED = TERMS.map((t) => ({
  t,
  re: new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${t.pattern})(?![\p{L}\p{N}])`, 'giu'),
}))

export interface TermHit {
  id: string
  start: number
  end: number
}

/** Where each term appears in some text, in order. Overlaps keep the earlier, then the longer one. */
export function findTerms(text: string, only?: (t: Term) => boolean): TermHit[] {
  if (!text) return []
  const hits: TermHit[] = []
  for (const { t, re } of COMPILED) {
    if (only && !only(t)) continue
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      if (m[0] && m.index != null) hits.push({ id: t.id, start: m.index, end: m.index + m[0].length })
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const out: TermHit[] = []
  let end = 0
  for (const h of hits) {
    if (h.start < end) continue
    out.push(h)
    end = h.end
  }
  return out
}

export interface RecipeTerm {
  id: string
  label: string
  /** the steps (0-based) it appears in */
  steps: number[]
  /** found in the ingredient list */
  inIngredients: boolean
}

/** The techniques a recipe uses, in the order they first come up (method first, then the ingredient list). */
export function recipeTerms(r: { steps: { text: string }[]; ingredients: { raw: string }[] }): RecipeTerm[] {
  const found = new Map<string, RecipeTerm>()
  const note = (id: string) => {
    let rt = found.get(id)
    if (!rt) {
      rt = { id, label: termById(id)?.label ?? id, steps: [], inIngredients: false }
      found.set(id, rt)
    }
    return rt
  }
  r.steps.forEach((s, i) => {
    for (const h of findTerms(s.text)) {
      const rt = note(h.id)
      if (!rt.steps.includes(i)) rt.steps.push(i)
    }
  })
  for (const ing of r.ingredients) {
    for (const h of findTerms(ing.raw, (t) => !!t.inIngredients)) note(h.id).inIngredients = true
  }
  return [...found.values()]
}

/** The techniques in one step. */
export function stepTerms(text: string): string[] {
  return [...new Set(findTerms(text).map((h) => h.id))]
}
