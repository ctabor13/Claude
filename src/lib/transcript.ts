// A recipe out of what is said in a cooking video (its subtitles), without AI. Spoken recipes are loose
// ("so grab 30g of protein powder, then mix this all together with a little bit of water"), so this only
// promises a draft: amounts that are clearly ingredients, and the sentences that tell you what to do.
// With an AI key saved, Claude reads the transcript instead (importRecipe.ts).
import { parseIngredient, type ParsedRecipe } from './parse'

const NUM = String.raw`\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|[½¼¾⅓⅔⅛]|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|half(?:\s+an?)?|a\s+half|a\s+quarter`
const UNIT = String.raw`g|grams?|gr|kg|kilos?|kilograms?|mg|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|cups?|tbsps?|tablespoons?|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|cloves?|cans?|tins?|pinch(?:es)?|dash(?:es)?|splash(?:es)?|handfuls?|scoops?|slices?|sticks?|sprigs?|bunch(?:es)?|heads?|packets?|packs?|bags?|jars?|bottles?|knobs?|drizzles?`
const VAGUE = String.raw`a\s+(?:little\s+)?(?:bit|splash|drizzle|pinch|dash|knob|handful|squeeze|sprinkle)\s+of`
/** Things counted without a unit: "2 eggs", "three bananas". */
const COUNTED = String.raw`eggs?|egg\s+(?:yolks?|whites?)|bananas?|onions?|shallots?|tomatoes?|potatoes?|sweet\s+potatoes?|carrots?|lemons?|limes?|oranges?|apples?|avocados?|peppers?|jalape[nñ]os?|chillies|chilies|chilis?|cucumbers?|courgettes?|zucchinis?|aubergines?|eggplants?|tortillas?|wraps?|buns?|bagels?|chicken\s+(?:breasts?|thighs?|wings?)|breasts?|thighs?|fillets?|steaks?|sausages?|rashers?|strips?\s+of\s+bacon|bacon\s+rashers?|garlic\s+cloves?|dates?|figs?|biscuits?|cookies?|crackers?|ice\s+cubes?`

/** Words that end an ingredient's name in running speech. */
const STOP = new Set(
  'and then now into in on with to for until once so but or you it this that we i of if is are will just also plus after before over about which while when your my the a an some one two three four five six seven eight nine ten half'.split(
    ' ',
  ),
)
const FILLER = /\b(?:uh+|um+|erm|like,|you know|basically|literally|okay|ok|alright|guys)\b,?\s*/gi

const VERBS =
  /\b(mix|stir|add|drop|pour|whisk|beat|fold|combine|blend|bake|cook|fry|saut[eé]|simmer|boil|roast|grill|broil|toast|heat|warm|melt|chop|dice|mince|slice|cut|grate|peel|season|sprinkle|top|serve|place|put|spread|roll|shape|knead|chill|freeze|refrigerate|rest|cool|sit|marinate|toss|coat|dip|flip|transfer|drain|rinse|preheat|microwave|layer|garnish|squeeze|mash|whip|cream|press|pop|let|leave|cover|bring|reduce|scoop|form)\b/i
const OFF_TOPIC = /\b(follow|subscribe|like and|comment|link in|in my bio|my channel|check out|save this|share this|drop me|tag a|sponsor)\b/i
/** Openers that start a new instruction in speech. */
const STARTERS = /\s+(?=\b(?:then|now|next|after that|afterwards|once|finally|lastly|and then)\b)/i

export interface TranscriptRecipe {
  ingredients: string[]
  steps: string[]
}

