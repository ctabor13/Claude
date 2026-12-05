// Open photo libraries: the sources a web browser can use, since both allow cross-origin requests (and their pictures
// can be cropped there too). Fewer and less exact matches than a web search, so they rank after it, and the Android
// app only uses them when the rest found little.
//
// Wikimedia Commons, the MediaWiki Action API (anonymous CORS with origin=*):
//   GET https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*
//       &generator=search&gsrnamespace=6&gsrsearch=<q> filetype:bitmap&gsrlimit=24&gsroffset=<n>
//       &prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&iiextmetadatafilter=Artist|LicenseShortName
//   -> { continue?: { gsroffset }, query: { pages: [{ title, index, imageinfo: [{ url, width, height, thumburl,
//        thumbwidth, thumbheight, mime, descriptionurl, extmetadata: { Artist: { value }, LicenseShortName: { value } } }] }] } }
//   Pages come in any order: `index` is the search's. upload.wikimedia.org serves pictures to any origin.
//
// Openverse (WordPress' openly licensed media search; its API allows every origin):
//   GET https://api.openverse.org/v1/images/?q=<q>&page=<n>&page_size=20&mature=false
//   -> { page, page_count, results: [{ id, title, url, thumbnail, foreign_landing_url, width, height, creator,
//        license, license_version, provider, source }] }
//   `url` is the original on its own site (Flickr...), `thumbnail` the API's own resized copy (cross-origin readable).
import type { PhotoCandidate } from './types'
import { htmlToText } from '../discover/text'
import { httpsUrl, photoKey, siteOf } from './rank'

export const COMMONS_PAGE = 24
export const OPENVERSE_PAGE = 20
const COMMONS_WIDTH = 1280
const COMMONS_THUMB = 500

export function commonsUrl(query: string, offset = 0): string {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${query.trim()} filetype:bitmap`,
    gsrlimit: String(COMMONS_PAGE),
    gsroffset: String(offset),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: String(COMMONS_WIDTH),
    iiextmetadatafilter: 'Artist|LicenseShortName',
  })
  return `https://commons.wikimedia.org/w/api.php?${params}`
}

function parse(body: unknown): unknown {
  if (typeof body !== 'string') return body
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** One page of Commons' answer, in the search's order, and the offset of the next page (undefined: no more). */
export function parseCommons(body: unknown): { photos: PhotoCandidate[]; next?: number } {
  const data = parse(body)
  if (!isObj(data) || !isObj(data.query)) return { photos: [] }
  const pages = Array.isArray(data.query.pages) ? data.query.pages.filter(isObj) : isObj(data.query.pages) ? Object.values(data.query.pages).filter(isObj) : []
  pages.sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
  const photos: PhotoCandidate[] = []
  for (const p of pages) {
    const info = Array.isArray(p.imageinfo) && isObj(p.imageinfo[0]) ? p.imageinfo[0] : null
    if (!info || !/^image\/(?:jpeg|png|webp)$/.test(String(info.mime))) continue
    const original = httpsUrl(info.url)
    const big = httpsUrl(info.thumburl) ?? original
    if (!big || !original) continue
    // Thumbnails are named ".../<width>px-<file>": a smaller one for the grid from the same pattern.
    const thumb = big.replace(new RegExp(`/${Number(info.thumbwidth) || COMMONS_WIDTH}px-`), `/${COMMONS_THUMB}px-`)
    const w = Number(info.width) || undefined
    const h = Number(info.height) || undefined
    // The 1280px copy (or the original, when it is smaller): its size scaled from the original's.
    const scale = w && w > COMMONS_WIDTH && big !== original ? COMMONS_WIDTH / w : 1
    const meta = isObj(info.extmetadata) ? info.extmetadata : {}
    const artist = isObj(meta.Artist) ? htmlToText(meta.Artist.value) : ''
    const license = isObj(meta.LicenseShortName) ? str(meta.LicenseShortName.value) : undefined
    const title = str(p.title)?.replace(/^File:/, '').replace(/\.\w+$/, '').replace(/[_]+/g, ' ')
    photos.push({
      key: photoKey(original),
      source: 'commons',
      url: big,
      thumb: thumb !== big ? thumb : big,
      alt: big !== original ? [original] : undefined,
      width: w && Math.round(w * scale),
      height: h && Math.round(h * scale),
      site: 'Wikimedia Commons',
      page: httpsUrl(info.descriptionurl),
      title,
      credit: [artist.slice(0, 80), license].filter(Boolean).join(' · ') || undefined,
    })
  }
  const offset = isObj(data.continue) ? Number(data.continue.gsroffset) : NaN
  return { photos, next: Number.isFinite(offset) ? offset : undefined }
}

export function openverseUrl(query: string, page = 1): string {
  const params = new URLSearchParams({ q: query.trim(), page: String(page), page_size: String(OPENVERSE_PAGE), mature: 'false' })
  return `https://api.openverse.org/v1/images/?${params}`
}

/** One page of Openverse's answer, and whether there is a next one. */
export function parseOpenverse(body: unknown): { photos: PhotoCandidate[]; more: boolean } {
  const data = parse(body)
  if (!isObj(data) || !Array.isArray(data.results)) return { photos: [], more: false }
  const photos: PhotoCandidate[] = []
  for (const r of data.results.filter(isObj)) {
    const url = httpsUrl(r.url)
    const thumb = httpsUrl(r.thumbnail)
    if (!url || !thumb) continue
    const page = httpsUrl(r.foreign_landing_url)
    const license = str(r.license) ? `CC ${String(r.license).toUpperCase()} ${str(r.license_version) ?? ''}`.replace(/^CC (CC0|PDM)/, '$1').trim() : undefined
    photos.push({
      key: photoKey(url),
      source: 'openverse',
      url,
      thumb,
      // The API's own copy can be read cross-origin when the original's site doesn't allow it.
      alt: [thumb],
      width: Number(r.width) || undefined,
      height: Number(r.height) || undefined,
      site: siteOf(page) || str(r.source) || 'Openverse',
      page,
      title: str(r.title),
      credit: [str(r.creator)?.slice(0, 80), license].filter(Boolean).join(' · ') || undefined,
    })
  }
  const page = Number(data.page) || 1
  const count = Number(data.page_count) || 0
  return { photos, more: page < count }
}
