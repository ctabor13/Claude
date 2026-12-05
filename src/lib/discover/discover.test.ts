import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeHtml, htmlToText, isRoundup, normTitle, tidyExcerpt, tidyTitle } from './text'
import { parseWpPosts, wpImage, wpSearchUrl } from './wordpress'
import {
  isWholeMeal, mealLookupUrl, mealResults, mealToRecipe, mealToResult, mealdbSearchUrls, parseMeals, splitInstructions,
} from './mealdb'
import { appendMerged, canonicalUrl, dedupe, interleave, mergeResults } from './merge'
import { cachedSearch, logOutcome, rememberSearch, searchOnline, withTimeout } from './search'
import { clearSearchLog, searchLog } from './status'
import { createCache, queryKey } from './cache'
import { addRecent, clearRecents, getRecents, removeRecent } from './recents'
import { ELSEWHERE, withRecipe } from './elsewhere'
import { cachedRecipe, loadRecipe, PreviewError } from './preview'
import type { WpSite } from './sites'
import type { DiscoverResult } from './types'
import {
  mealdbFilterChicken, mealdbLookupCouscous, mealdbNone, mealdbSearch, mealTeriyaki, mealThighs, wpBudgetBytes, wpDisabled,
  wpRecipePage, wpRecipeTin, wpStoryPage,
} from './fixtures'

const BB: WpSite = { host: 'www.budgetbytes.com', name: 'Budget Bytes' }
const RT: WpSite = { host: 'www.recipetineats.com', name: 'RecipeTin Eats' }

function result(site: string, slug: string, title = slug, extra: Partial<DiscoverResult> = {}): DiscoverResult {
  const url = `https://${site}/${slug}/`
  return { key: canonicalUrl(url), kind: 'wordpress', site, siteName: site, url, title, ...extra }
}

/* ------------------------------------------------------------------ text */

describe('text', () => {
  it('decodes named, decimal and hex entities', () => {
    expect(decodeHtml('Mac &amp; Cheese &#8211; Grandma&#8217;s &#x2764; &frac12; &eacute;')).toBe('Mac & Cheese – Grandma’s ❤ ½ é')
    expect(decodeHtml('&notathing; &#0; &#99999999;')).toBe('&notathing; &#0; &#99999999;')
  })

  it('strips tags before decoding, so escaped brackets stay text', () => {
    expect(htmlToText('<p>I &lt;3 <em>this</em><br>soup</p>')).toBe('I <3 this soup')
    expect(htmlToText(null)).toBe('')
  })

  it('tidies titles', () => {
    expect(tidyTitle('Honey Garlic Chicken &#8211; One Pan &amp; 30 Minutes')).toBe('Honey Garlic Chicken – One Pan & 30 Minutes')
    expect(tidyTitle('Chicken &#8220;Thigh&#8221; Marinade for <strong>grilling</strong>')).toBe('Chicken “Thigh” Marinade for grilling')
    expect(tidyTitle('Baked Chicken Thighs (Video)')).toBe('Baked Chicken Thighs')
  })

  it('tidies excerpts: no read-more links, ellipses or feed footers, cut at a word', () => {
    expect(tidyExcerpt(wpBudgetBytes[0].excerpt.rendered)).toBe(
      'These Crispy Baked Chicken Thighs are seasoned with a simple spice blend and baked until golden brown and juicy. Perfect for busy weeknights!…',
    )
    expect(tidyExcerpt('<p>The post Chicken Thigh Marinade appeared first on RecipeTin Eats.</p>')).toBe('')
    expect(tidyExcerpt('<p>Jump to Recipe Soft, chewy cookies. Continue reading Soft Cookies</p>')).toBe('Soft, chewy cookies.')
    const long = tidyExcerpt('word '.repeat(80), 60)
    expect(long.length).toBeLessThanOrEqual(61)
    expect(long.endsWith('…')).toBe(true)
  })

  it('normalises titles for spotting repeats', () => {
    expect(normTitle('The BEST Easy Banana Bread!')).toBe(normTitle('banana bread'))
    expect(normTitle('Crème Brûlée')).toBe('creme brulee')
    expect(normTitle('Chocolate Chip Cookies')).toBe(normTitle('chocolate chip cookie'))
  })

  it('spots roundups but not recipes that start with a number', () => {
    expect(isRoundup('25 Easy Chicken Thigh Recipes')).toBe(true)
    expect(isRoundup('15 Best Vegan Cookies')).toBe(true)
    expect(isRoundup('Weekly Meal Plan #12')).toBe(true)
    expect(isRoundup('30 Minute Chicken Dinners')).toBe(true)
    expect(isRoundup('30 Minute Chicken Fajitas')).toBe(false)
    expect(isRoundup('5 Ingredient Peanut Butter Cookies')).toBe(false)
    expect(isRoundup('One Pot Chili')).toBe(false)
    expect(isRoundup('3-Ingredient Banana Pancakes')).toBe(false)
  })
})

