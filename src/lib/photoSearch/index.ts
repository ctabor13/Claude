// Find a photo on the web for a recipe (components/PhotoFinderSheet.tsx). Loaded only when the finder opens.
//
//   sources   the recipe's own page (page.ts), Bing image search with DuckDuckGo as fallback (bing.ts, duckduckgo.ts),
//             recipe sites through Discover's search (recipeSites.ts), Wikimedia Commons and Openverse (libraries.ts)
//   search    all at once, first screenful when the quick ones answer, "More" pages on (search.ts)
//   rank      junk, tiny and oddly shaped pictures left out, repeats dropped, best first (rank.ts)
//   load      the chosen picture downloaded so it can be cropped; cropped and kept like any photo (load.ts, crop.ts)
// In the Android app every source works (native HTTP has no CORS). In a browser only the ones that allow cross-origin
// requests do (Commons, Openverse, recipe sites whose API allows it), unless a CORS proxy is set in Settings.
import { cachedSearch, mergeResults, rememberSearch, searchOnline } from '../discover'
import { fetchText, isNative } from '../platform'
import { useData } from '../../store/data'
import { PhotoSearch, type PhotoSearchDeps, type PhotoUpdate } from './search'
import type { PhotoQuery } from './types'

export type { PhotoCandidate, PhotoQuery, PhotoSourceId } from './types'
export { PhotoSearch, type PhotoUpdate } from './search'
export { photoQuery, siteOf, goodShape, MIN_SIDE } from './rank'
export { loadPhoto, storeCrop, storeWhole, type LoadedPhoto } from './load'
export * from './crop'

/** The Settings CORS proxy, if any (web only). */
export function corsProxy(): string | undefined {
  return useData.getState().settings.corsProxy?.trim() || undefined
}

/** How the app searches: native HTTP in the app, fetch (and the proxy, when set) in a browser. */
export function appDeps(): PhotoSearchDeps {
  const proxy = isNative ? undefined : corsProxy()
  const get = (url: string, opts?: { headers?: Record<string, string>; desktop?: boolean }) =>
    fetchText(url, { corsProxy: proxy, desktop: opts?.desktop, headers: opts?.headers })
  return {
    fetchText: get,
    native: isNative,
    proxied: !!proxy,
    recipeSites: async (query, onPartial) => {
      const hit = cachedSearch(query)
      if (hit) return hit.results
      const out = await searchOnline(query, { fetchText: (u) => get(u), timeoutMs: 7000 }, (p) => onPartial(mergeResults(p.lists, query)))
      // No site answered at all (offline, or a browser kept from every one): a failure, not "nothing found".
      if (!out.answered) throw new Error('no recipe site answered')
      rememberSearch(out)
      return out.results
    },
  }
}

/** Starts a search with the app's sources; updates arrive through `onUpdate`. Cancel it when it isn't wanted any more. */
export function searchPhotos(q: PhotoQuery, onUpdate: (u: PhotoUpdate) => void, deps: PhotoSearchDeps = appDeps()): PhotoSearch {
  const s = new PhotoSearch(q, deps, onUpdate)
  void s.start()
  return s
}

export { isNative }
