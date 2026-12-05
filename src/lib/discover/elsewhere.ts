// "Search elsewhere": the query on the big recipe sites and apps, opened outside Igloo Eats. A recipe found there comes
// back through the share sheet (Share -> Igloo Eats), which already imports links, videos and posts.

export interface Elsewhere {
  id: 'google' | 'youtube' | 'tiktok' | 'pinterest' | 'allrecipes'
  name: string
  url: (query: string) => string
}

/** "chicken thighs" -> "chicken thighs recipe" (unless it already says recipe). */
export function withRecipe(q: string): string {
  const s = q.trim().replace(/\s+/g, ' ')
  return /\brecipes?\b/i.test(s) ? s : `${s} recipe`
}

const enc = encodeURIComponent

export const ELSEWHERE: Elsewhere[] = [
  { id: 'google', name: 'Google', url: (q) => `https://www.google.com/search?q=${enc(withRecipe(q))}` },
  { id: 'youtube', name: 'YouTube', url: (q) => `https://www.youtube.com/results?search_query=${enc(withRecipe(q))}` },
  { id: 'tiktok', name: 'TikTok', url: (q) => `https://www.tiktok.com/search?q=${enc(withRecipe(q))}` },
  { id: 'pinterest', name: 'Pinterest', url: (q) => `https://www.pinterest.com/search/pins/?q=${enc(withRecipe(q))}` },
  { id: 'allrecipes', name: 'Allrecipes', url: (q) => `https://www.allrecipes.com/search?q=${enc(q.trim())}` },
]
