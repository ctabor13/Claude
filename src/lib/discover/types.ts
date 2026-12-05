// Online recipe search ("Discover"): the shape of one search hit, shared by the sources, the merge and the UI.
import type { ParsedRecipe } from '../parse'

export type SourceKind = 'wordpress' | 'mealdb'

/** One search hit: enough for a card, plus what the preview needs to load the whole recipe. */
export interface DiscoverResult {
  /** stable identity: the canonical URL (see canonicalUrl) */
  key: string
  kind: SourceKind
  /** the site it came from: a WordPress host ("www.budgetbytes.com") or "themealdb" */
  site: string
  /** "Budget Bytes", "TheMealDB" */
  siteName: string
  /** the recipe's page */
  url: string
  title: string
  /** photo for the card and the preview's hero */
  image?: string
  /** the post's summary as plain text (WordPress) */
  excerpt?: string
  /** TheMealDB: the meal's id, to look the whole meal up when the search only returned its name and photo */
  mealId?: string
  /** TheMealDB: the whole recipe, when the search returned it */
  recipe?: ParsedRecipe
  /** TheMealDB: a video of the recipe */
  video?: string
  /** TheMealDB: the page the recipe originally came from, when it names one */
  original?: string
}