/** Ingredient lines and steps pulled from a spoken transcript. */
export function readTranscript(transcript: string): TranscriptRecipe {
  // Subtitle lines are natural phrase breaks (speech has no punctuation): keep them for steps.
  const lines = transcript
    .split('\n')
    .map((l) => l.replace(FILLER, '').replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
  // Line breaks stay in, so an ingredient's name never runs on into the next line.
  const speech = lines.join('\n')

  const ingredients: string[] = []
  const seen = new Set<string>()
  const add = (qty: string, unit: string, rawName: string) => {
    const name = nameFrom(rawName)
    if (!name) return
    const key = name.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    // "40 g oat flour", but "a splash of milk", "2 cans of tomatoes": loose measures keep their "of".
    const of = unit && !/^(g|grams?|gr|kg|kilos?|kilograms?|mg|ml|millilit|l|lit|cups?|tbsps?|tablespoons?|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?)/i.test(unit)
    ingredients.push([qty, unit, of ? 'of' : '', name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim())
  }

  // Match only the amount; the name is read from what follows, so one ingredient never swallows the next.
  const after = (m: RegExpMatchArray) => speech.slice((m.index ?? 0) + m[0].length)
  const withUnit = new RegExp(String.raw`\b(${NUM})\s*(${UNIT})\b\.?\s+(?:of\s+)?`, 'gi')
  for (const m of speech.matchAll(withUnit)) add(m[1], m[2], after(m))
  const vague = new RegExp(String.raw`\b(${VAGUE})\s+`, 'gi')
  for (const m of speech.matchAll(vague)) add('', '', after(m))
  const counted = new RegExp(String.raw`\b(${NUM})\s+(?:large\s+|small\s+|medium\s+|ripe\s+|whole\s+)?(${COUNTED})\b`, 'gi')
  for (const m of speech.matchAll(counted)) add(m[1], '', m[2])

  const steps: string[] = []
  const sentences = lines.flatMap((l) => l.split(/(?<=[.!?])\s+/)).flatMap((s) => s.split(STARTERS))
  for (const raw of sentences) {
    if (!VERBS.test(raw) || OFF_TOPIC.test(raw) || /\blet'?s\b/i.test(raw)) continue
    // "so grab 30g of ..." lists ingredients; it is not a step.
    if (/^\s*(?:so\s+)?(?:grab|get|you(?:'ll| will)? need|take)\b/i.test(raw) && !/\bthen\b/i.test(raw)) continue
    const step = tidyStep(raw)
    if (step && step.split(' ').length >= 2 && !steps.includes(step)) steps.push(step)
  }
  return { ingredients, steps }
}

/** "vanilla protein powder 8 g of ..." -> "vanilla protein powder"; null when nothing food-like is left. */
function nameFrom(raw: string): string | null {
  const words: string[] = []
  for (const w of raw.split('\n')[0].trim().split(/\s+/)) {
    const bare = w.toLowerCase().replace(/[^\w'é-]/g, '')
    if (!bare || /^\d/.test(bare) || STOP.has(bare)) break
    words.push(w.replace(/[^\w'é-]/g, ''))
    if (words.length === 4) break
  }
  const name = words.join(' ').trim()
  if (!name || name.length < 3) return null
  // "2 stages", "1 minute", "3 times": amounts that are not ingredients.
  if (/^(stages?|steps?|minutes?|mins?|seconds?|secs?|hours?|hrs?|times?|ways?|days?|degrees?|percent|people|servings?|portions?|more|less|bit|lot)\b/i.test(name)) return null
  return name
}

/** "then what you gonna do is mix this all together" -> "Mix this all together." */
function tidyStep(raw: string): string {
  let s = raw
    .trim()
    .replace(/^(?:and\s+)?(?:then|now|next|so|after that|afterwards|finally|lastly)\b[\s,]*/i, '')
    .replace(/^and\s+/i, '')
    .replace(/\b(?:what\s+)?you(?:'re| are)?\s+(?:going to|gonna|gon na|wanna|want to)\s+(?:do\s+is\s+)?/gi, '')
    .replace(/\bwhat you (?:do|need to do) is\s+/gi, '')
    .replace(/\b(?:go ahead and|just|simply)\s+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s,]+$/, '')
    .trim()
  if (!s) return ''
  s = s[0].toUpperCase() + s.slice(1)
  return /[.!?]$/.test(s) ? s : s + '.'
}

/** A draft recipe from a transcript, or null when it does not sound like a recipe. */
export function recipeFromTranscript(transcript: string, title?: string): ParsedRecipe | null {
  const { ingredients, steps } = readTranscript(transcript)
  if (ingredients.length < 2) return null
  return {
    title: title || undefined,
    ingredients: ingredients.map((line) => parseIngredient(line)),
    steps: steps.map((text) => ({ text })),
  }
}

/** A caption's words without hashtags, mentions and emoji: "Low calorie cookie dough 🤤 #snack" -> "Low calorie cookie dough". */
export function titleFromCaption(caption: string): string | undefined {
  const first = caption.split('\n').find((l) => l.trim()) ?? ''
  const t = first
    .replace(/[#@][\p{L}\p{N}_.]+/gu, '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s,.:;!-]+$/, '')
    .trim()
  return t && t.length <= 80 ? t : undefined
}
