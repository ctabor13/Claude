// Recipe sites through Discover's search (lib/discover): the photos of recipes matching the title, from the food blogs'
// WordPress API (featured photos) and TheMealDB. Discover's own ranking decides which recipes match.
import type { DiscoverResult } from '../discover/types'
import type { PhotoCandidate } from './types'
import { httpsUrl, photoKey, siteOf } from './rank'

const WP_SIZE = /-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)$)/i
const CDN_SIZE_PARAMS = ['resize', 'fit', 'w', 'h', 'width', 'height']

/**
 * The full-size address of a resized copy, when its name says how: WordPress' "photo-768x1152.jpg" is a copy of
 * "photo.jpg"; Jetpack's i0.wp.com resizes with ?resize= / ?fit= / ?w=. Undefined when it isn't a known pattern.
 */
export function fullSizeOf(url: string): string | undefined {
  try {
    const u = new URL(url)
    let changed = false
    if (WP_SIZE.test(u.pathname)) {
      u.pathname = u.pathname.replace(WP_SIZE, '')
      changed = true
    }
    if (/^i\d\.wp\.com$/.test(u.hostname) || u.pathname.includes('/wp-content/')) {
      for (const p of CDN_SIZE_PARAMS) {
        if (u.searchParams.has(p)) {
          u.searchParams.delete(p)
          changed = true
        }
      }
    }
    return changed ? u.href : undefined
  } catch {
    return undefined
  }
}

/** Discover's results (best first) as photos: each recipe's picture, its full size first when that can be told. */
export function discoverPhotos(results: DiscoverResult[]): PhotoCandidate[] {
  const out: PhotoCandidate[] = []
  for (const r of results) {
    const image = httpsUrl(r.image)
    if (!image) continue
    const full = fullSizeOf(image)
    out.push({
      key: photoKey(image),
      source: 'discover',
      url: full ?? image,
      thumb: image,
      alt: full ? [image] : undefined,
      site: r.kind === 'mealdb' ? r.siteName : siteOf(r.url) || r.siteName,
      page: r.url,
      title: r.title,
    })
  }
  return out
}
