// What to search YouTube for, for one recipe: the recipe's own video when it came from YouTube; otherwise the dish by
// its title, with the creator when it's someone who makes videos, "how to make" variants, and the cuisine or main
// ingredient when the title doesn't say it. Also the simpler searches offered when nothing matches.
import type { Recipe } from '../../types'
import { youtubeId } from '../social'
import { PROTEINS } from '../discover/query'
import { words } from '../discover/text'
import type { Video } from './types'

type RecipeLike = Pick<Recipe, 'title' | 'cuisine' | 'sourceUrl' | 'originalUrl' | 'sourceName' | 'author' | 'ingredients'>

/** The recipe's own video: its source (or original page) is a YouTube link. */
export function sourceVideo(r: Pick<Recipe, 'title' | 'sourceUrl' | 'originalUrl' | 'sourceName' | 'author'>): Video | null {
  for (const url of [r.sourceUrl, r.originalUrl]) {
    const id = url ? youtubeId(url) : null
    if (id) return { id, title: r.title, channel: r.sourceName || r.author || undefined }
  }
  return null
}

/** Words in front of a dish name that say how it is, not what it is: "The Best Easy Creamy ..." */
const DESCRIPTORS = new Set(
  (
    'the a an my our best easy easiest simple quick quickest perfect homemade ultimate classic authentic traditional healthy ' +
    'creamy crispy crunchy cheesy spicy sticky juicy tender fluffy moist chewy rich hearty cozy cosy light skinny lazy famous ' +
    'favorite favourite grandmas grandma mom moms nanas copycat restaurant style weeknight one pot pan sheet minute minutes ' +
    'ingredient ingredients 5 10 15 20 25 30 45 60 delicious amazing incredible super really very new old fashioned'
  ).split(' '),
)

