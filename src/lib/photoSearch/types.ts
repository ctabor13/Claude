// Photo search ("Find a photo"): the shape of one picture found on the web, shared by the sources, the ranking and the
// gallery (components/PhotoFinderSheet.tsx).

export type PhotoSourceId = 'recipe' | 'bing' | 'duckduckgo' | 'discover' | 'commons' | 'openverse' | 'device'

export interface PhotoCandidate {
  /** identity for spotting the same picture twice (rank.ts photoKey) */
  key: string
  source: PhotoSourceId
  /** the full-size picture */
  url: string
  /** a smaller copy for the gallery (the full one when the source has none) */
  thumb: string
  /** other addresses of the same picture to fall back on when `url` won't load (a smaller size), best first */
  alt?: string[]
  /** the full picture's size in pixels, when the source says */
  width?: number
  height?: number
  /** where it was found, shown under the thumbnail: "budgetbytes.com", "Wikimedia Commons" */
  site: string
  /** the page it is on */
  page?: string
  title?: string
  /** author and licence, for the openly licensed libraries (Commons, Openverse) */
  credit?: string
  /** the recipe page's own photo (structured data or og:image), as opposed to a picture further down its page */
  main?: boolean
  /** ranking score (rank.ts), higher first */
  score?: number
}

/** What a search is for: the recipe, or what someone typed. */
export interface PhotoQuery {
  title: string
  cuisine?: string | null
  /** the recipe's own page: its photos come first */
  sourceUrl?: string | null
  /** typed in the gallery's search field: replaces the words made from title and cuisine */
  text?: string
}
