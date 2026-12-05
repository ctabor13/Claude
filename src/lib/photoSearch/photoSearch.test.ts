import { describe, expect, it } from 'vitest'
import { bingPage, bingTikka, bingCaptcha, commonsAnswer, ddgImages, ddgTokenPage, openverseAnswer, recipePage } from './fixtures'
import { bingUrl, parseBing } from './bing'
import { ddgImagesUrl, ddgTokenUrl, parseDdg, readVqd } from './duckduckgo'
import { commonsUrl, openverseUrl, parseCommons, parseOpenverse } from './libraries'
import { largestFromSrcset, pagePhotos } from './page'
import { discoverPhotos, fullSizeOf } from './recipeSites'
import {
  appendFound, cleanTitle, goodShape, httpsUrl, isJunkUrl, photoKey, photoQuery, prepare, qualifies, queryWords, rankAll,
} from './rank'
import { PhotoSearch, type PhotoSearchDeps, type PhotoUpdate } from './search'
import { canonicalUrl } from '../discover/merge'
import type { DiscoverResult } from '../discover/types'

const words = queryWords('chicken tikka masala')

/* ------------------------------------------------------------------ Bing */

describe('Bing', () => {
  it('asks for one page of photos at an offset, safe search on', () => {
    const u = new URL(bingUrl('chicken tikka masala', 1))
    expect(u.origin + u.pathname).toBe('https://www.bing.com/images/async')
    expect(u.searchParams.get('q')).toBe('chicken tikka masala')
    expect(u.searchParams.get('first')).toBe('35')
    expect(u.searchParams.get('count')).toBe('35')
    expect(u.searchParams.get('adlt')).toBe('strict')
    expect(u.searchParams.get('qft')).toContain('photo-photo')
    expect(new URL(bingUrl('x')).searchParams.get('first')).toBe('0')
  })

  it('reads each result’s m attribute: picture, thumbnail, page, title, and the size box', () => {
    const photos = parseBing(bingPage(bingTikka))
    expect(photos).toHaveLength(bingTikka.length)
    const [first] = photos
    expect(first.url).toBe('https://www.recipetineats.com/tachyon/2017/12/Chicken-Tikka-Masala_1.jpg')
    expect(first.thumb).toMatch(/^https:\/\/tse1\.mm\.bing\.net\/th\/id\/OIP\./)
    expect(first.alt).toEqual([first.thumb])
    expect(first.page).toBe('https://www.recipetineats.com/chicken-tikka-masala/')
    expect(first.site).toBe('recipetineats.com')
    // the private-use highlight marks are gone
    expect(first.title).toBe('Chicken Tikka Masala | RecipeTin Eats')
    expect([first.width, first.height]).toEqual([1200, 1800])
    expect(first.source).toBe('bing')
  })

  it('upgrades http pictures, and leaves the size unknown where the box is missing', () => {
    const photos = parseBing(bingPage(bingTikka))
    expect(photos[4].url).toBe('https://www.seriouseats.com/images/2015/09/20150909-chicken-tikka-masala.jpg')
    const bbc = photos.find((p) => p.site === 'bbcgoodfood.com')!
    expect(bbc.width).toBeUndefined()
    expect(bbc.height).toBeUndefined()
  })

  it('finds nothing in a challenge page or junk', () => {
    expect(parseBing(bingCaptcha)).toEqual([])
    expect(parseBing('')).toEqual([])
    expect(parseBing('<a class="iusc" m="{not json murl}">')).toEqual([])
  })
})

/* ------------------------------------------------------------ DuckDuckGo */