/* ------------------------------------------------------------ wordpress */

describe('wordpress', () => {
  it('builds the documented search request', () => {
    const u = new URL(wpSearchUrl(BB, '  chicken thighs '))
    expect(u.origin + u.pathname).toBe('https://www.budgetbytes.com/wp-json/wp/v2/posts')
    expect(u.searchParams.get('search')).toBe('chicken thighs')
    expect(u.searchParams.get('per_page')).toBe('10')
    expect(u.searchParams.get('orderby')).toBe('relevance')
    expect(u.searchParams.get('_embed')).toBe('wp:featuredmedia')
    const fields = u.searchParams.get('_fields')!.split(',')
    // _links and _embedded must both be kept for _embed to work alongside _fields
    expect(fields).toEqual(expect.arrayContaining(['link', 'title', 'excerpt', '_links', '_embedded']))
    // the retry for sites that trip over _fields: whole posts, photo still embedded
    const whole = new URL(wpSearchUrl(BB, 'soup', { fields: false, perPage: 5 }))
    expect(whole.searchParams.has('_fields')).toBe(false)
    expect(whole.searchParams.get('_embed')).toBe('wp:featuredmedia')
    expect(whole.searchParams.get('per_page')).toBe('5')
  })

  it('maps posts to results: tidy titles, a ~600px photo; roundups are left to the ranking', () => {
    const all = parseWpPosts(JSON.stringify(wpBudgetBytes), BB)
    expect(all.map((r) => r.title)).toContain('25 Easy Chicken Thigh Recipes')
    const out = mergeResults([all], 'chicken thighs')
    expect(out.map((r) => r.title)).toEqual(['Crispy Baked Chicken Thighs', 'Honey Garlic Chicken Thighs – One Pan & 30 Minutes'])
    expect(out[0]).toMatchObject({
      kind: 'wordpress',
      site: 'www.budgetbytes.com',
      siteName: 'Budget Bytes',
      url: 'https://www.budgetbytes.com/crispy-baked-chicken-thighs/',
      key: 'https://budgetbytes.com/crispy-baked-chicken-thighs',
      image: 'https://www.budgetbytes.com/wp-content/uploads/2023/01/Crispy-Baked-Chicken-Thighs-V1-683x1024.jpg',
    })
    expect(out[0].excerpt).toMatch(/^These Crispy Baked Chicken Thighs/)
    // private media item: Jetpack's URL instead, upgraded to https
    expect(out[1].image).toBe('https://www.budgetbytes.com/wp-content/uploads/2022/03/Honey-Garlic-Chicken-Thighs-H.jpg')
  })

  it("falls back to Yoast's og:image, and to nothing", () => {
    const out = parseWpPosts(wpRecipeTin, RT)
    expect(out[0].image).toBe('https://www.recipetineats.com/tachyon/2019/07/Baked-Chicken-Thighs_4.jpg')
    expect(out[1].image).toBeUndefined()
    expect(out[1].title).toBe('Baked Chicken Thighs – Extra Crispy')
    expect(out[2].excerpt).toBeUndefined()
    expect(out[2].title).toBe('Chicken “Thigh” Marinade for grilling')
  })

  it('picks the largest size when none is big enough, then the original', () => {
    const small = { _embedded: { 'wp:featuredmedia': [{ source_url: 'https://x.com/full.jpg', media_details: { sizes: { a: { source_url: 'https://x.com/a.jpg', width: 300 }, b: { source_url: 'https://x.com/b.jpg', width: 500 } } } }] } }
    expect(wpImage(small)).toBe('https://x.com/b.jpg')
    const bare = { _embedded: { 'wp:featuredmedia': [{ source_url: 'https://x.com/full.jpg', media_details: {} }] } }
    expect(wpImage(bare)).toBe('https://x.com/full.jpg')
  })

  it('gives [] for errors, HTML and junk', () => {
    expect(parseWpPosts(JSON.stringify(wpDisabled), BB)).toEqual([])
    expect(parseWpPosts('<!DOCTYPE html><html>Just a moment...</html>', BB)).toEqual([])
    expect(parseWpPosts([null, 3, { title: { rendered: 'No link' } }, { link: 'javascript:alert(1)', title: 'x' }], BB)).toEqual([])
  })
})

