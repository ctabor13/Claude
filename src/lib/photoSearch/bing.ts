// Bing image search, the main web source in the Android app (no CORS there; a browser can't read it).
//
//   GET https://www.bing.com/images/async?q=<q>&first=<offset>&count=35&adlt=strict&qft=+filterui:photo-photo
//
// answers an HTML fragment: one <li> per picture, holding
//   <a class="iusc" m="{&quot;purl&quot;:..., &quot;murl&quot;:..., &quot;turl&quot;:..., &quot;t&quot;:...}" ...>
//   ...<div class="img_info"><span class="nowrap">1200 x 800 · jpeg</span>...<div class="lnkw"><a ...>site.com</a>
// The `m` attribute is HTML-escaped JSON: murl = the picture, turl = Bing's thumbnail of it (always loads, keeps
// the shape), purl = the page it is on, t = its title (with / around the matched words). The "W x H" text
// is the picture's size. This is the shape established scrapers read (ddgs' bing_images engine: the `m` JSON of
// a.iusc and span.nowrap in div.img_info; bing_image_downloader: `murl&quot;:&quot;(.*?)&quot;`).
// Bing changes its markup now and then, so this reads any tag with an `m` attribute holding a murl, and takes the
// size from the text up to the next one.
import { decodeHtml } from '../discover/text'
import type { PhotoCandidate } from './types'
import { httpsUrl, photoKey, siteOf } from './rank'

export const BING_PAGE = 35

export function bingUrl(query: string, page = 0, count = BING_PAGE): string {
  const params = new URLSearchParams({
    q: query.trim(),
    first: String(page * count),
    count: String(count),
    adlt: 'strict',
    qft: '+filterui:photo-photo',
  })
  return `https://www.bing.com/images/async?${params}`
}

interface BingMeta {
  murl?: string
  turl?: string
  purl?: string
  t?: string
}

const M_ATTR = /<[a-z]+\b[^>]*?\sm=(?:"([^"]*murl[^"]*)"|'([^']*murl[^']*)')[^>]*>/gi
const SIZE = /(\d{2,5})\s*(?:x|×|&#215;|&times;)\s*(\d{2,5})/i

/** The pictures in one page of Bing's answer, in Bing's order. Empty for anything else (a consent page, a captcha). */
export function parseBing(html: string): PhotoCandidate[] {
  if (!html) return []
  const out: PhotoCandidate[] = []
  const hits = [...html.matchAll(M_ATTR)]
  hits.forEach((hit, i) => {
    let m: BingMeta
    try {
      m = JSON.parse(decodeHtml(hit[1] ?? hit[2] ?? '')) as BingMeta
    } catch {
      return
    }
    const url = httpsUrl(m.murl)
    const thumb = httpsUrl(m.turl) ?? url
    if (!url || !thumb) return
    // The size is in this result's info box: between this tag and the next result's.
    const end = i + 1 < hits.length ? hits[i + 1].index : html.length
    const info = html.slice(hit.index + hit[0].length, Math.min(end, hit.index + hit[0].length + 4000))
    const box = /class="[^"]*img_info[^"]*"[\s\S]*?<span[^>]*>([^<]*)</i.exec(info)
    const size = SIZE.exec(box?.[1] ?? '')
    const page = httpsUrl(m.purl)
    const title = typeof m.t === 'string' ? decodeHtml(m.t).replace(/[-]/g, '').trim() : undefined
    out.push({
      key: photoKey(url),
      source: 'bing',
      url,
      thumb,
      alt: thumb !== url ? [thumb] : undefined,
      width: size ? Number(size[1]) : undefined,
      height: size ? Number(size[2]) : undefined,
      site: siteOf(page) || siteOf(url),
      page,
      title: title || undefined,
    })
  })
  return out
}