describe('DuckDuckGo', () => {
  it('finds the vqd token in its page, in each of the shapes it comes in', () => {
    expect(readVqd(ddgTokenPage)).toBe('4-213476549817426340987123498721349872')
    expect(readVqd("x vqd='4-11-22' y")).toBe('4-11-22')
    expect(readVqd('a&vqd=4-998877&b')).toBe('4-998877')
    expect(readVqd('<html>no token</html>')).toBeNull()
  })

  it('builds the token and i.js requests', () => {
    expect(new URL(ddgTokenUrl('tikka')).searchParams.get('iax')).toBe('images')
    const u = new URL(ddgImagesUrl('tikka', '4-1', 1))
    expect(u.pathname).toBe('/i.js')
    expect(u.searchParams.get('vqd')).toBe('4-1')
    expect(u.searchParams.get('o')).toBe('json')
    expect(u.searchParams.get('p')).toBe('1')
    expect(u.searchParams.get('s')).toBe('100')
    expect(new URL(ddgImagesUrl('tikka', '4-1')).searchParams.has('s')).toBe(false)
  })

  it('reads results and whether there is a next page', () => {
    const { photos, more } = parseDdg(JSON.stringify(ddgImages))
    expect(more).toBe(true)
    expect(photos).toHaveLength(3)
    expect(photos[0]).toMatchObject({
      source: 'duckduckgo',
      url: 'https://www.kitchensanctuary.com/wp-content/uploads/2019/10/Chicken-Tikka-Masala-square-FS-50.jpg',
      thumb: 'https://tse3.mm.bing.net/th?id=OIP.Zx1Kq0ZQ7wJm&pid=Api',
      width: 1365,
      height: 1365,
      site: 'kitchensanctuary.com',
    })
    expect(parseDdg('not json')).toEqual({ photos: [], more: false })
    expect(parseDdg({ results: [] })).toEqual({ photos: [], more: false })
  })
})

/* ------------------------------------------------------------- libraries */

describe('Wikimedia Commons', () => {
  it('asks the API with CORS allowed, for bitmap files', () => {
    const u = new URL(commonsUrl('tikka', 24))
    expect(u.searchParams.get('origin')).toBe('*')
    expect(u.searchParams.get('gsrsearch')).toBe('tikka filetype:bitmap')
    expect(u.searchParams.get('gsroffset')).toBe('24')
    expect(u.searchParams.get('formatversion')).toBe('2')
  })

  it('reads pages in search order, with a smaller grid copy, size, credit and next offset', () => {
    const { photos, next } = parseCommons(commonsAnswer)
    expect(next).toBe(24)
    // the SVG is left out; index 1 comes first
    expect(photos.map((p) => p.title)).toEqual(['Chicken Tikka Masala at a restaurant', 'Chicken tikka masala (cropped)'])
    const [a, b] = photos
    expect(a.url).toContain('/1280px-Chicken_Tikka_Masala')
    expect(a.thumb).toContain('/500px-Chicken_Tikka_Masala')
    expect(a.alt).toEqual(['https://upload.wikimedia.org/wikipedia/commons/4/4f/Chicken_Tikka_Masala_at_a_restaurant.jpg'])
    expect([a.width, a.height]).toEqual([1280, 960])
    expect(a.credit).toBe('Ana P. · CC BY-SA 4.0')
    expect(a.site).toBe('Wikimedia Commons')
    // a file smaller than the asked width: the original, whole
    expect(b.url).toBe(b.thumb)
    expect([b.width, b.height]).toEqual([1024, 768])
    expect(parseCommons({ batchcomplete: true })).toEqual({ photos: [] })
  })
})

describe('Openverse', () => {
  it('asks for a page of 20', () => {
    const u = new URL(openverseUrl('tikka', 2))
    expect(u.host).toBe('api.openverse.org')
    expect(u.searchParams.get('page')).toBe('2')
    expect(u.searchParams.get('page_size')).toBe('20')
    expect(u.searchParams.get('mature')).toBe('false')
  })

  it('reads results with the API copy as fallback, licence and paging', () => {
    const { photos, more } = parseOpenverse(openverseAnswer)
    expect(more).toBe(true)
    expect(photos[0]).toMatchObject({
      source: 'openverse',
      url: 'https://live.staticflickr.com/1234/2345678901_abcdef1234_b.jpg',
      thumb: 'https://api.openverse.org/v1/images/0f8b2f2e-9a4d-4b7c-8a55-1d2c3b4a5e6f/thumb/',
      site: 'flickr.com',
      credit: 'jules · CC BY 2.0',
      width: 1024,
      height: 683,
    })
    expect(photos[0].alt).toEqual([photos[0].thumb])
    expect(photos[1].credit).toBe('Sam · CC0 1.0')
    expect(parseOpenverse({ ...openverseAnswer, page: 4 }).more).toBe(false)
    expect(parseOpenverse('<html>').photos).toEqual([])
  })
})