/* -------------------------------------------------------------- mealdb */

describe('mealdb', () => {
  it('searches by name, plus the category, area or ingredient list the query names', () => {
    const base = 'https://www.themealdb.com/api/json/v1/1'
    expect(mealdbSearchUrls('Chicken')).toEqual([`${base}/search.php?s=Chicken`, `${base}/filter.php?c=Chicken`])
    expect(mealdbSearchUrls('vegan recipes')).toEqual([`${base}/search.php?s=vegan%20recipes`, `${base}/filter.php?c=Vegan`])
    expect(mealdbSearchUrls('desserts')[1]).toBe(`${base}/filter.php?c=Dessert`)
    expect(mealdbSearchUrls('sides')[1]).toBe(`${base}/filter.php?c=Side`)
    expect(mealdbSearchUrls('Italian food')[1]).toBe(`${base}/filter.php?a=Italian`)
    expect(mealdbSearchUrls('chicken thighs')[1]).toBe(`${base}/filter.php?i=chicken_thighs`)
    expect(mealdbSearchUrls('30 minute dinner')).toHaveLength(1)
    expect(mealdbSearchUrls('  ')).toEqual([])
    expect(mealLookupUrl('52772')).toBe(`${base}/lookup.php?i=52772`)
  })

  it('reads { meals: null } and junk as no meals', () => {
    expect(parseMeals(JSON.stringify(mealdbNone))).toEqual([])
    expect(parseMeals('{"meals":"no data found"}')).toEqual([])
    expect(parseMeals('oops')).toEqual([])
    expect(parseMeals(mealdbSearch)).toHaveLength(2)
  })

  it('maps a whole meal to a recipe credited to TheMealDB', () => {
    const r = mealToRecipe(mealTeriyaki)
    expect(r.title).toBe('Teriyaki Chicken Casserole')
    expect(r.sourceName).toBe('TheMealDB')
    expect(r.sourceUrl).toBe('https://www.themealdb.com/meal/52772')
    expect(r.image).toBe('https://www.themealdb.com/images/media/meals/wvpsxx1468256321.jpg')
    expect(r.cuisine).toBe('Japanese')
    expect(r.course).toBe('dinner')
    expect(r.tags).toEqual(['chicken', 'japanese', 'meat', 'casserole'])
    expect(r.ingredients).toHaveLength(9)
    expect(r.ingredients[0]).toMatchObject({ raw: '3/4 cup soy sauce', quantity: 0.75, unit: 'cup', name: 'soy sauce' })
    expect(r.ingredients[6]).toMatchObject({ raw: '2 chicken breasts', quantity: 2 })
    // five lines, and a long last one cut in two
    expect(r.steps).toHaveLength(7)
    expect(r.steps[0].text).toBe('Preheat oven to 350° F. Spray a 9x13-inch baking pan with non-stick spray.')
    expect(r.steps[4].text).toMatch(/^\*?Meanwhile, steam/)
  })

  it('drops STEP labels, lower-cases Title Case names, writes "to taste" after the name', () => {
    const r = mealToRecipe(mealThighs)
    expect(r.steps.map((s) => s.text)).toEqual([
      'Heat the oven to 220C/200C fan/gas 7.',
      'Rub the Chicken Thighs with the oil, season well and lay skin-side up in a roasting tin.',
      'Roast for 35 mins, scatter over the parmesan and roast for 10 mins more until golden and crisp.',
    ])
    expect(r.ingredients.map((i) => i.raw)).toEqual(['8 chicken thighs', '2 tbs olive oil', '50g Parmesan cheese', 'salt, to taste', 'pinch black pepper'])
    expect(r.ingredients[2]).toMatchObject({ quantity: 50, unit: 'g' })
    expect(r.tags).toEqual(['chicken', 'italian', 'dinner', 'easy'])
  })

  it('cuts a wall of text into steps of a couple of sentences', () => {
    const steps = splitInstructions(mealdbLookupCouscous.meals[0].strInstructions!)
    expect(steps.length).toBeGreaterThanOrEqual(3)
    expect(steps.every((s) => s.length <= 320)).toBe(true)
    expect(steps.join(' ')).toContain('Serve with extra harissa, if you like.')
    expect(splitInstructions('1.\r\nMix.\r\n2.\r\nBake.')).toEqual(['Mix.', 'Bake.'])
  })

  it('lists whole meals before filter-only ones, without repeats, keeping the source credit', () => {
    const out = mealResults([JSON.stringify(mealdbSearch), JSON.stringify(mealdbFilterChicken)])
    expect(out.map((r) => r.title)).toEqual(['Teriyaki Chicken Casserole', 'Crispy Parmesan Chicken Thighs', 'Chicken Couscous'])
    expect(out[0].recipe?.ingredients.length).toBe(9)
    expect(out[0].video).toBe('https://www.youtube.com/watch?v=4aZr5hZXP_s')
    expect(out[1].original).toBe('https://www.bbcgoodfood.com/recipes/crispy-parmesan-chicken-thighs')
    expect(out[2]).toMatchObject({ kind: 'mealdb', siteName: 'TheMealDB', mealId: '52850', url: 'https://www.themealdb.com/meal/52850' })
    expect(out[2].recipe).toBeUndefined()
    expect(isWholeMeal(mealdbFilterChicken.meals[0])).toBe(false)
    expect(mealToResult(mealThighs).recipe?.title).toBe('Crispy Parmesan Chicken Thighs')
  })
})

