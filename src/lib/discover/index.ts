// Discover: search recipe sites online and save what you find (screens/Discover.tsx). Loaded only with that screen.
//
//   sources   WordPress food blogs through the standard REST API (sites.ts, wordpress.ts) and TheMealDB (mealdb.ts)
//   query     what a search is about: synonyms (crockpot = slow cooker), proteins, simpler fallbacks (query.ts)
//   search    every source in parallel, 8 s a request, simpler searches for sites that found little (search.ts);
//             each source's status: found, none, blocked, too slow, not reachable (status.ts)
//   rank      scored by the search's words in title and excerpt; roundups, other proteins and off-topic posts left
//             out (rank.ts); best first, in turns per site among similar scores, repeats dropped (merge.ts);
//             recent searches cached (cache.ts, search.ts)
//   preview   a blog post's page read with link import's reader, or a meal mapped directly (preview.ts)
//   elsewhere Google, YouTube, TikTok, Pinterest, Allrecipes opened outside the app (elsewhere.ts)
import { fetchText, isNative } from '../platform'

export type { DiscoverResult, SourceKind } from './types'
export { WP_SITES, siteNameFor, type WpSite } from './sites'
export { MEALDB_NAME } from './mealdb'
export { appendMerged, mergeResults } from './merge'
export {
  cachedSearch, logOutcome, pendingStatuses, rememberSearch, searchOnline, SOURCE_TIMEOUT_MS, type SearchOutcome, type SearchProgress,
} from './search'
export {
  historyFor, isFailure, searchLog, statusLabel, tally, type SearchLogEntry, type SourceState, type SourceStatus,
} from './status'
export { cachedRecipe, loadRecipe, PreviewError, type PreviewProblem } from './preview'
export { ELSEWHERE, type Elsewhere } from './elsewhere'
export { addRecent, clearRecents, getRecents, removeRecent } from './recents'

/** GET as text the way link import does: native HTTP in the app; in a browser, direct and then the CORS proxy if set. */
export function appFetcher(corsProxy?: string): (url: string) => Promise<string> {
  const proxy = corsProxy?.trim()
  return (url) => fetchText(url, proxy ? { corsProxy: proxy } : undefined)
}

export { isNative }