/* ---------------------------------------------------------- recipe page */

describe('recipe page', () => {
  it('reads the biggest srcset entry', () => {
    expect(largestFromSrcset('a.jpg 300w, b.jpg 1024w, c.jpg 640w')).toEqual({ url: 'b.jpg', width: 1024 })
    expect(largestFromSrcset('a.jpg 1x, b.jpg 2x')).toEqual({ url: 'b.jpg', width: undefined })
    expect(largestFromSrcset('')).toBeUndefined()
  })

  it('puts the page’s own photo first, then content photos, without logos, avatars, icons or buttons', () => {
    const photos = pagePhotos(recipePage, 'https://www.example-curry.com/tikka/')
    const urls = photos.map((p) => p.url.replace('https://www.example-curry.com/wp-content/uploads/2024/02/', ''))
    expect(urls[0]).toMatch(/^tikka-masala-hero/)
    // the recipe's crops of the hero photo are one picture (the biggest kept)
    expect(urls.filter((u) => u.startsWith('tikka-masala-hero'))).toHaveLength(1)
    expect(photos[0].main).toBe(true)
    expect(urls).toContain('tikka-marinating.jpg')
    expect(urls).toContain('tikka-in-pan-1024x1536.jpg')
    for (const junk of ['logo', 'gravatar', 'icon', 'button', '150x150', 'popular-post']) {
      expect(photos.some((p) => p.url.includes(junk))).toBe(false)
    }
    const marinating = photos.find((p) => p.url.endsWith('tikka-marinating.jpg'))!
    expect(marinating.main).toBe(false)
    expect([marinating.width, marinating.height]).toEqual([1600, 1067])
    expect(photos.every((p) => p.source === 'recipe' && p.site === 'example-curry.com')).toBe(true)
  })

  it('finds og:image alone, made absolute', () => {
    const html = '<html><head><meta property="og:image" content="/img/soup.jpg"></head><body></body></html>'
    expect(pagePhotos(html, 'https://soup.example.org/a/b').map((p) => p.url)).toEqual(['https://soup.example.org/img/soup.jpg'])
    expect(pagePhotos('', 'https://x.org')).toEqual([])
  })
})

/* -------------------------------------------------------- recipe sites */

describe('recipe sites (Discover)', () => {
  it('knows the full size of a WordPress or Jetpack copy', () => {
    expect(fullSizeOf('https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy-768x1152.jpg')).toBe(
      'https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy.jpg',
    )
    expect(fullSizeOf('https://i0.wp.com/site.com/wp-content/uploads/a.jpg?resize=768%2C1152&ssl=1')).toBe('https://i0.wp.com/site.com/wp-content/uploads/a.jpg?ssl=1')
    expect(fullSizeOf('https://www.themealdb.com/images/media/meals/abc.jpg')).toBeUndefined()
  })

  it('turns results into photos, full size first and the copy as fallback', () => {
    const r: DiscoverResult = {
      key: canonicalUrl('https://www.budgetbytes.com/crispy/'),
      kind: 'wordpress',
      site: 'www.budgetbytes.com',
      siteName: 'Budget Bytes',
      url: 'https://www.budgetbytes.com/crispy/',
      title: 'Crispy Chicken',
      image: 'https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy-768x1152.jpg',
    }
    const meal: DiscoverResult = { ...r, kind: 'mealdb', site: 'themealdb', siteName: 'TheMealDB', key: 'm', url: 'https://www.themealdb.com/meal/1', image: 'https://www.themealdb.com/images/media/meals/x.jpg' }
    const [a, b] = discoverPhotos([r, { ...r, image: undefined }, meal])
    expect(a).toMatchObject({ source: 'discover', url: 'https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy.jpg', thumb: r.image, alt: [r.image], site: 'budgetbytes.com' })
    expect(b.site).toBe('TheMealDB')
  })
})

/* ------------------------------------------------------------- ranking */