/** The dish without the extras: "The Best Creamy Tuscan Chicken (One Pan)" -> "Tuscan Chicken". */
export function dishName(title: string): string {
  let t = title
    .replace(/\s*[([{][^)\]}]*[)\]}]\s*/g, ' ')
    .replace(/\s*[|:–—-]\s+.*$/, '')
    .replace(/\b(?:recipe|recipes)\b/gi, ' ')
    .replace(/[’']s\b/g, 's')
    .replace(/\s+/g, ' ')
    .trim()
  // "Chicken Thighs with Garlic Butter Sauce" -> "Chicken Thighs" (only when what's left still names a dish)
  const withSplit = /^(.{4,}?)\s+(?:with|in|and|&|on|over)\s+.{3,}$/i.exec(t)
  const head = withSplit?.[1]
  const tokens = t.split(' ')
  let i = 0
  while (i < tokens.length - 1 && DESCRIPTORS.has(tokens[i].toLowerCase().replace(/[^a-z0-9]/g, ''))) i++
  t = tokens.slice(i).join(' ')
  if (head) {
    const ht = head.split(' ')
    let j = 0
    while (j < ht.length - 1 && DESCRIPTORS.has(ht[j].toLowerCase().replace(/[^a-z0-9]/g, ''))) j++
    const core = ht.slice(j).join(' ')
    if (core.split(' ').length >= 2 || /^(?:tacos|curry|soup|stew|chili|pasta|risotto|salad|bread|cake|pie|tart)$/i.test(core)) return core
  }
  return t
}

/**
 * Cooking channels and sites that make videos of their own recipes, as YouTube names them. A recipe from one of
 * these ("Serious Eats", "joshuaweissman.com", "@preppykitchen") is searched with the name: likely the very video.
 */
export const CREATORS: { name: string; match: RegExp }[] = [
  { name: 'Joshua Weissman', match: /joshua\s*weissman/ },
  { name: 'Babish Culinary Universe', match: /babish/ },
  { name: 'Kenji Lopez-Alt', match: /kenji|lopez[- ]?alt/ },
  { name: 'Serious Eats', match: /serious\s*eats/ },
  { name: 'Bon Appetit', match: /bon\s*app[eé]tit/ },
  { name: 'NYT Cooking', match: /nyt\s*cooking|cooking\.nytimes/ },
  { name: 'Tasty', match: /^tasty$|tasty\.co\b|buzzfeed\s*tasty/ },
  { name: 'Gordon Ramsay', match: /gordon\s*ramsay/ },
  { name: 'Jamie Oliver', match: /jamie\s*oliver/ },
  { name: 'Preppy Kitchen', match: /preppy\s*kitchen/ },
  { name: 'Sally’s Baking Addiction', match: /sally'?s\s*baking|sallysbakingaddiction/ },
  { name: 'RecipeTin Eats', match: /recipe\s*tin\s*eats|recipetineats/ },
  { name: 'Food Wishes', match: /food\s*wishes|chef\s*john/ },
  { name: 'Allrecipes', match: /allrecipes/ },
  { name: 'Maangchi', match: /maangchi/ },
  { name: 'Pailin’s Kitchen', match: /pailin|hot\s*thai\s*kitchen/ },
  { name: 'Chinese Cooking Demystified', match: /chinese\s*cooking\s*demystified/ },
  { name: 'Ethan Chlebowski', match: /chlebowski/ },
  { name: 'Adam Ragusea', match: /ragusea/ },
  { name: 'Andy Cooks', match: /andy\s*cooks/ },
  { name: 'Brian Lagerstrom', match: /lagerstrom/ },
  { name: 'Natasha’s Kitchen', match: /natasha'?s\s*kitchen|natashaskitchen/ },
  { name: 'Cafe Delites', match: /cafe\s*delites/ },
  { name: 'Downshiftology', match: /downshiftology/ },
  { name: 'Minimalist Baker', match: /minimalist\s*baker/ },
  { name: 'Half Baked Harvest', match: /half\s*baked\s*harvest/ },
  { name: 'Smitten Kitchen', match: /smitten\s*kitchen/ },
  { name: 'Inspired Taste', match: /inspired\s*taste/ },
  { name: 'Budget Bytes', match: /budget\s*bytes/ },
  { name: 'Pick Up Limes', match: /pick\s*up\s*limes/ },
  { name: 'Rainbow Plant Life', match: /rainbow\s*plant\s*life/ },
  { name: 'Nick DiGiovanni', match: /digiovanni/ },
  { name: 'Sam the Cooking Guy', match: /sam\s*the\s*cooking\s*guy/ },
  { name: 'Laura in the Kitchen', match: /laura\s*in\s*the\s*kitchen/ },
  { name: 'Food Network', match: /food\s*network/ },
  { name: 'America’s Test Kitchen', match: /america'?s\s*test\s*kitchen|americastestkitchen/ },
  { name: 'Claire Saffitz', match: /saffitz/ },
  { name: 'Sorted Food', match: /sorted\s*food/ },
  { name: 'Nigella Lawson', match: /nigella/ },
  { name: 'BBC Good Food', match: /bbc\s*good\s*food/ },
  { name: 'Delish', match: /^delish$|delish\.com/ },
  { name: 'Rick Bayless', match: /bayless/ },
  { name: 'Vincenzo’s Plate', match: /vincenzo'?s\s*plate/ },
  { name: 'Pasta Grammar', match: /pasta\s*grammar/ },
  { name: 'Matty Matheson', match: /matty\s*matheson/ },
  { name: 'Marion’s Kitchen', match: /marion'?s\s*kitchen/ },
  { name: 'Woks of Life', match: /woks\s*of\s*life/ },
  { name: 'Just One Cookbook', match: /just\s*one\s*cookbook/ },
  { name: 'Hebbars Kitchen', match: /hebbar/ },
  { name: 'Ranveer Brar', match: /ranveer/ },
  { name: 'Chef Jean-Pierre', match: /jean[- ]?pierre/ },
  { name: 'Pro Home Cooks', match: /pro\s*home\s*cooks/ },
]

function hostOf(url: string | null | undefined): string {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : ''
  } catch {
    return ''
  }
}

/**
 * The creator to search with: a known cooking channel the recipe came from, or the @handle of the social post it was
 * saved from (a TikTok or Instagram creator usually posts the same video on YouTube). Null for an unknown blog or
 * a person's name the app can't place.
 */
export function knownCreator(r: Pick<Recipe, 'sourceName' | 'author' | 'sourceUrl' | 'originalUrl'>): string | null {
  const names = [r.sourceName, r.author, hostOf(r.sourceUrl), hostOf(r.originalUrl)].filter((s): s is string => !!s?.trim())
  for (const n of names) {
    const low = n.toLowerCase().replace(/[’]/g, "'").trim()
    const hit = CREATORS.find((c) => c.match.test(low))
    if (hit) return hit.name
  }
  const handle = names.find((n) => /^@[\w.]{3,30}$/.test(n.trim()))
  return handle ? handle.trim().slice(1).replace(/[._]+/g, ' ').trim() : null
}

/** The recipe's main protein from its ingredients ("beef" for birria tacos), when its title doesn't name one. */
export function mainIngredient(r: Pick<Recipe, 'title' | 'ingredients'>): string | null {
  const title = ` ${words(r.title).join(' ')} `
  const kinds = Object.entries(PROTEINS).filter(([k]) => k !== 'veg' && k !== 'seafood')
  if (kinds.some(([, list]) => list.some((p) => title.includes(` ${p} `)))) return null
  for (const ing of r.ingredients.slice(0, 12)) {
    const name = ` ${words(ing.name || ing.raw).join(' ')} `
    for (const [kind, list] of kinds) {
      if (list.some((p) => name.includes(` ${p} `) || name.includes(` ${p}s `))) return kind
    }
  }
  return null
}

const lower = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The searches to run for a recipe, best first, each once. */
export function searchQueries(r: RecipeLike): string[] {
  const dish = dishName(r.title)
  const creator = knownCreator(r)
  const out: string[] = []
  const add = (q: string) => {
    const s = lower(q)
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  // the creator's own title is the likeliest name of their video
  if (creator) add(`${creator} ${r.title.replace(/\brecipes?\b/gi, ' ')}`)
  add(/\brecipe\b/i.test(r.title) ? r.title : `${r.title} recipe`)
  add(`how to make ${dish}`)
  const cuisine = r.cuisine?.trim()
  const titleWords = new Set(words(r.title))
  if (cuisine && !words(cuisine).every((w) => titleWords.has(w))) add(`${cuisine} ${dish} recipe`)
  else {
    const main = mainIngredient(r)
    if (main) add(`${main} ${dish} recipe`)
  }
  return out
}

export interface AltSearch {
  q: string
  label: string
}

/** Techniques that are done to the dish's main ingredient: "how to score eggplant" beats "how to score meat". */
const ON_THE_INGREDIENT = new Set(['sear', 'score', 'braise', 'poach', 'baste', 'brine', 'butterfly', 'spatchcock', 'truss', 'blanch', 'caramelize', 'julienne', 'dredge', 'velvet', 'confit', 'reverse-sear'])

/**
 * One-tap searches for when nothing matches: the dish without the extras, the last words that name the dish itself,
 * the cuisine's version of it, and the main technique the recipe uses ("how to score eggplant").
 */
export function alternativeSearches(r: RecipeLike, technique?: { id: string; label: string; watch: string } | null): AltSearch[] {
  const out: AltSearch[] = []
  const add = (q: string, label: string) => {
    if (!out.some((o) => o.q.toLowerCase() === q.toLowerCase())) out.push({ q, label })
  }
  const dish = dishName(r.title)
  if (dish.toLowerCase() !== r.title.toLowerCase()) add(`${dish} recipe`, dish)
  // Still several words: the last two usually name the dish itself ("Lemon Garlic Butter Salmon" -> "butter salmon").
  const parts = dish.split(' ')
  if (parts.length >= 3) add(`${parts.slice(-2).join(' ')} recipe`, parts.slice(-2).join(' '))
  const cuisine = r.cuisine?.trim()
  if (cuisine && !words(dish).includes(words(cuisine)[0] ?? '')) add(`${cuisine} ${dish}`, `${cuisine} ${dish}`)
  if (technique) {
    const noun = words(dish).at(-1)
    if (ON_THE_INGREDIENT.has(technique.id) && noun) add(`how to ${technique.label.toLowerCase()} ${noun}`, `How to ${technique.label.toLowerCase()} ${noun}`)
    else add(technique.watch, `How to ${technique.label.toLowerCase()}`)
  }
  // three at most, the technique always among them
  return technique && out.length > 3 ? [...out.slice(0, 2), out[out.length - 1]] : out.slice(0, 3)
}
