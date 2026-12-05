// JSON files: schema.org Recipe / JSON-LD (what recipe sites, Tandoor's and Nextcloud's exports use), an Igloo Eats
// backup (pointed to Settings), Paprika recipes (inside .paprikarecipes), and recipe-shaped JSON from other apps
// (Mealie and friends: name + ingredients + instructions under the usual names).
import { extractRecipeFromHtml, type ParsedRecipe } from '../parse'
import { base64ToBytes, toArrayBuffer } from './decode'
import { ingredientLine, recipeFromFields } from './structured'
import { emptyMaterial, type Material, type StructuredRecipe } from './types'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export function parseJsonLoose(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^﻿/, '').trim())
  } catch {
    return undefined
  }
}

/** Reads recipes out of parsed JSON. Returns null when nothing in it looks like a recipe (or a backup). */
export function readJsonValue(root: unknown): Material | null {
  const out = emptyMaterial()
  if (isBackup(root)) {
    const r = root as Obj
    const src = isObj(r.data) ? r.data : r
    out.backup = { recipes: count(src.recipes), cookbooks: count(src.collections) }
    out.label = 'Igloo Eats backup'
    return out
  }
  const paprika = isObj(root) && isPaprika(root) ? [root] : Array.isArray(root) && root.length && root.every((x) => isObj(x) && isPaprika(x)) ? (root as Obj[]) : null
  if (paprika) {
    out.recipes.push(...paprika.map(paprikaRecipe).filter((r): r is StructuredRecipe => !!r))
    out.label = 'Paprika recipe'
    return out.recipes.length ? out : null
  }
  const schema = schemaRecipes(root)
  if (schema.length) {
    out.recipes.push(...schema.map((recipe) => ({ recipe })))
    out.label = schema.length > 1 ? 'Recipes (schema.org)' : 'Recipe (schema.org)'
    return out
  }
  const generic = genericRecipes(root)
  if (generic.length) {
    out.recipes.push(...generic.map((recipe) => ({ recipe })))
    out.label = generic.length > 1 ? 'Recipe export' : 'Recipe'
    return out
  }
  return null
}

function count(v: unknown): number {
  return Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0
}

/** Our own backup format (lib/backup.ts): { app: 'mise' | 'igloo-eats', recipes, collections, plan, ... }. */
export function isBackup(root: unknown): boolean {
  if (!isObj(root)) return false
  const app = typeof root.app === 'string' ? root.app.toLowerCase() : ''
  const src = isObj(root.data) ? root.data : root
  const hasRecipes = Array.isArray(src.recipes) || isObj(src.recipes)
  if ((app === 'mise' || app === 'igloo-eats') && hasRecipes) return true
  return hasRecipes && 'collections' in src && 'plan' in src && 'groceries' in src
}

/* -------------------------------------------------------------------- Paprika */

/** A Paprika recipe (one gzipped JSON per recipe inside a .paprikarecipes zip). */
export function isPaprika(o: Obj): boolean {
  return typeof o.name === 'string' && ('directions' in o || 'ingredients' in o) && ('uid' in o || 'photo_data' in o || 'hash' in o || 'prep_time' in o || 'nutritional_info' in o)
}