describe('ranking', () => {
  it('makes addresses absolute https', () => {
    expect(httpsUrl('//cdn.x.com/a.jpg')).toBe('https://cdn.x.com/a.jpg')
    expect(httpsUrl('http://x.com/a.jpg')).toBe('https://x.com/a.jpg')
    expect(httpsUrl('/a.jpg', 'https://x.com/p/')).toBe('https://x.com/a.jpg')
    expect(httpsUrl('data:image/png;base64,AAA')).toBeUndefined()
    expect(httpsUrl('ftp://x.com/a.jpg')).toBeUndefined()
  })

  it('knows one picture by any of its sizes and CDN addresses', () => {
    const k = photoKey('https://www.site.com/wp-content/uploads/a.jpg')
    expect(photoKey('https://site.com/wp-content/uploads/a-768x1024.jpg')).toBe(k)
    expect(photoKey('https://www.site.com/wp-content/uploads/a-scaled.jpg')).toBe(k)
    expect(photoKey('https://i1.wp.com/www.site.com/wp-content/uploads/a.jpg?resize=600%2C900&ssl=1')).toBe(k)
    expect(photoKey('https://www.site.com/wp-content/uploads/A.jpg?w=500&q=80')).toBe(k)
    expect(photoKey('https://site.com/image.php?id=4')).not.toBe(photoKey('https://site.com/image.php?id=5'))
  })

  it('leaves out logos, icons, avatars, vector and animated files, and known small names', () => {
    for (const u of [
      'https://x.com/wp-content/uploads/site-logo.png',
      'https://x.com/img/icons/fork.png',
      'https://secure.gravatar.com/avatar/abc',
      'https://x.com/a.svg',
      'https://x.com/a.gif',
      'https://x.com/uploads/a-150x150.jpg',
      'https://x.com/images/author-photo.jpg',
      'not a url',
    ]) expect(isJunkUrl(u), u).toBe(true)
    for (const u of ['https://x.com/uploads/salad-bowl.jpg', 'https://x.com/uploads/star-anise-soup.jpg', 'https://x.com/a-768x1024.jpg']) {
      expect(isJunkUrl(u), u).toBe(false)
    }
  })

  it('leaves out tiny and oddly shaped pictures, keeps unknown sizes', () => {
    expect(goodShape(1200, 800)).toBe(true)
    expect(goodShape(300, 900)).toBe(false) // small
    expect(goodShape(735, 1650)).toBe(false) // a pin
    expect(goodShape(2400, 800)).toBe(false) // a banner
    expect(goodShape()).toBe(true)
    expect(qualifies({ key: 'k', source: 'bing', url: 'https://x.com/a.jpg', thumb: 'https://x.com/t.jpg', site: 'x', width: 200, height: 150 })).toBe(false)
  })

  it('makes a search from a title, with the cuisine when the title is short and doesn’t say it', () => {
    expect(cleanTitle('The Best Chicken Tikka Masala Recipe (copy) 🍛')).toBe('Chicken Tikka Masala')
    expect(photoQuery({ title: 'Green curry', cuisine: 'Thai' })).toBe('Thai Green curry')
    expect(photoQuery({ title: 'Thai green curry', cuisine: 'Thai' })).toBe('Thai green curry')
    expect(photoQuery({ title: 'Slow cooker beef and barley stew', cuisine: 'Irish' })).toBe('Slow cooker beef and barley stew')
    expect(photoQuery({ title: 'Pad thai', text: '  pad thai  shrimp ' })).toBe('pad thai shrimp')
    expect(photoQuery({ title: '' })).toBe('')
  })

  it('drops repeats and junk, ranks the recipe page’s own photo first and the web in its order', () => {
    const bing = prepare(parseBing(bingPage(bingTikka)), words)
    // the pin, the tiny one, the logo and the CDN copy of the first are gone
    expect(bing.map((p) => p.site)).toEqual(['recipetineats.com', 'cafedelites.com', 'seriouseats.com', 'allrecipes.com', 'bbcgoodfood.com'])
    // the copy's address is kept as a fallback
    expect(bing[0].alt).toContain('https://www.recipetineats.com/tachyon/2017/12/Chicken-Tikka-Masala_1.jpg?w=500')
    const page = prepare(pagePhotos(recipePage, 'https://www.example-curry.com/tikka/'), words)
    const libs = prepare(parseCommons(commonsAnswer).photos, words)
    const all = rankAll([libs, bing, page])
    expect(all[0].source).toBe('recipe')
    expect(all[0].main).toBe(true)
    // the web search before the libraries
    expect(all.findIndex((p) => p.source === 'bing')).toBeLessThan(all.findIndex((p) => p.source === 'commons'))
    // the page's step photos come after the best of the web
    const step = all.findIndex((p) => p.url.includes('tikka-marinating'))
    expect(step).toBeGreaterThan(all.findIndex((p) => p.site === 'cafedelites.com'))
  })

  it('appends new finds after the ones on screen, without moving those or repeating any', () => {
    const shown = prepare(parseBing(bingPage(bingTikka.slice(0, 2))), words)
    const more = prepare(parseBing(bingPage(bingTikka.slice(1))), words)
    const { items, added } = appendFound(shown, more)
    expect(items.slice(0, 2)).toEqual(shown)
    expect(added).toBe(items.length - 2)
    expect(new Set(items.map((p) => p.key)).size).toBe(items.length)
    expect(appendFound(items, more).added).toBe(0)
  })
})

