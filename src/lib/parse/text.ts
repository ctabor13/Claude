// Parse messy pasted text (blog copy, Instagram / TikTok captions, typed notes) into a recipe.

import type { Course, Nutrition } from '../../types'
import { parseHumanDuration } from './duration'
import { isSectionHeader, parseIngredient, type ParsedIngredient } from './ingredient'
import { courseFrom, fixShouting, nutrientKey, nutrientValue, parseServings, toTags, type ParsedStep } from './meta'
import { parseQuantity } from './quantity'
import { matchUnit } from './units'
import { collapseSpaces, removeEmoji, stripDecorations } from './util'

export type { ParsedStep } from './meta'

/** A recipe as read from text or HTML, before it gets ids and app defaults. */
/** A web address without its scheme: www.something, or a domain with a path. Common top-level domains only. */
const PRINTED_URL =
  /(^|[\s(:])((?:www\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,6}(?:\/[^\s<>"')\]]*)?)|(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co|ca|uk|au|nz|ie|de|fr|es|it|nl|blog|kitchen|recipes|food|cooking|info|us|io|me)\/[^\s<>"')\]]+))/gi

export interface ParsedRecipe {
  title?: string
  description?: string
  servings?: number
  /** What a serving is called when it is not "servings": "cookies", "loaves". */
  servingsLabel?: string
  prepMinutes?: number
  cookMinutes?: number
  totalMinutes?: number
  ingredients: ParsedIngredient[]
  steps: ParsedStep[]
  sourceUrl?: string
  /** the full recipe's own web page when the source (a video, a scan) points to one: see Recipe.originalUrl */
  originalUrl?: string
  image?: string
  /** Other pictures of the dish, best first: tried in turn when `image` won't download. */
  images?: string[]
  tags?: string[]
  nutrition?: Nutrition
  cuisine?: string
  course?: Course
  author?: string
  sourceName?: string
  /** A word for the person importing, shown once and not saved ("Read from what's said in the video..."). */
  note?: string
}

// ---------------------------------------------------------------------------
// Line classification
// ---------------------------------------------------------------------------

type Section = 'ingredients' | 'steps' | 'notes' | 'nutrition'

const HEADINGS: [Section, RegExp][] = [
  ['ingredients', /^(?:the\s+)?(?:ingredients?(?:\s+list)?|ingredient\s+list|what\s+you(?:['’]ll|\s+will)?\s+need|you(?:['’]ll|\s+will)\s+need|shopping\s+list|grocery\s+list|zutaten|ingrédients|ingredientes|ingredienti)\b/i],
  ['steps', /^(?:instructions?|directions?|method|steps?|preparation|prep(?:aration)?\s+steps|how\s+to\s+(?:make|prepare|cook)(?:\s+(?:it|this|them))?|how\s+to|procedure|cooking\s+(?:instructions|directions|steps)|recipe\s+(?:steps|instructions|method)|let['’]?s\s+(?:cook|make\s+it|get\s+cooking)|making\s+it|the\s+method|zubereitung|préparation|preparación|procedimento)\b/i],
  ['nutrition', /^(?:nutrition(?:al)?(?:\s+(?:facts|information|info|per\s+serving))?|nutrition\s+label)\b/i],
  ['notes', /^(?:notes?|recipe\s+notes?|chef['’]?s\s+notes?|cook['’]?s\s+notes?|tips?(?:\s+(?:&|and)\s+(?:tricks|notes))?|storage(?:\s+(?:instructions|tips|notes))?|to\s+store|how\s+to\s+store|make[\s-]ahead(?:\s+(?:tips|instructions))?|equipment|serving\s+suggestions?|variations?|substitutions?|faqs?|frequently\s+asked\s+questions|video|leftovers|reheating|did\s+you\s+make)\b/i],
]

interface Heading {
  section: Section
  /** Text after "Ingredients:" on the same line. */
  inline: string
  /** "Ingredients for the cake" -> "For the cake". */
  group: string | null
  /** "(serves 4)" in the heading. */
  meta: string | null
}

function readHeading(clean: string): Heading | null {
  for (const [section, re] of HEADINGS) {
    const m = re.exec(clean)
    if (!m) continue
    const rest = clean.slice(m[0].length)
    if (!rest.trim()) return { section, inline: '', group: null, meta: null }
    const colon = /^\s*[:\-–—]\s*(.*)$/.exec(rest)
    if (colon) {
      // "Note: use fresh basil" is a remark, not a section.
      if ((section === 'notes' || section === 'nutrition') && colon[1].trim()) return null
      return { section, inline: colon[1].trim(), group: null, meta: null }
    }
    const paren = /^\s*\(([^)]*)\)\s*:?\s*$/.exec(rest)
    if (paren) return { section, inline: '', group: null, meta: paren[1] }
    const forWhat = /^\s+for\s+(.+?)\s*:?\s*$/i.exec(rest)
    if (forWhat && section !== 'notes') {
      if (/^\d/.test(forWhat[1])) return { section, inline: '', group: null, meta: forWhat[1] }
      const g = forWhat[1].replace(/^the\s+/i, '')
      return { section, inline: '', group: `For the ${g}`, meta: null }
    }
    return null
  }
  return null
}

const JUNK: RegExp[] = [
  /^(?:jump|skip)\s+to\s+(?:the\s+)?(?:recipe|video|content|instructions)/i,
  /^(?:print|pin|save|rate|share|email|review|tweet)(?:\s+(?:this|the))?(?:\s+recipe)?\s*!?$/i,
  /^(?:print\s+recipe|pin\s+recipe|save\s+recipe|rate\s+(?:this\s+)?recipe|leave\s+a\s+(?:comment|review|rating)|did\s+you\s+make\s+this|tried\s+this\s+recipe)/i,
  /^\d+(?:\.\d+)?\s*(?:from|stars?\s+from)\s+\d+\s+(?:votes?|reviews?|ratings?)$/i,
  /^[\d.]*\s*(?:stars?)?\s*\(?\d+\s+(?:votes?|reviews?|ratings?)\)?$/i,
  /^[★☆⭐✩✪✫✬✭✮✯✰\s]+$/u,
  /^(?:cook\s+mode|prevent\s+(?:your\s+)?screen\s+from\s+(?:going\s+dark|turning\s+off))/i,
  /^(?:advertisement|sponsored|ad)$/i,
  /^(?:full\s+|the\s+)?recipe(?:\s+(?:below|here|card|in\s+(?:the\s+)?comments?))?\s*[:!.]*$/i,
  /\blink\s+in\s+(?:my\s+|our\s+)?bio\b/i,
  /^(?:follow|subscribe|like|comment|share|save|tag|dm|turn\s+on)\b.*\b(?:for\s+more|recipes?|friend|below|later|notifications?|this|it|post)\b/i,
  /^save\s+(?:this|for\s+later|it)/i,
  /^(?:watch|click|tap)\b.*\b(?:video|here|link)\b/i,
  /^(?:facebook|twitter|pinterest|instagram|tiktok|youtube|whatsapp|email|yummly|flipboard|reddit|x)$/i,
  /^(?:us\s+customary|metric)(?:\s*(?:us\s+customary|metric))*$/i,
  /^(?:\d+\s*x\s*)+$/i,
  /^(?:scale|units?|servings?|yield)\s*:?$/i,
  /^(?:@[\w.]+\s*)+$/,
  /^(?:shop|buy)\s+(?:the|this|my)\b/i,
  /^(?:author|course|cuisine|keyword|keywords|category|diet)$/i,
  /^(?:homepage|home|menu|search|log\s*in|sign\s*up|newsletter|about|contact)$/i,
  /^(?:as\s+an\s+amazon\s+associate|this\s+post\s+(?:may\s+)?contains?\s+affiliate)/i,
]

function isJunk(clean: string): boolean {
  return JUNK.some((re) => re.test(clean))
}

/** "1.", "1)", "Step 1:", "(1)", "1️⃣", "#1" at the start of a line. */
const STEP_NUMBER = /^\s*(?:step\s*\d{1,2}\s*[:.)\-–]?|\d{1,2}\s*[.):](?!\d)|\d{1,2}\s+[-–]\s+(?=[A-Za-z])|\(\d{1,2}\)|\d{1,2}\ufe0f?\u20e3|#\d{1,2}\b[.:)]?)\s*/i
/** A line that is nothing but a step number ("Step 1", "2.", "3️⃣"). */
const STEP_MARKER = /^\s*(?:step\s*\d{1,2}|\d{1,2}\s*[.):]?|\(\d{1,2}\)|\d{1,2}\ufe0f?\u20e3)\s*[:.\-–]?\s*$/i
const BULLET_START = /^\s*(?:[-–—•*·▪●◦‣⁃○■□▢☐➤►▶→✓✔]|\p{Extended_Pictographic})/u

const COOKING_VERB =
  /^(?:preheat|heat|warm|mix|stir|whisk|beat|combine|add|place|put|pour|bake|roast|grill|fry|saut[eé]|sear|brown|boil|simmer|bring|cook|chop|slice|dice|mince|cut|peel|season|serve|garnish|top|sprinkle|drizzle|transfer|remove|let|allow|cover|blend|process|pur[eé]e|fold|knead|roll|shape|form|spread|layer|arrange|toss|drain|rinse|melt|cream|line|grease|spray|set|refrigerate|chill|freeze|marinate|reduce|return|repeat|divide|flip|turn|meanwhile|once|when|while|using|start|make|prepare|finish|enjoy|store|lower|increase|scoop|pipe|dust|brush|wrap|squeeze|zest|grate|shred|mash|crush|toast|steam|poach|braise|stew|broil|microwave|soak|strain|sift|measure|taste|adjust|check|insert|stuff|fill|assemble|decorate|cool|rest|wait|keep|discard|reserve|whip|pulse|deglaze|scrape|swirl|pat|dry|coat|dredge|dip|smash|press|in\s+a|in\s+the|on\s+a|after|then|next|finally|first)\b/i

const FRACTION_START = /^[\d½⅓⅔¼¾⅛⅜⅝⅞]/

function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length
}

function isNumbered(raw: string): boolean {
  return STEP_NUMBER.test(raw) && !/^\s*\d+[.,]\d/.test(raw)
}

function stripStepNumber(s: string): string {
  return s.replace(STEP_NUMBER, '').trim()
}

/** Does the line read like an ingredient ("2 cups flour", "Salt to taste", "Flour: 200g")? */
function looksLikeIngredient(clean: string): boolean {
  const s = clean
  if (s.length > 140) return false
  const words = wordCount(s)
  const q = parseQuantity(s)
  if (q && q.value > 0) {
    const rest = s.slice(q.length)
    if (/^\s*-?\s*(?:minutes?|mins?|hours?|hrs?|seconds?|secs?|days?|degrees?|°)/i.test(rest)) return false
    if (matchUnit(rest.replace(/^\s*-/, '')) || /^\s*[x×(]/.test(rest)) return true
    if (FRACTION_START.test(s)) return words <= 12 && !(/[.!?]$/.test(s) && words > 6)
    return words <= 5
  }
  if (/^(?:pinch|dash|handful|splash|knob|sprig|bunch)\b/i.test(s)) return true
  if (words <= 8 && /\b(?:to\s+taste|for\s+(?:garnish|serving|frying|greasing|dusting)|as\s+needed|\(optional\)|optional)\b/i.test(s)) return true
  if (words <= 8 && /(?:\d|[½¼¾⅓⅔])\s*(?:g|kg|ml|l|oz|lbs?|cups?|tbsp|tsp|grams?)\.?\)?$/i.test(s)) return true
  if (/^[^:]{1,40}:\s*(?:\d|[½¼¾⅓⅔])/.test(s) && words <= 8) return true
  return false
}

/** Does the line read like an instruction? */
function looksLikeStep(raw: string, clean: string): boolean {
  if (isNumbered(raw)) return true
  const words = wordCount(clean)
  if (words >= 10) return true
  if (words >= 5 && /[.!]$/.test(clean)) return true
  return words >= 2 && COOKING_VERB.test(clean)
}

// ---------------------------------------------------------------------------
// Metadata lines
// ---------------------------------------------------------------------------

interface Meta {
  servings?: number
  servingsLabel?: string
  prep?: number
  cook?: number
  total?: number
  cuisine?: string
  course?: Course
  tags?: string[]
  author?: string
  sourceName?: string
  calories?: number
}

const TIME_LABEL = String.raw`(prep(?:aration)?|cook(?:ing)?|bak(?:e|ing)|total|active|hands[- ]on|inactive|chill(?:ing)?|rest(?:ing)?|marinat(?:e|ing)|proof(?:ing)?|ris(?:e|ing)|freez(?:e|ing)|set(?:ting)?)`
const TIME_COLON = new RegExp(String.raw`^${TIME_LABEL}(?:\s+time)?\s*[:\-–]\s*(.+)$`, 'i')
const TIME_WORD = new RegExp(String.raw`^${TIME_LABEL}\s+time\s+(.+)$`, 'i')
const READY_IN = /^(?:ready\s+in|total\s+time|time)\s*:?\s*(.+)$/i
const SERVINGS_RE = /^(?:serves|servings?|serving\s+size|portions?|yields?|makes|feeds)\b\s*[:\-–]?\s*(.+)$/i
const SERVINGS_SUFFIX = /^(\d+(?:\s*(?:-|–|to)\s*\d+)?)\s+(servings?|portions?|people|persons)$/i
const FOR_PEOPLE = /^for\s+(\d+)\s+(?:people|persons|servings|portions)$/i
const LABELLED = /^(course|category|cuisine|keywords?|tags|author|recipe\s+by|diet)\s*:\s*(.+)$|^(course|cuisine|keywords?)\s+([\p{L}][\p{L}\s,&-]{1,60})$/iu
const CREDIT = /^(?:recipe\s+)?(?:by|from|credit|credits|via|source|adapted\s+from|inspired\s+by|original\s+recipe)\s*[:\-–]?\s*(@[\w.]+|[^@].{0,60})$/i
const CALORIES = /^(?:calories|energy|kcal)\s*:?\s*(\d+(?:\.\d+)?)\s*(?:kcal|cal|calories)?\b.*$|^(\d+(?:\.\d+)?)\s*(?:kcal|calories)(?:\s+per\s+serving)?$/i

function readMetaSegment(seg: string, meta: Meta): boolean {
  let m: RegExpExecArray | null
  const time = (label: string, value: string): boolean => {
    const minutes = parseHumanDuration(value)
    if (minutes == null) return false
    const l = label.toLowerCase()
    if (l.startsWith('prep') || l.startsWith('active') || l.startsWith('hands')) meta.prep ??= minutes
    else if (l.startsWith('cook') || l.startsWith('bak')) meta.cook = (meta.cook ?? 0) + minutes
    else if (l.startsWith('total') || l.startsWith('ready') || l === 'time') meta.total ??= minutes
    return true
  }
  if ((m = TIME_COLON.exec(seg)) || (m = TIME_WORD.exec(seg))) return time(m[1], m[2])
  if ((m = READY_IN.exec(seg))) return time('total', m[1])
  if ((m = SERVINGS_RE.exec(seg)) || (m = FOR_PEOPLE.exec(seg))) {
    const s = parseServings(m[1])
    if (!s.servings) return false
    meta.servings ??= s.servings
    if (s.label) meta.servingsLabel ??= s.label
    return true
  }
  if ((m = SERVINGS_SUFFIX.exec(seg))) {
    meta.servings ??= parseServings(m[1]).servings
    return true
  }
  if ((m = CALORIES.exec(seg))) {
    meta.calories ??= parseFloat(m[1] ?? m[2])
    return true
  }
  if ((m = LABELLED.exec(seg))) {
    const label = (m[1] ?? m[3]).toLowerCase()
    const value = (m[2] ?? m[4]).trim()
    if (label === 'cuisine') meta.cuisine ??= value.split(/[,;]/)[0].trim()
    else if (label === 'course' || label === 'category') {
      meta.course ??= courseFrom([value])
      meta.tags = [...(meta.tags ?? []), ...toTags(value)]
    } else if (label.startsWith('keyword') || label === 'tags' || label === 'diet') meta.tags = [...(meta.tags ?? []), ...toTags(value)]
    else if (value.startsWith('@')) meta.sourceName ??= value.split(/\s/)[0]
    else meta.author ??= value
    return true
  }
  if ((m = CREDIT.exec(seg)) && wordCount(m[1]) <= 6 && !/[.!?]$/.test(m[1])) {
    const v = m[1].trim()
    if (v.startsWith('@')) meta.sourceName ??= v
    else if (/^(?:recipe\s+)?by\b/i.test(seg)) meta.author ??= v
    else meta.sourceName ??= v
    return true
  }
  return false
}

/** Parse a line made only of metadata ("Prep: 10 min | Cook: 20 min | Serves 4"). */
function readMetaLine(clean: string): Meta | null {
  if (clean.length > 160) return null
  const segments = clean
    .split(/\s*(?:\||•|·|;|\t|\s{3,}|,\s+(?=(?:prep|cook|total|bake|serves|servings|yield|makes)\b))\s*|\s+(?=(?:prep|cook|total|bake|baking|chill|resting?)(?:\s+time)?\s*:|(?:serves|servings|yield|makes)\s*:?\s*\d)/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!segments.length) return null
  const meta: Meta = {}
  for (const seg of segments) if (!readMetaSegment(seg, meta)) return null
  return meta
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

interface Entry {
  /** Trimmed original line. */
  raw: string
  /** Bullets, emoji and markdown stripped. */
  clean: string
  blankBefore: boolean
  /** Text that followed a heading on the same line ("Ingredients: flour, sugar, eggs"). */
  inline?: boolean
}

interface Region {
  section: Section | 'intro'
  entries: Entry[]
  group: string | null
}

const EMOJI_SPLIT = /\s*(?:\p{Extended_Pictographic}|\ufe0f|\u200d)+\s*/u

function titleFrom(clean: string): { title: string; rest: string } | null {
  let t = clean
  // "Creamy Pasta 🍝 Ready in 20 minutes!" -> title before the emoji.
  const parts = t.split(EMOJI_SPLIT).map((p) => p.trim()).filter(Boolean)
  let rest = ''
  if (parts.length > 1 && wordCount(parts[0]) >= 2) {
    t = parts[0]
    rest = parts.slice(1).join(' ')
  } else {
    t = collapseSpaces(removeEmoji(t))
  }
  t = t.replace(/^(?:recipe|title)\s*[:\-–]\s*/i, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim()
  if (!t || /https?:|www\./i.test(t)) return null
  if (wordCount(t) > 14 || t.length > 90) {
    const first = /^(.{3,80}?[.!?])\s+(.+)$/.exec(t)
    if (!first || wordCount(first[1]) > 12) return null
    rest = collapseSpaces(`${first[2]} ${rest}`)
    t = first[1]
  }
  t = t.replace(/[.!:;,\s]+$/, '')
  if (!t) return null
  return { title: fixShouting(t), rest }
}

/** "2 cups flour, 1 cup sugar, 2 eggs" on one line; "Ingredients: flour, sugar, eggs" after a heading. */
function splitInlineList(text: string, inline: boolean): string[] {
  const parts = text.split(/\s*,\s*(?![^(]*\))/).map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return [text]
  const amountFirst = (p: string) => FRACTION_START.test(stripDecorations(p)) || /^(?:a|an|one|two|three|four|five|six)\s/i.test(p)
  if (parts.every(amountFirst) && parts.every((p) => wordCount(p) <= 8)) return parts
  if (inline && parts.length >= 3 && parts.every((p) => wordCount(p) <= 5)) return parts
  return [text]
}

/** Split "1. Mix 2. Bake 3. Serve" written on one line. */
function splitInlineNumbered(text: string): string[] {
  const re = /(?:^|\s)(\d{1,2})[.)]\s+(?=\S)/g
  const marks: { index: number; n: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) marks.push({ index: m.index, n: parseInt(m[1], 10) })
  const seq = marks.filter((mk, i) => i === 0 || mk.n === marks[i - 1].n + 1)
  if (seq.length < 2 || seq.length !== marks.length) return [text]
  const out: string[] = []
  for (let i = 0; i < seq.length; i++) {
    const piece = text.slice(seq[i].index, i + 1 < seq.length ? seq[i + 1].index : undefined).trim()
    out.push(stripStepNumber(piece))
  }
  if (seq[0].index > 0) out.unshift(text.slice(0, seq[0].index).trim())
  return out.filter(Boolean)
}

/** Split one long paragraph of instructions into sentences. */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function cleanStepText(s: string): string {
  return collapseSpaces(removeEmoji(stripStepNumber(stripDecorations(s))))
}

function buildSteps(entries: Entry[], startGroup: string | null, allowAllCaps: boolean): ParsedStep[] {
  const steps: ParsedStep[] = []
  let group = startGroup
  let forceNew = true
  const items = entries
  const numbered = items.filter((e) => isNumbered(e.raw) && !STEP_MARKER.test(e.raw)).length
  const markers = items.filter((e) => STEP_MARKER.test(e.raw)).length
  const textLines = items.filter((e) => !STEP_MARKER.test(e.raw))
  const punctuated = textLines.filter((e) => /[.!?)]["”']?$/.test(e.clean)).length
  const usesPunctuation = textLines.length > 0 && punctuated / textLines.length >= 0.5
  const itemStarts = numbered + markers >= 2

  for (const e of items) {
    if (STEP_MARKER.test(e.raw)) {
      forceNew = true
      continue
    }
    const header = !isNumbered(e.raw) ? isSectionHeader(e.raw, { allowAllCaps }) : null
    if (header && wordCount(header) <= 7) {
      group = header
      forceNew = true
      continue
    }
    const text = cleanStepText(e.raw)
    if (!text) continue
    const prev = steps[steps.length - 1]
    const startsItem = isNumbered(e.raw) || BULLET_START.test(e.raw)
    let join = false
    if (prev && !forceNew && !startsItem) {
      if (itemStarts) join = true
      else if (!e.blankBefore && /[,;:(\-–—]$|\b(?:and|or|the|a|an|to|of|with|until|into|in|on|for)$/i.test(prev.text)) join = true
      else if (!e.blankBefore && usesPunctuation && !/[.!?)]["”']?$/.test(prev.text)) join = true
    }
    if (join && prev) prev.text = `${prev.text} ${text}`
    else steps.push({ text, group })
    forceNew = false
  }

  // Captions often cram everything into one paragraph.
  const out: ParsedStep[] = []
  for (const s of steps) {
    const numberedParts = splitInlineNumbered(s.text)
    if (numberedParts.length > 1) {
      for (const p of numberedParts) out.push({ text: p, group: s.group })
      continue
    }
    out.push(s)
  }
  if (out.length === 1 && out[0].text.length > 200) {
    const sentences = splitSentences(out[0].text)
    if (sentences.length >= 3) return sentences.map((text) => ({ text, group: out[0].group }))
  }
  return out
}

function buildIngredients(entries: Entry[], startGroup: string | null, allowAllCaps: boolean): ParsedIngredient[] {
  const out: ParsedIngredient[] = []
  let group = startGroup
  const lines: { raw: string; group: string | null }[] = []
  for (const e of entries) {
    const header = isSectionHeader(e.raw, { allowAllCaps })
    if (header && !looksLikeIngredient(e.clean)) {
      group = header
      continue
    }
    const prev = lines[lines.length - 1]
    // Hard-wrapped line: "2 cups flour,\n  sifted"
    if (prev && prev.group === group && !FRACTION_START.test(e.clean) && !BULLET_START.test(e.raw) && /^[a-z(]/.test(e.clean) && /[,(]$|\b(?:and|or|of|plus)$/i.test(prev.raw)) {
      prev.raw = `${prev.raw} ${e.clean}`
      continue
    }
    for (const part of splitInlineList(e.raw, !!e.inline)) lines.push({ raw: part, group })
  }
  for (const l of lines) {
    const ing = parseIngredient(collapseSpaces(removeEmoji(l.raw)) || l.raw, l.group)
    ing.raw = l.raw
    if (ing.name || ing.quantity != null) out.push(ing)
  }
  return out
}

function applyMeta(out: ParsedRecipe, meta: Meta): void {
  if (meta.servings != null) out.servings ??= meta.servings
  if (meta.servingsLabel) out.servingsLabel ??= meta.servingsLabel
  if (meta.prep != null) out.prepMinutes ??= meta.prep
  if (meta.cook != null) out.cookMinutes ??= meta.cook
  if (meta.total != null) out.totalMinutes ??= meta.total
  if (meta.cuisine) out.cuisine ??= meta.cuisine
  if (meta.course) out.course ??= meta.course
  if (meta.author) out.author ??= meta.author
  if (meta.sourceName) out.sourceName ??= meta.sourceName
  if (meta.tags?.length) out.tags = [...new Set([...(out.tags ?? []), ...meta.tags])]
  if (meta.calories != null) out.nutrition = { ...out.nutrition, calories: out.nutrition?.calories ?? meta.calories }
}

function readNutrition(entries: Entry[], out: ParsedRecipe): void {
  const n: Nutrition = { ...out.nutrition }
  for (const e of entries) {
    for (const seg of e.clean.split(/\s*(?:\||•|·|;|,)\s*/)) {
      const m = /^([A-Za-z][A-Za-z ]{1,30}?)\s*:?\s*(\d+(?:[.,]\d+)?\s*(?:kcal|kj|mg|g|cal)?)\b/.exec(seg.trim())
      if (!m) continue
      const key = nutrientKey(m[1])
      if (!key || n[key] != null) continue
      const v = nutrientValue(key, m[2])
      if (v != null) n[key] = v
    }
  }
  if (Object.keys(n).length) out.nutrition = n
}

function normalizeInput(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2028\u2029]/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\u200c\u2060\ufeff]/g, '')
    .replace(/\t/g, '  ')
}

/**
 * Parse free-form recipe text.
 *
 * Finds the title (first meaningful line), "Ingredients" and
 * "Instructions / Directions / Method / Steps / Preparation" sections (any case,
 * with or without colons, emoji or markdown), sub-headings ("For the sauce:"),
 * servings ("Serves 4", "Yield: 12 cookies", "Makes 2 loaves"), times
 * ("Prep time: 15 mins", "Cook: 1 hr", "Ready in 30 minutes"), cuisine /
 * course / keywords, credits ("Recipe by @someone"), calories and a nutrition
 * block, hashtags (-> tags) and URLs (-> sourceUrl / image).
 *
 * Without headings, lines that start with an amount are ingredients and
 * numbered lines, sentences and lines starting with a cooking verb are steps.
 * Step numbers are stripped and hard-wrapped lines are joined. When a page
 * repeats its ingredient list (blog story + recipe card), the most complete
 * copy wins.
 */
export function parseRecipeText(input: string): ParsedRecipe {
  const out: ParsedRecipe = { ingredients: [], steps: [] }
  let text = normalizeInput(input ?? '')

  // Hashtags -> tags.
  const tags: string[] = []
  text = text.replace(/(^|[\s(.,;!?])#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu, (_, pre: string, tag: string) => {
    const t = tag.toLowerCase()
    if (!tags.includes(t)) tags.push(t)
    return pre
  })
  if (tags.length) out.tags = tags

  // URLs -> sourceUrl / image.
  text = text.replace(/https?:\/\/[^\s<>"')\]]+/g, (url) => {
    const clean = url.replace(/[.,;:!?]+$/, '')
    if (/\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i.test(clean)) out.image ??= clean
    else out.sourceUrl ??= clean
    return ' '
  })
  // Web addresses printed without https:// ("Find it at www.myblog.com/pie", "myblog.com/recipes/pie").
  text = text.replace(PRINTED_URL, (_whole: string, lead: string, addr: string) => {
    const clean = addr.replace(/[.,;:!?]+$/, '')
    out.sourceUrl ??= 'https://' + clean
    return lead + ' '
  })

  const caps = text.replace(/[^\p{L}]/gu, '')
  const allowAllCaps = caps.length === 0 || caps.replace(/\P{Lu}/gu, '').length / caps.length < 0.6

  // Pass 1: lines, metadata and junk.
  const entries: Entry[] = []
  let blank = false
  for (const line of text.split('\n')) {
    const raw = line.trim()
    const clean = stripDecorations(raw)
    if (!clean || /^[\p{P}\p{S}\s]+$/u.test(clean)) {
      blank = true
      continue
    }
    if (isJunk(clean) || /^(?:source|link|url)\s*:?\s*$/i.test(clean)) continue
    const meta = readMetaLine(clean)
    if (meta) {
      applyMeta(out, meta)
      continue
    }
    entries.push({ raw, clean, blankBefore: blank })
    blank = false
  }

  // Pass 2: title.
  let start = 0
  const description: string[] = []
  for (let i = 0; i < Math.min(entries.length, 3); i++) {
    const e = entries[i]
    if (readHeading(e.clean) || isNumbered(e.raw) || looksLikeIngredient(e.clean)) break
    if (isSectionHeader(e.raw, { allowAllCaps: false }) && i > 0) break
    const t = titleFrom(e.clean)
    if (!t) continue
    out.title = t.title
    description.push(...entries.slice(0, i).map((x) => x.clean))
    if (t.rest) description.push(t.rest)
    start = i + 1
    break
  }

  // Pass 3: regions split at main headings.
  const regions: Region[] = [{ section: 'intro', entries: [], group: null }]
  for (const e of entries.slice(start)) {
    // "Note: any tea works" inside a list is a remark, not a section or an ingredient.
    if (/^(?:notes?|tips?|hint|psst)\s*[:\-–]\s*\S/i.test(e.clean)) continue
    const h = readHeading(e.clean)
    if (h) {
      if (h.meta) {
        const meta = readMetaLine(h.meta) ?? (parseServings(h.meta).servings ? { servings: parseServings(h.meta).servings } : null)
        if (meta) applyMeta(out, meta)
      }
      const region: Region = { section: h.section, entries: [], group: h.group }
      regions.push(region)
      if (h.inline) region.entries.push({ raw: h.inline, clean: stripDecorations(h.inline), blankBefore: false, inline: true })
      continue
    }
    regions[regions.length - 1].entries.push(e)
  }

  const intro = regions[0]
  let ingRegions = regions.filter((r) => r.section === 'ingredients')
  let stepRegions = regions.filter((r) => r.section === 'steps')
  for (const r of regions) if (r.section === 'nutrition') readNutrition(r.entries, out)

  // Repeated sections (blog body + recipe card): keep the most complete one.
  if (ingRegions.length > 1 && !ingRegions.some((r) => r.group)) {
    const score = (r: Region) => r.entries.filter((e) => looksLikeIngredient(e.clean)).length
    const best = ingRegions.reduce((a, b) => (score(b) >= score(a) ? b : a))
    ingRegions = [best]
    const afterBest = stepRegions.filter((r) => regions.indexOf(r) > regions.indexOf(best))
    if (afterBest.length) stepRegions = [afterBest[0]]
  }
  if (stepRegions.length > 1 && !stepRegions.some((r) => r.group)) {
    const afterIng = ingRegions.length ? stepRegions.filter((r) => regions.indexOf(r) > regions.indexOf(ingRegions[0])) : []
    stepRegions = [afterIng[0] ?? stepRegions.reduce((a, b) => (b.entries.length >= a.entries.length ? b : a))]
  }

  const ingEntries: { entries: Entry[]; group: string | null }[] = []
  const stepEntries: { entries: Entry[]; group: string | null }[] = []

  if (ingRegions.length || stepRegions.length) {
    // Intro: description, plus ingredients when there was no ingredient heading.
    const introDesc: Entry[] = []
    const introIngs: Entry[] = []
    for (const e of intro.entries) {
      if (!ingRegions.length && (looksLikeIngredient(e.clean) || (introIngs.length > 0 && wordCount(e.clean) <= 4 && !/[.!?]$/.test(e.clean)))) introIngs.push(e)
      else if (!introIngs.length) introDesc.push(e)
    }
    description.push(...introDesc.map((e) => e.clean))
    if (introIngs.length) ingEntries.push({ entries: introIngs, group: null })

    for (const r of ingRegions) {
      const keep: Entry[] = []
      const spill: Entry[] = []
      for (const e of r.entries) {
        if (spill.length) {
          spill.push(e)
          continue
        }
        const stepLike =
          !looksLikeIngredient(e.clean) &&
          !isSectionHeader(e.raw, { allowAllCaps }) &&
          looksLikeStep(e.raw, e.clean) &&
          (isNumbered(e.raw) || wordCount(e.clean) >= 8 || (e.blankBefore && keep.length > 0 && COOKING_VERB.test(e.clean)))
        if (stepLike && !stepRegions.length) spill.push(e)
        else if (stepLike && wordCount(e.clean) >= 10) continue // prose inside the list
        else keep.push(e)
      }
      ingEntries.push({ entries: keep, group: r.group })
      if (spill.length) stepEntries.push({ entries: spill, group: null })
    }
    for (const r of stepRegions) stepEntries.push({ entries: r.entries, group: r.group })
  } else {
    // No headings: classify line by line.
    let mode: 'desc' | 'ing' | 'step' = 'desc'
    let pendingHeader: Entry[] = []
    const ings: Entry[] = []
    const steps: Entry[] = []
    for (const e of intro.entries) {
      if (isSectionHeader(e.raw, { allowAllCaps }) && !looksLikeIngredient(e.clean) && !isNumbered(e.raw)) {
        pendingHeader.push(e)
        continue
      }
      const ingLike = looksLikeIngredient(isNumbered(e.raw) ? stripStepNumber(e.clean) : e.clean) && !(isNumbered(e.raw) && !FRACTION_START.test(stripStepNumber(e.clean)))
      const stepLike = looksLikeStep(e.raw, e.clean)
      let kind: 'desc' | 'ing' | 'step'
      if (ingLike && !(mode === 'step' && wordCount(e.clean) > 8)) kind = 'ing'
      else if (stepLike) kind = 'step'
      else if (mode === 'desc') kind = 'desc'
      else if (mode === 'ing' && wordCount(e.clean) <= 5 && !/[.!?]$/.test(e.clean)) kind = 'ing'
      else kind = mode === 'ing' ? 'step' : mode
      if (kind === 'desc' && (ings.length || steps.length)) kind = 'step'
      const target = kind === 'ing' ? ings : kind === 'step' ? steps : null
      if (target) target.push(...pendingHeader)
      pendingHeader = []
      if (target) target.push(e)
      else description.push(e.clean)
      mode = kind
    }
    if (ings.length) ingEntries.push({ entries: ings, group: null })
    if (steps.length) stepEntries.push({ entries: steps, group: null })
  }

  for (const block of ingEntries) out.ingredients.push(...buildIngredients(block.entries, block.group, allowAllCaps))
  for (const block of stepEntries) out.steps.push(...buildSteps(block.entries, block.group, allowAllCaps))

  // Description: a few lines of intro, without leftovers like "Ready in 20 minutes".
  const desc: string[] = []
  let length = 0
  for (const d of description) {
    const line = collapseSpaces(removeEmoji(d))
    if (!line) continue
    const ready = /\bready\s+in\s+(.{1,30}?)(?:[.!,]|$)/i.exec(line)
    if (ready && out.totalMinutes == null) {
      const mins = parseHumanDuration(ready[1])
      if (mins != null) out.totalMinutes = mins
    }
    if (length > 600 || desc.length >= 4) break
    desc.push(line)
    length += line.length
  }
  if (desc.length) out.description = desc.join('\n')

  if (out.totalMinutes == null && out.prepMinutes != null && out.cookMinutes != null) out.totalMinutes = out.prepMinutes + out.cookMinutes
  return out
}
