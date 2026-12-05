// Opening a search result: the whole recipe, read the same way link import reads a page (structured recipe data
// first), or mapped straight from TheMealDB. Nothing is saved here; saving goes through keepImageLocally + addRecipe.
import type { ParsedRecipe } from '../parse'
import { recipeFromHtml } from '../importRecipe'
import type { DiscoverResult } from './types'
import { mealLookupUrl, mealToRecipe, parseMeals } from './mealdb'
import { createCache } from './cache'

export type PreviewProblem = 'offline' | 'blocked' | 'unreachable' | 'norecipe'

export class PreviewError extends Error {
  kind: PreviewProblem
  constructor(kind: PreviewProblem) {
    super(kind)
    this.name = 'PreviewError'
    this.kind = kind
  }
}

export interface PreviewDeps {
  fetchText: (url: string) => Promise<string>
  /** the Android app (native HTTP, no CORS) */
  native: boolean
  /** a CORS proxy is set in Settings (browser build) */
  proxy?: boolean
  /** reads a page's recipe; link import's reader by default */
  read?: (html: string, url: string) => ParsedRecipe | null
}

/** Recipes opened recently, so going back and forth between results doesn't fetch them again. */
const opened = createCache<ParsedRecipe>(30, 30 * 60_000)

export function cachedRecipe(r: DiscoverResult): ParsedRecipe | undefined {
  return r.recipe ?? opened.get(r.key)
}

function offline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** Same reading of a failed fetch as link import: in a plain browser it is almost always CORS. */
function failure(e: unknown, deps: PreviewDeps): PreviewError {
  if (offline()) return new PreviewError('offline')
  const msg = e instanceof Error ? e.message : ''
  const answered = /refused|HTTP \d{3}/i.test(msg)
  return new PreviewError(deps.native || deps.proxy || answered ? 'unreachable' : 'blocked')
}

/** The whole recipe behind a result. Rejects with a PreviewError. */
export async function loadRecipe(r: DiscoverResult, deps: PreviewDeps): Promise<ParsedRecipe> {
  const known = cachedRecipe(r)
  if (known) return known
  if (offline()) throw new PreviewError('offline')

  if (r.kind === 'mealdb') {
    if (!r.mealId) throw new PreviewError('norecipe')
    let body: string
    try {
      body = await deps.fetchText(mealLookupUrl(r.mealId))
    } catch (e) {
      throw failure(e, deps)
    }
    const meal = parseMeals(body)[0]
    if (!meal) throw new PreviewError('norecipe')
    const recipe = mealToRecipe(meal)
    opened.set(r.key, recipe)
    return recipe
  }

  let html: string
  try {
    html = await deps.fetchText(r.url)
  } catch (e) {
    throw failure(e, deps)
  }
  let parsed: ParsedRecipe | null = null
  try {
    parsed = html?.trim() ? (deps.read ?? recipeFromHtml)(html, r.url) : null
  } catch {
    parsed = null
  }
  // A post without a recipe card (a story, a roundup) may still yield a step or two from its description: not a recipe.
  if (!parsed || parsed.ingredients.length === 0) throw new PreviewError('norecipe')
  const recipe = finishRecipe(parsed, r)
  opened.set(r.key, recipe)
  return recipe
}

/** Fills what the page left out from the search result, and names the site the way the result card did. */
export function finishRecipe(parsed: ParsedRecipe, r: DiscoverResult): ParsedRecipe {
  return {
    ...parsed,
    title: parsed.title?.trim() || r.title,
    image: parsed.image || r.image,
    sourceUrl: r.url,
    sourceName: r.siteName || parsed.sourceName,
  }
}