/* -------------------------------------------------------------- search */

function fakeFetch(routes: [RegExp, string | (() => string)][]) {
  const calls: { url: string; headers?: Record<string, string> }[] = []
  const fetchText: PhotoSearchDeps['fetchText'] = async (url, opts) => {
    calls.push({ url, headers: opts?.headers })
    for (const [re, body] of routes) if (re.test(url)) return typeof body === 'function' ? body() : body
    throw new Error('blocked')
  }
  return { fetchText, calls }
}

async function run(deps: PhotoSearchDeps, sourceUrl?: string): Promise<{ last: PhotoUpdate; updates: PhotoUpdate[]; search: PhotoSearch }> {
  const updates: PhotoUpdate[] = []
  const search = new PhotoSearch({ title: 'Chicken Tikka Masala', sourceUrl }, { firstWaitMs: 50, ...deps }, (u) => updates.push(u))
  await search.start()
  return { last: updates[updates.length - 1], updates, search }
}

const bingPages = (page: number) => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    murl: `https://site${page}-${i}.com/photo-${page}-${i}.jpg`,
    purl: `https://site${page}-${i}.com/tikka`,
    t: `Chicken tikka masala ${page}-${i}`,
    w: 1200,
    h: 900,
  }))
  return bingPage(page === 0 ? [...bingTikka, ...items] : items)
}