/* --------------------------------------------------------------- merge */

describe('merge', () => {
  it('canonicalises URLs', () => {
    expect(canonicalUrl('http://WWW.Example.com/a/b/?utm=1#x')).toBe('https://example.com/a/b')
    expect(canonicalUrl('https://example.com/')).toBe('https://example.com')
    expect(canonicalUrl('not a url')).toBe('not a url')
  })

  it('interleaves in turns', () => {
    expect(interleave([[1, 2, 3, 4], [10], [20, 21]])).toEqual([1, 10, 20, 2, 21, 3, 4])
    expect(interleave([])).toEqual([])
  })

  it('drops the same page and the same title on the same site, keeps the same dish from two sites', () => {
    const list = [
      result('www.a.com', 'banana-bread', 'Banana Bread'),
      result('a.com', 'banana-bread', 'Banana bread (old)', { url: 'https://a.com/banana-bread?utm_source=x' }),
      result('www.a.com', 'banana-bread-2', 'Best Banana Bread!'),
      result('b.com', 'banana-bread', 'Banana Bread'),
    ]
    list[1] = { ...list[1], key: canonicalUrl(list[1].url) }
    expect(dedupe(list).map((r) => `${r.site} ${r.title}`)).toEqual(['www.a.com Banana Bread', 'b.com Banana Bread'])
  })

  it("never lets one site flood the top, and puts whole-query title matches first", () => {
    const a = ['Chicken Thighs Adobo', 'Lemon Chicken Thighs', 'Chicken Soup', 'Chicken Thigh Curry'].map((t, i) => result('a.com', `a${i}`, t))
    const b = ['Garlic Chicken Thighs', 'Chicken Wings'].map((t, i) => result('b.com', `b${i}`, t))
    const c = ['Grilled Chicken Thighs'].map((t, i) => result('c.com', `c${i}`, t))
    const merged = mergeResults([a, b, c], 'chicken thighs')
    expect(merged.map((r) => r.title)).toEqual([
      'Chicken Thighs Adobo', 'Garlic Chicken Thighs', 'Grilled Chicken Thighs', 'Lemon Chicken Thighs', 'Chicken Thigh Curry',
      'Chicken Soup', 'Chicken Wings',
    ])
  })

  it('keeps what is on screen in place when more arrive', () => {
    const a = [result('a.com', 'a0', 'Vegan Chili'), result('a.com', 'a1', 'Vegan Tacos')]
    const shown = mergeResults([a, []], 'vegan')
    const b = [result('b.com', 'b0', 'Vegan Curry'), result('a.com', 'a0', 'Vegan Chili')]
    const next = appendMerged(shown, [a, b], 'vegan')
    expect(next.map((r) => r.title)).toEqual(['Vegan Chili', 'Vegan Tacos', 'Vegan Curry'])
    expect(appendMerged(next, [a, b], 'vegan')).toBe(next)
  })
})