export function paprikaRecipe(o: Obj): StructuredRecipe | null {
  const recipe = recipeFromFields({
    title: o.name,
    description: o.description,
    ingredients: o.ingredients,
    steps: o.directions,
    servings: o.servings,
    prep: o.prep_time,
    cook: o.cook_time,
    total: o.total_time,
    tags: o.categories,
    sourceName: o.source,
    sourceUrl: o.source_url,
    image: o.image_url,
  })
  if (!recipe) return null
  let cover: Blob | undefined
  if (typeof o.photo_data === 'string' && o.photo_data.length > 100) {
    try {
      const bytes = base64ToBytes(o.photo_data)
      cover = new Blob([toArrayBuffer(bytes)], { type: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' })
    } catch {
      /* no photo then */
    }
  }
  return cover ? { recipe, cover } : { recipe }
}

/* --------------------------------------------------------------- schema.org */

const isRecipeType = (t: unknown) => (Array.isArray(t) ? t : [t]).some((x) => typeof x === 'string' && /(^|\/)Recipe$/i.test(x))

function collect(v: unknown, out: Obj[], depth = 0) {
  if (depth > 8) return
  if (Array.isArray(v)) {
    for (const x of v) collect(x, out, depth + 1)
    return
  }
  if (!isObj(v)) return
  if (isRecipeType(v['@type']) || (!('@type' in v) && ('recipeIngredient' in v || 'recipeInstructions' in v))) {
    out.push(v)
    return
  }
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart', 'recipes', 'data', 'items']) {
    if (key in v) collect(v[key], out, depth + 1)
  }
}

/** Every schema.org Recipe in the JSON, read by the same JSON-LD reader recipe sites go through. */
export function schemaRecipes(root: unknown): ParsedRecipe[] {
  const nodes: Obj[] = []
  collect(root, nodes)
  const out: ParsedRecipe[] = []
  for (const node of nodes) {
    const ld = normaliseSchema(node)
    let r: ParsedRecipe | null = null
    try {
      r = extractRecipeFromHtml(`<script type="application/ld+json">${JSON.stringify(ld).replace(/<\//g, '<\\/')}</script>`)
    } catch {
      r = null
    }
    if (r && (r.ingredients.length || r.steps.length)) out.push(r)
  }
  return out
}

/** Mealie and other self-hosted apps write ingredients as objects and leave out @type. */
function normaliseSchema(node: Obj): Obj {
  const out: Obj = { '@context': 'https://schema.org', ...node, '@type': node['@type'] ?? 'Recipe' }
  if (Array.isArray(node.recipeIngredient)) out.recipeIngredient = node.recipeIngredient.map(ingredientLine).filter(Boolean)
  if (Array.isArray(node.recipeInstructions)) {
    out.recipeInstructions = node.recipeInstructions.map((s) =>
      isObj(s) && !s['@type'] && typeof s.text === 'string' ? { '@type': 'HowToStep', text: s.text } : s,
    )
  }
  return out
}

/* ------------------------------------------------------------------ generic */

const TITLE_KEYS = ['name', 'title', 'recipeName', 'recipe_name', 'recipeTitle', 'label']
const ING_KEYS = ['ingredients', 'ingredient', 'ingredientLines', 'ingredient_lines', 'extendedIngredients', 'ingredientList', 'ingredient_list', 'recipeIngredients']
const STEP_KEYS = ['instructions', 'directions', 'steps', 'method', 'preparation', 'instructionList', 'recipeDirections', 'analyzedInstructions']

const pick = (o: Obj, keys: string[]) => {
  for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]
  return undefined
}

/** Recipe-shaped objects anywhere in the JSON (an object, an array of them, or a list under "recipes"). */
export function genericRecipes(root: unknown): ParsedRecipe[] {
  const found: ParsedRecipe[] = []
  const visit = (v: unknown, depth: number) => {
    if (depth > 5 || found.length > 2000) return
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1)
      return
    }
    if (!isObj(v)) return
    const ing = pick(v, ING_KEYS)
    const steps = pick(v, STEP_KEYS)
    const title = pick(v, TITLE_KEYS)
    if ((ing != null || steps != null) && (typeof title === 'string' || ing != null)) {
      // Tandoor-style: ingredients live inside each step.
      const nested = ing == null && Array.isArray(steps) ? steps.flatMap((s) => (isObj(s) && Array.isArray(s.ingredients) ? s.ingredients : [])) : []
      const r = recipeFromFields({
        title,
        description: pick(v, ['description', 'summary', 'intro']),
        ingredients: ing ?? (nested.length ? nested : undefined),
        steps: flattenSteps(steps),
        servings: pick(v, ['servings', 'yield', 'yields', 'recipeYield', 'serves', 'portions']),
        prep: pick(v, ['prepTime', 'prep_time', 'preparationTime', 'prep', 'working_time']),
        cook: pick(v, ['cookTime', 'cook_time', 'cookingTime', 'cook', 'performTime', 'waiting_time']),
        total: pick(v, ['totalTime', 'total_time', 'readyInMinutes', 'time']),
        tags: pick(v, ['tags', 'keywords', 'categories', 'category']),
        course: pick(v, ['course', 'recipeCategory', 'dishTypes']),
        cuisine: pick(v, ['cuisine', 'recipeCuisine']),
        author: pick(v, ['author', 'creator']),
        sourceUrl: pick(v, ['url', 'sourceUrl', 'source_url', 'orgURL', 'link']),
        sourceName: pick(v, ['source', 'sourceName', 'source_name']),
        image: pick(v, ['image', 'imageUrl', 'image_url', 'photo', 'picture']),
      })
      if (r) {
        found.push(r)
        return
      }
    }
    for (const value of Object.values(v)) if (typeof value === 'object') visit(value, depth + 1)
  }
  visit(root, 0)
  return found
}

/** Steps may be grouped ({ name, steps: [...] }) or written as instruction objects. */
function flattenSteps(v: unknown): unknown {
  if (!Array.isArray(v)) return v
  return v.flatMap((s) => (isObj(s) && Array.isArray(s.steps) ? s.steps : [s]))
}