describe('search', () => {
  it('in the app: the recipe page first, then Bing, then recipe sites; More pages Bing on', async () => {
    const { fetchText, calls } = fakeFetch([
      [/example-curry\.com\/tikka/, recipePage],
      [/bing\.com\/images\/async.*first=0&/, bingPages(0)],
      [/bing\.com\/images\/async.*first=35&/, bingPages(1)],
    ])
    const sites: DiscoverResult[] = [
      { key: 'a', kind: 'wordpress', site: 'cafedelites.com', siteName: 'Cafe Delites', url: 'https://cafedelites.com/butter-chicken/', title: 'Chicken tikka masala', image: 'https://cafedelites.com/wp-content/uploads/2019/01/Tikka-768x1152.jpg' },
    ]
    const { last, search, updates } = await run(
      {
        fetchText,
        native: true,
        recipeSites: async (_q, partial) => {
          partial(sites)
          return sites
        },
      },
      'https://www.example-curry.com/tikka/',
    )
    expect(last.loading).toBe(false)
    expect(last.limited).toBe(false)
    expect(last.failed).toBe(false)
    expect(last.items[0].source).toBe('recipe')
    expect(last.items.some((p) => p.source === 'discover')).toBe(true)
    expect(last.items.some((p) => p.source === 'bing')).toBe(true)
    // Bing asked once, as a desktop browser; the libraries weren't needed
    expect(calls.filter((c) => c.url.includes('bing.com'))).toHaveLength(1)
    expect(calls.some((c) => /commons|openverse/.test(c.url))).toBe(false)
    expect(last.more).toBe(true)
    // updates only grow: what is on screen keeps its place
    for (let i = 1; i < updates.length; i++) {
      expect(updates[i].items.slice(0, updates[i - 1].items.length).map((p) => p.key)).toEqual(updates[i - 1].items.map((p) => p.key))
    }

    const before = last.items.length
    await search.more()
    const after = updates[updates.length - 1]
    expect(after.items.length).toBe(before + 12)
    expect(after.items.slice(0, before)).toEqual(last.items)
    expect(calls.filter((c) => c.url.includes('bing.com'))).toHaveLength(2)
  })

  it('falls back to DuckDuckGo (with its token and Referer) when Bing gives nothing usable', async () => {
    const { fetchText, calls } = fakeFetch([
      [/bing\.com/, bingCaptcha],
      [/duckduckgo\.com\/\?q=/, ddgTokenPage],
      [/duckduckgo\.com\/i\.js/, JSON.stringify({ ...ddgImages, results: Array.from({ length: 10 }, (_, i) => ({ ...ddgImages.results[0], image: `https://k.com/tikka-${i}.jpg` })) })],
    ])
    const { last } = await run({ fetchText, native: true })
    expect(last.items.length).toBe(10)
    expect(last.items.every((p) => p.source === 'duckduckgo')).toBe(true)
    const ijs = calls.find((c) => c.url.includes('/i.js'))!
    expect(new URL(ijs.url).searchParams.get('vqd')).toBe('4-213476549817426340987123498721349872')
    expect(ijs.headers?.Referer).toBe('https://duckduckgo.com/')
  })

  it('in the app, with every web search blocked, uses the open libraries', async () => {
    const { fetchText } = fakeFetch([
      [/commons\.wikimedia\.org/, JSON.stringify(commonsAnswer)],
      [/api\.openverse\.org/, JSON.stringify(openverseAnswer)],
    ])
    const { last } = await run({ fetchText, native: true })
    expect(last.items.map((p) => p.source).sort()).toEqual(['commons', 'commons', 'openverse', 'openverse'])
    expect(last.failed).toBe(false)
  })

  it('in a browser: only the sources that allow cross-origin requests, and says the search is limited', async () => {
    const { fetchText, calls } = fakeFetch([
      [/commons\.wikimedia\.org/, JSON.stringify(commonsAnswer)],
      [/api\.openverse\.org/, JSON.stringify(openverseAnswer)],
    ])
    const { last, search, updates } = await run({ fetchText, native: false })
    expect(last.limited).toBe(true)
    expect(calls.some((c) => /bing|duckduckgo/.test(c.url))).toBe(false)
    expect(last.items).toHaveLength(4)
    expect(last.more).toBe(true)
    await search.more()
    expect(calls.filter((c) => c.url.includes('openverse'))).toHaveLength(2)
    expect(calls.find((c) => c.url.includes('commons') && c.url.includes('gsroffset=24'))).toBeTruthy()
    // the same answers again add nothing: both sources have run out
    expect(updates[updates.length - 1].more).toBe(false)
  })

  it('says when nothing answered at all', async () => {
    const { fetchText } = fakeFetch([])
    const { last } = await run({ fetchText, native: true })
    expect(last).toMatchObject({ items: [], loading: false, failed: true })
  })

  it('does nothing without words to search for', async () => {
    const { fetchText, calls } = fakeFetch([])
    const updates: PhotoUpdate[] = []
    await new PhotoSearch({ title: '  ' }, { fetchText, native: true }, (u) => updates.push(u)).start()
    expect(calls).toHaveLength(0)
    expect(updates).toEqual([{ query: '', items: [], loading: false, more: false, limited: false, failed: false }])
  })

  it('stops updating once cancelled', async () => {
    const { fetchText } = fakeFetch([[/bing/, bingPages(0)]])
    const updates: PhotoUpdate[] = []
    const s = new PhotoSearch({ title: 'tikka' }, { fetchText, native: true, firstWaitMs: 10 }, (u) => updates.push(u))
    const done = s.start()
    s.cancel()
    await done
    expect(updates).toEqual([])
  })
})