/* -------------------------------------------------------------- search */

function fakeFetch(routes: Record<string, string | (() => Promise<string>)>) {
  const calls: string[] = []
  const fn = async (url: string) => {
    calls.push(url)
    const u = new URL(url)
    const key = Object.keys(routes).find((k) => url.startsWith(k) || u.host === k)
    if (!key) throw new Error(`Couldn't reach ${u.host} (no route)`)
    const r = routes[key]
    return typeof r === 'function' ? r() : r
  }
  return { fn, calls }
}

describe('searchOnline', () => {
  const sites: WpSite[] = [BB, RT, { host: 'slow.example', name: 'Slow' }, { host: 'off.example', name: 'Off' }, { host: 'down.example', name: 'Down' }]

  afterEach(() => clearSearchLog())

  it('asks every source in parallel, survives failures and timeouts, and merges without flooding', async () => {
    const { fn, calls } = fakeFetch({
      'www.budgetbytes.com': JSON.stringify(wpBudgetBytes),
      'www.recipetineats.com': JSON.stringify(wpRecipeTin),
      'slow.example': () => new Promise<string>(() => {}),
      'off.example': JSON.stringify(wpDisabled),
      'https://www.themealdb.com/api/json/v1/1/search.php': JSON.stringify(mealdbSearch),
      'https://www.themealdb.com/api/json/v1/1/filter.php': JSON.stringify(mealdbNone),
    })
    const progress: number[] = []
    const out = await searchOnline('chicken thighs', { fetchText: fn, sites, timeoutMs: 60 }, (p) => progress.push(p.done))
    expect(out.total).toBe(6)
    expect(out.answered).toBe(3) // budget bytes, recipetin, mealdb
    expect(out.failed).toBe(3) // slow (timed out), off (API closed), down (no route)
    expect(progress).toEqual([1, 2, 3, 4, 5, 6])
    expect(out.statuses.map((s) => [s.name, s.state, s.count])).toEqual([
      ['Budget Bytes', 'found', 2],
      ['RecipeTin Eats', 'found', 2],
      ['Slow', 'slow', 0],
      ['Off', 'blocked', 0],
      ['Down', 'unreachable', 0],
      ['TheMealDB', 'found', 2],
    ])
    expect(out.statuses[0].hidden).toBe(1) // the roundup
    expect(out.statuses[3].detail).toBe('API closed (rest_disabled)')
    expect(searchLog()).toEqual([])
    logOutcome(out)
    expect(searchLog()[0]).toMatchObject({ query: 'chicken thighs', results: out.results.length })
    expect(calls.filter((c) => c.includes('themealdb'))).toHaveLength(2)
    const sitesInOrder = out.results.map((r) => r.site)
    // the first round has one result from each source that had matches
    expect(new Set(sitesInOrder.slice(0, 3)).size).toBe(3)
    expect(out.results.map((r) => r.title)).not.toContain('25 Easy Chicken Thigh Recipes')
    expect(out.results.filter((r) => r.title.startsWith('Baked Chicken Thighs'))).toHaveLength(1)
    expect(out.lists).toHaveLength(6)
  })

  it('counts a source with every request failed as failed, and finds nothing for a blank query', async () => {
    const { fn } = fakeFetch({})
    const out = await searchOnline('soup', { fetchText: fn, sites: [BB] })
    expect(out).toMatchObject({ answered: 0, failed: 2, results: [] })
    expect(out.statuses.map((s) => s.state)).toEqual(['unreachable', 'unreachable'])
    const blank = await searchOnline('   ', { fetchText: fn, sites: [BB], mealdb: false })
    expect(blank).toMatchObject({ answered: 1, results: [] })
  })

  it('caches searches that reached something, by normalised query', async () => {
    const { fn } = fakeFetch({ 'www.budgetbytes.com': JSON.stringify(wpBudgetBytes) })
    const out = await searchOnline('Chicken  Thighs', { fetchText: fn, sites: [BB], mealdb: false })
    rememberSearch(out)
    expect(cachedSearch('chicken thighs')?.results).toHaveLength(2)
    rememberSearch({ ...out, query: 'nothing reached', answered: 0 })
    expect(cachedSearch('nothing reached')).toBeUndefined()
    rememberSearch({ ...out, query: 'mostly failed', answered: 4, total: 13 })
    expect(cachedSearch('mostly failed')).toBeUndefined()
  })

  it('times out', async () => {
    await expect(withTimeout(new Promise(() => {}), 10)).rejects.toThrow('timed out')
    await expect(withTimeout(Promise.resolve(3), 10)).resolves.toBe(3)
  })
})

