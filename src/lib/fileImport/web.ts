// Web pages saved to a file (.html, .mhtml) and HTML exports: every recipe in the page's structured data (JSON-LD,
// schema.org microdata, Recipe Keeper's export), so a page or export with several recipes gives several.
import { extractRecipeFromHtml, type ParsedRecipe } from '../parse'
import { elementText } from './decode'
import { parseJsonLoose, schemaRecipes } from './json'
import { recipeFromFields } from './structured'
import type { StructuredRecipe } from './types'

/** The address a saved page came from: Chrome's "saved from url" comment, the canonical link or og:url. */
export function savedPageUrl(html: string): string | undefined {
  const saved = /<!--\s*saved from url=\(\d+\)(https?:\/\/[^\s>]+)\s*-->/i.exec(html)?.[1]
  if (saved) return saved
  const canonical = /<link[^>]+rel=["']canonical["'][^>]*>/i.exec(html)?.[0]
  const href = canonical && /href=["'](https?:\/\/[^"']+)["']/i.exec(canonical)?.[1]
  if (href) return href
  const og = /<meta[^>]+property=["']og:url["'][^>]*>/i.exec(html)?.[0]
  return (og && /content=["'](https?:\/\/[^"']+)["']/i.exec(og)?.[1]) || undefined
}

/** Recipes from the page's structured data only (no guessing from its text). */
export function structuredRecipesInHtml(html: string, url?: string): StructuredRecipe[] {
  const out: StructuredRecipe[] = []
  // JSON-LD: every Recipe in every block.
  for (const m of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const root = parseJsonLoose(m[1].replace(/^\s*<!--|-->\s*$/g, ''))
    if (root !== undefined) for (const r of schemaRecipes(root)) out.push({ recipe: withUrl(r, url) })
  }
  if (out.length) return out
  if (typeof DOMParser === 'undefined') return out
  const doc = new DOMParser().parseFromString(html, 'text/html')

  // schema.org microdata: each top-level Recipe scope on its own.
  const isRecipeScope = (el: Element) => el.hasAttribute('itemscope') && /schema\.org\/Recipe\b/i.test(el.getAttribute('itemtype') ?? '')
  const insideRecipe = (el: Element) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (isRecipeScope(p)) return true
    return false
  }
  const scopes = [...doc.querySelectorAll('[itemscope][itemtype]')].filter((el) => isRecipeScope(el) && !insideRecipe(el))
  for (const scope of scopes) {
    const r = extractRecipeFromHtml(`<!doctype html><html><body>${scope.outerHTML}</body></html>`, url)
    if (r && (r.ingredients.length || r.steps.length)) out.push({ recipe: withUrl(r, url) })
  }
  if (out.length) return out

  out.push(...recipeKeeper(doc))
  return out
}

function withUrl(r: ParsedRecipe, url?: string): ParsedRecipe {
  return url && !r.sourceUrl ? { ...r, sourceUrl: url } : r
}

/**
 * Recipe Keeper's export (recipes.html in its zip) marks each recipe with its own microdata names: recipeIngredients,
 * recipeDirections, recipeNotes, recipeCourse, recipeSource, photo0. Best effort: the format isn't documented.
 */
export function recipeKeeper(doc: Document): StructuredRecipe[] {
  const ingSel = '[itemprop="recipeIngredients"], [itemprop="recipeIngredient"]'
  if (!doc.querySelector(ingSel) && !doc.querySelector('[itemprop="recipeDirections"]')) return []
  let containers = [...doc.querySelectorAll('.recipe-details')]
  if (!containers.length) {
    const set = new Set<Element>()
    for (const el of doc.querySelectorAll(`${ingSel}, [itemprop="recipeDirections"]`)) {
      let c: Element | null = el.parentElement
      while (c && c !== doc.body && !c.querySelector('[itemprop="name"], [itemprop="recipeName"], h1, h2, h3')) c = c.parentElement
      if (c) set.add(c)
    }
    containers = [...set]
  }
  const out: StructuredRecipe[] = []
  for (const c of containers) {
    const prop = (name: string) => c.querySelector(`[itemprop="${name}"]`)
    const value = (name: string) => {
      const el = prop(name)
      if (!el) return ''
      return (el.getAttribute('content') ?? elementText(el)).trim()
    }
    const ingEls = [...c.querySelectorAll(ingSel)]
    const ingredients = ingEls.length > 1 ? ingEls.map((e) => elementText(e)).join('\n') : ingEls[0] ? elementText(ingEls[0]) : ''
    const directions = [...c.querySelectorAll('[itemprop="recipeDirections"], [itemprop="recipeInstructions"]')].map((e) => elementText(e)).join('\n\n')
    const source = value('recipeSource')
    const recipe = recipeFromFields({
      title: value('name') || value('recipeName') || c.querySelector('h1, h2, h3')?.textContent,
      description: value('description'),
      ingredients,
      steps: directions,
      servings: value('recipeYield'),
      prep: value('prepTime'),
      cook: value('cookTime'),
      total: value('totalTime'),
      course: value('recipeCourse'),
      tags: [...c.querySelectorAll('[itemprop="recipeCategory"]')].map((e) => (e.getAttribute('content') ?? e.textContent ?? '').trim()),
      sourceUrl: /^https?:\/\//i.test(source) ? source : undefined,
      sourceName: /^https?:\/\//i.test(source) ? undefined : source,
    })
    if (!recipe) continue
    const photo = c.querySelector('[itemprop="photo0"], img.recipe-photo, [itemprop="image"]')
    const src = photo?.getAttribute('src') ?? photo?.getAttribute('content') ?? ''
    if (/^https?:\/\//i.test(src)) recipe.image = src
    out.push(src && !/^(https?:|data:)/i.test(src) ? { recipe, coverPath: src } : { recipe })
  }
  return out
}