/* ------------------------------------------------------- cache, recents */

describe('cache and recents', () => {
  afterEach(() => localStorage.clear())

  it('is LRU with expiry', () => {
    let t = 0
    const c = createCache<number>(2, 100, () => t)
    c.set('a', 1)
    c.set('b', 2)
    c.get('a')
    c.set('c', 3) // evicts b, the least recently used
    expect(c.get('b')).toBeUndefined()
    expect(c.get('a')).toBe(1)
    t = 500
    expect(c.get('a')).toBeUndefined()
    expect(queryKey('  Vegan   Chili ')).toBe('vegan chili')
  })

  it('keeps recent searches newest first, once each, at most 8', () => {
    addRecent('vegan')
    addRecent('cookies')
    addRecent('Vegan ')
    expect(getRecents()).toEqual(['Vegan', 'cookies'])
    for (let i = 0; i < 10; i++) addRecent('q' + i)
    expect(getRecents()).toHaveLength(8)
    expect(removeRecent('q9')[0]).toBe('q8')
    expect(clearRecents()).toEqual([])
    expect(getRecents()).toEqual([])
  })

  it('builds search-elsewhere links', () => {
    expect(withRecipe('chicken thighs')).toBe('chicken thighs recipe')
    expect(withRecipe('vegan recipes')).toBe('vegan recipes')
    const links = Object.fromEntries(ELSEWHERE.map((e) => [e.id, e.url('mac & cheese')]))
    expect(links.google).toBe('https://www.google.com/search?q=mac%20%26%20cheese%20recipe')
    expect(links.youtube).toBe('https://www.youtube.com/results?search_query=mac%20%26%20cheese%20recipe')
    expect(links.tiktok).toBe('https://www.tiktok.com/search?q=mac%20%26%20cheese%20recipe')
    expect(links.pinterest).toBe('https://www.pinterest.com/search/pins/?q=mac%20%26%20cheese%20recipe')
    expect(links.allrecipes).toBe('https://www.allrecipes.com/search?q=mac%20%26%20cheese')
  })
})

/* ------------------------------------------------------------- preview */

describe('loadRecipe', () => {
  const wp = parseWpPosts(wpBudgetBytes, BB)[0]

  it("reads a blog post's recipe card with link import's reader", async () => {
    const fetchText = vi.fn(async () => wpRecipePage)
    const r = await loadRecipe(wp, { fetchText, native: true })
    expect(fetchText).toHaveBeenCalledWith('https://www.budgetbytes.com/crispy-baked-chicken-thighs/')
    expect(r.title).toBe('Crispy Baked Chicken Thighs')
    expect(r.ingredients).toHaveLength(6)
    expect(r.steps).toHaveLength(3)
    expect(r).toMatchObject({ servings: 4, prepMinutes: 5, cookMinutes: 40, totalMinutes: 45, sourceName: 'Budget Bytes', sourceUrl: wp.url })
    // opened once, then from memory
    expect(cachedRecipe(wp)?.title).toBe('Crispy Baked Chicken Thighs')
    await loadRecipe(wp, { fetchText, native: true })
    expect(fetchText).toHaveBeenCalledTimes(1)
  })

  it('says when a page has no recipe, and tells a blocked browser from an unreachable site', async () => {
    const story = { ...wp, key: 'https://budgetbytes.com/lisbon', url: 'https://www.budgetbytes.com/lisbon/' }
    await expect(loadRecipe(story, { fetchText: async () => wpStoryPage, native: true })).rejects.toMatchObject({ kind: 'norecipe' })
    const other = { ...wp, key: 'https://budgetbytes.com/other', url: 'https://www.budgetbytes.com/other/' }
    const cors = async () => {
      throw new Error("Couldn't load budgetbytes.com from the browser (many sites block this).")
    }
    await expect(loadRecipe(other, { fetchText: cors, native: false })).rejects.toMatchObject({ kind: 'blocked' })
    await expect(loadRecipe(other, { fetchText: cors, native: false, proxy: true })).rejects.toMatchObject({ kind: 'unreachable' })
    const refused = async () => {
      throw new Error('budgetbytes.com refused the request (HTTP 403).')
    }
    await expect(loadRecipe(other, { fetchText: refused, native: false })).rejects.toBeInstanceOf(PreviewError)
    await expect(loadRecipe(other, { fetchText: refused, native: false })).rejects.toMatchObject({ kind: 'unreachable' })
  })

  it('uses a whole meal as is, and looks up a meal a filter only named', async () => {
    const [whole, , partial] = mealResults([mealdbSearch, mealdbFilterChicken])
    const none = vi.fn(async () => '')
    expect((await loadRecipe(whole, { fetchText: none, native: true })).ingredients).toHaveLength(9)
    expect(none).not.toHaveBeenCalled()
    const lookup = vi.fn(async () => JSON.stringify(mealdbLookupCouscous))
    const r = await loadRecipe(partial, { fetchText: lookup, native: true })
    expect(lookup).toHaveBeenCalledWith('https://www.themealdb.com/api/json/v1/1/lookup.php?i=52850')
    expect(r).toMatchObject({ title: 'Chicken Couscous', cuisine: 'Moroccan', sourceName: 'TheMealDB' })
    expect(r.ingredients.map((i) => i.raw)).toContain('handful coriander')
  })
})
