import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  apiError, balancedJson, clock, initialData, parseAge, parseApiSearch, parseApiVideos, parseChapters, parseDuration, parseResultsPage,
  parseViews, unescapeJs, viewsLabel, ageLabel, YouTubePageError,
} from './youtube'
import { decide, isCompilation, lengthFit, rankVideos, scoreVideo } from './rank'
import { alternativeSearches, dishName, knownCreator, mainIngredient, searchQueries, sourceVideo } from './query'
import { embedUrl, failureOf, makeEmbedFrame } from './player'
import {
  apiBadKeyAnswer, apiQuotaAnswer, apiSearchAnswer, apiVideosAnswer, consentPage, FOLD, foldPage, MISO, misoPage, phoneResultsPage,
  resultsPageWindow, TUSCAN, TUSCAN_DESCRIPTION, TUSCAN_LOCKUP, TUSCAN_SHORTS, tuscanPage, tuscanWatchPage, videoRenderer,
} from './fixtures'
import type { Video } from './types'
import type { Ingredient } from '../../types'

const ing = (raw: string, name = raw): Ingredient => ({ id: raw, raw, name, quantity: null, unit: null })

/* ------------------------------------------------------------------------------------------------ the page */

describe('reading the results page', () => {
  it('finds ytInitialData in each way pages write it', () => {
    expect(initialData(tuscanPage)?.estimatedResults).toBe('2417734')
    expect(initialData(resultsPageWindow('x', [videoRenderer(TUSCAN.best)]))?.targetId).toBe('search-page')
    const phone = initialData(phoneResultsPage('q', [TUSCAN.best]))
    expect(phone && JSON.stringify(phone)).toContain(TUSCAN.best.id)
  })

  it('reads balanced JSON with braces inside strings', () => {
    const s = 'x = {"a":"}{","b":{"c":"\\"}"}};rest'
    expect(JSON.parse(balancedJson(s, 4)!)).toEqual({ a: '}{', b: { c: '"}' } })
    expect(balancedJson('{"open": 1', 0)).toBeNull()
    expect(unescapeJs('\\x7b\\x22a\\x22:\\u00e9\\x7d')).toBe('{"a":é}')
  })

  it('lists the videos in page order, ads left out, shelves and Shorts included', () => {
    const vids = parseResultsPage(tuscanPage)
    const ids = vids.map((v) => v.id)
    expect(ids).not.toContain('aDvErTiSe01')
    expect(ids.slice(0, 3)).toEqual([TUSCAN.salmon.id, TUSCAN.best.id, TUSCAN.pasta.id])
    expect(ids).toContain(TUSCAN_SHORTS.a)
    expect(ids).toContain(TUSCAN_SHORTS.b)
    expect(ids).toContain(TUSCAN.italian.id) // inside "People also watched"
    expect(ids).toContain(TUSCAN_LOCKUP.id) // the newer lockup item
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('reads each field', () => {
    const vids = parseResultsPage(tuscanPage)
    const best = vids.find((v) => v.id === TUSCAN.best.id)!
    expect(best).toMatchObject({ title: TUSCAN.best.title, channel: 'Cafe Delites', seconds: 632, views: 2134567, ageDays: 3 * 365 })
    expect(best.snippet).toContain('creamy Tuscan chicken')
    expect(vids.find((v) => v.id === TUSCAN.live.id)?.live).toBe(true)
    expect(vids.find((v) => v.id === TUSCAN.long.id)?.seconds).toBe(2 * 3600 + 14 * 60 + 5)
    const short = vids.find((v) => v.id === TUSCAN_SHORTS.a)!
    expect(short).toMatchObject({ short: true, title: 'Tuscan chicken in 60 seconds', views: 1_200_000 })
    expect(vids.find((v) => v.id === TUSCAN_SHORTS.b)).toMatchObject({ short: true, views: 845_000 })
    expect(vids.find((v) => v.id === TUSCAN_LOCKUP.id)).toMatchObject({ channel: 'Low Carb Life', seconds: 724, views: 1_100_000, ageDays: 365 })
  })

  it('reads the phone page', () => {
    const vids = parseResultsPage(phoneResultsPage('q', [TUSCAN.best, TUSCAN.pasta]))
    expect(vids.map((v) => v.id)).toEqual([TUSCAN.best.id, TUSCAN.pasta.id])
    expect(vids[0]).toMatchObject({ channel: 'Cafe Delites', seconds: 632 })
  })

  it('says why a page has no results', () => {
    expect(() => parseResultsPage(consentPage)).toThrow(YouTubePageError)
    try {
      parseResultsPage(consentPage)
    } catch (e) {
      expect((e as YouTubePageError).kind).toBe('consent')
    }
    expect(() => parseResultsPage('<html><body>Our systems have detected unusual traffic</body></html>')).toThrow(/bot check/)
    expect(() => parseResultsPage('<html></html>')).toThrow(/no results/)
  })

  it('survives broken items', () => {
    const html = tuscanPage.replace(`"videoId":"${TUSCAN.pasta.id}"`, '"videoId":"bad"')
    const ids = parseResultsPage(html).map((v) => v.id)
    expect(ids).not.toContain('bad')
    expect(ids).toContain(TUSCAN.best.id)
  })
})

describe('numbers in titles and counts', () => {
  it('reads durations, views and ages', () => {
    expect(parseDuration('10:32')).toBe(632)
    expect(parseDuration('1:02:03')).toBe(3723)
    expect(parseDuration('PT1H2M3S')).toBe(3723)
    expect(parseDuration('PT45S')).toBe(45)
    expect(parseDuration('LIVE')).toBeUndefined()
    expect(parseViews('1,234,567 views')).toBe(1234567)
    expect(parseViews('1.2M views')).toBe(1_200_000)
    expect(parseViews('12K views')).toBe(12_000)
    expect(parseViews('No views')).toBe(0)
    expect(parseViews('1 view')).toBe(1)
    expect(parseAge('Streamed 2 months ago')).toBe(60)
    expect(parseAge('5 days ago')).toBe(5)
    expect(parseAge('3 hours ago')).toBe(0)
  })

  it('writes them back for the cards', () => {
    expect(clock(632)).toBe('10:32')
    expect(clock(3723)).toBe('1:02:03')
    expect(viewsLabel(2134567)).toBe('2.1M views')
    expect(viewsLabel(845_000)).toBe('845K views')
    expect(viewsLabel(1)).toBe('1 view')
    expect(ageLabel(3 * 365)).toBe('3 years ago')
    expect(ageLabel(45)).toBe('1 month ago')
  })
})

describe('the Data API', () => {
  it('reads search results, unescaping titles and skipping upcoming premieres', () => {
    const vids = parseApiSearch(apiSearchAnswer)
    expect(vids.map((v) => v.id)).toEqual([TUSCAN.salmon.id, TUSCAN.best.id])
    expect(vids[1].snippet).toContain('garlic & sun-dried')
  })

  it('reads lengths, views and descriptions', () => {
    const d = parseApiVideos(apiVideosAnswer)
    expect(d.get(TUSCAN.best.id)).toMatchObject({ seconds: 632, views: 2134567 })
    expect(parseChapters(d.get(TUSCAN.best.id)?.description, 632)).toHaveLength(6)
  })

  it('explains key problems', () => {
    expect(apiError(apiQuotaAnswer)).toMatch(/today/)
    expect(apiError(apiBadKeyAnswer)).toMatch(/didn’t accept/)
    expect(apiError(apiSearchAnswer)).toBeNull()
  })
})

describe('chapters', () => {
  it('reads chapters from a description', () => {
    const ch = parseChapters(TUSCAN_DESCRIPTION, 632)
    expect(ch[0]).toEqual({ at: 0, title: 'Intro' })
    expect(ch[1]).toEqual({ at: 42, title: 'Season and sear the chicken' })
    expect(ch.at(-1)).toEqual({ at: 555, title: 'Taste test' })
  })

  it('takes the usual ways of writing them', () => {
    const d = '(0:00) Start\n(1:30) - Dough\n12:05 | Shape\n1:01:00 Bake'
    expect(parseChapters(d).map((c) => c.at)).toEqual([0, 90, 725, 3660])
  })

  it('needs YouTube’s rules: from 0:00, three or more, in order', () => {
    expect(parseChapters('1:00 Dough\n2:00 Shape\n3:00 Bake')).toEqual([])
    expect(parseChapters('0:00 Intro\n2:00 Bake')).toEqual([])
    expect(parseChapters('Bake 25 minutes at 400F\nRest 5 min')).toEqual([])
    expect(parseChapters(undefined)).toEqual([])
    // timestamps past the end are dropped
    expect(parseChapters('0:00 a\n1:00 b\n2:00 c\n9:00 d', 300)).toHaveLength(3)
  })

  it('reads a watch page description', async () => {
    const { parseYouTubeWatch } = await import('../social')
    const w = parseYouTubeWatch(tuscanWatchPage)
    expect(parseChapters(w?.caption, 632)).toHaveLength(6)
  })
})

/* ------------------------------------------------------------------------------------------------ ranking */

const v = (title: string, extra: Partial<Video> = {}): Video => ({ id: (title + 'xxxxxxxxxxx').replace(/\W/g, 'x').slice(0, 11), title, seconds: 600, views: 100_000, ageDays: 400, ...extra })

describe('scoring a video against the dish', () => {
  const ctx = { title: 'Creamy Tuscan Chicken' }

  it('matches when the title names the whole dish', () => {
    const s = scoreVideo(v('The BEST Creamy Tuscan Chicken Recipe | One Pan Dinner'), ctx)
    expect(s.exact).toBe(true)
    expect(s.match).toBe(1)
    expect(s.extras).toBe(0)
  })

  it('reads words the way people write them', () => {
    expect(scoreVideo(v('TUSCAN CHICKEN - creamy & garlicky!!'), ctx).match).toBeGreaterThan(0.9)
    expect(scoreVideo(v('Crock Pot Salsa Chicken'), { title: 'Slow Cooker Salsa Chicken' }).exact).toBe(true)
  })

  it('is not this recipe with another protein, as a compilation, or live', () => {
    expect(scoreVideo(v('Creamy Tuscan Salmon'), ctx).exact).toBe(false)
    expect(scoreVideo(v('5 Easy Chicken Dinners (Tuscan Chicken and more)'), ctx).exact).toBe(false)
    expect(scoreVideo(v('Creamy Tuscan Chicken', { live: true }), ctx).exact).toBe(false)
  })

  it('needs every telling word, not just the protein', () => {
    expect(scoreVideo(v('Easy Creamy Chicken'), ctx).exact).toBe(false)
    expect(scoreVideo(v('Lemon Chicken'), { title: 'Smoked Paprika Lentil Soup' }).match).toBe(0)
  })

  it('counts extra dish words against a video', () => {
    const plain = scoreVideo(v('Creamy Tuscan Chicken'), ctx)
    const pasta = scoreVideo(v('Creamy Tuscan Chicken Pasta Bake with Broccoli'), ctx)
    expect(pasta.extras).toBe(3)
    expect(pasta.score).toBeLessThan(plain.score)
  })

  it('prefers 2 to 40 minutes; Shorts and streams lower', () => {
    expect(lengthFit({ seconds: 600 })).toBe(1)
    expect(lengthFit({ seconds: 45 })).toBeLessThan(lengthFit({ seconds: 600 }))
    expect(lengthFit({ short: true })).toBeLessThan(lengthFit({ seconds: 300 }))
    expect(lengthFit({ seconds: 3 * 3600 })).toBeLessThan(lengthFit({ seconds: 30 * 60 }))
    expect(lengthFit({ live: true })).toBeLessThan(lengthFit({ short: true }))
    // a technique can be short
    expect(lengthFit({ seconds: 90 }, 'technique')).toBe(1)
  })

  it('uses views and recency only to break ties', () => {
    const popular = scoreVideo(v('Creamy Tuscan Chicken', { views: 5_000_000, ageDays: 30 }), ctx)
    const quiet = scoreVideo(v('Creamy Tuscan Chicken', { views: 900, ageDays: 3000 }), ctx)
    const offTopic = scoreVideo(v('Lemon Pepper Wings', { views: 50_000_000 }), ctx)
    expect(popular.score).toBeGreaterThan(quiet.score)
    expect(quiet.score).toBeGreaterThan(offTopic.score)
  })

  it('lifts the recipe’s own creator', () => {
    const a = scoreVideo(v('Creamy Tuscan Chicken', { channel: 'Cafe Delites' }), { ...ctx, creator: 'Cafe Delites' })
    const b = scoreVideo(v('Creamy Tuscan Chicken', { channel: 'Someone Else' }), { ...ctx, creator: 'Cafe Delites' })
    expect(a.creator).toBe(true)
    expect(a.score).toBeGreaterThan(b.score)
  })

  it('spots compilations', () => {
    expect(isCompilation('5 Easy Chicken Dinners for Busy Weeknights')).toBe(true)
    expect(isCompilation('3 Ways to Cook Eggplant')).toBe(true)
    expect(isCompilation('Meal Prep for the Week')).toBe(true)
    expect(isCompilation('Creamy Tuscan Chicken')).toBe(false)
    expect(isCompilation('5-Ingredient Pancakes')).toBe(false)
  })
})

describe('deciding whether anything is the recipe', () => {
  it('finds the recipe in a real-looking page, above the salmon YouTube listed first', () => {
    // as the app asks: the dish without its descriptions, the whole title to break ties
    const ranked = rankVideos(parseResultsPage(tuscanPage), { title: dishName('Creamy Tuscan Chicken'), full: 'Creamy Tuscan Chicken' })
    const d = decide(ranked)
    expect(d.kind).toBe('match')
    if (d.kind !== 'match') return
    expect(d.best.video.id).toBe(TUSCAN.best.id)
    const order = ranked.map((s) => s.video.id)
    expect(order.indexOf(TUSCAN.salmon.id)).toBeGreaterThan(order.indexOf(TUSCAN.pasta.id))
    expect(order.indexOf(TUSCAN.live.id)).toBeGreaterThan(order.indexOf(TUSCAN.best.id))
    expect(order.indexOf(TUSCAN.meals.id)).toBeGreaterThan(order.indexOf(TUSCAN.italian.id))
    // the Shorts are in, below the full video
    expect(order.indexOf(TUSCAN_SHORTS.b)).toBeGreaterThan(order.indexOf(TUSCAN.best.id))
    expect(d.more.map((s) => s.video.id)).not.toContain(TUSCAN.best.id)
  })

  it('says so honestly when nothing is this exact recipe, and offers the closest', () => {
    const d = decide(rankVideos(parseResultsPage(misoPage), { title: 'Miso-Glazed Eggplant' }))
    expect(d.kind).toBe('none')
    if (d.kind !== 'none') return
    const ids = d.closest.map((s) => s.video.id)
    expect(ids.length).toBeGreaterThanOrEqual(2)
    expect(ids).toContain(MISO.butter.id)
    // the dish's head word (eggplant) counts most: the eggplant video before the miso salmon
    expect(ids[0]).toBe(MISO.butter.id)
  })

  it('offers nothing as close when nothing is', () => {
    const d = decide(rankVideos([v('How to Change a Tyre'), v('Lofi beats to study to')], { title: 'Miso-Glazed Eggplant' }))
    expect(d).toEqual({ kind: 'none', closest: [] })
  })

  it('judges technique videos by the technique, in the kitchen', () => {
    // the glossary's search, without "how to"; the fitted sheet has the most views but isn't cooking
    const ranked = rankVideos(parseResultsPage(foldPage), { title: 'fold ingredients baking', kind: 'technique' })
    const d = decide(ranked)
    expect(d.kind).toBe('match')
    if (d.kind === 'match') expect(d.best.video.id).toBe(FOLD.basics.id)
    expect(ranked.find((s) => s.video.id === FOLD.laundry.id)?.exact).toBe(false)
    // a technique video must show the technique, not just the dish it's done to
    expect(decide(rankVideos(parseResultsPage(misoPage), { title: 'score eggplant', kind: 'technique' })).kind).toBe('none')
  })
})

/* ------------------------------------------------------------------------------------------------ queries */

describe('what to search for', () => {
  const base = { cuisine: null, sourceUrl: null, originalUrl: null, sourceName: null, author: null, ingredients: [] as Ingredient[] }

  it('uses the recipe’s own YouTube video first', () => {
    expect(sourceVideo({ title: 'Pasta', sourceUrl: 'https://youtu.be/dQw4w9WgXcQ', sourceName: 'Chef' })).toMatchObject({ id: 'dQw4w9WgXcQ', channel: 'Chef' })
    expect(sourceVideo({ title: 'Pasta', sourceUrl: 'https://www.tiktok.com/@a/video/1', originalUrl: 'https://www.youtube.com/shorts/abcdefghijk' })?.id).toBe('abcdefghijk')
    expect(sourceVideo({ title: 'Pasta', sourceUrl: 'https://blog.com/pasta' })).toBeNull()
  })

  it('takes the extras off the dish', () => {
    expect(dishName('The Best Easy Creamy Tuscan Chicken (One Pan)')).toBe('Tuscan Chicken')
    expect(dishName('Chicken Thighs with Garlic Butter Sauce')).toBe('Chicken Thighs')
    expect(dishName("Grandma's Smoked Paprika Lentil Soup with Crispy Kale")).toBe('Smoked Paprika Lentil Soup')
    expect(dishName('Shakshuka')).toBe('Shakshuka')
    expect(dishName('Tomato Basil Soup & Grilled Cheese')).toBe('Tomato Basil Soup')
    expect(dishName('Spaghetti Carbonara | Roman Style')).toBe('Spaghetti Carbonara')
  })

  it('knows creators who make videos, and social handles', () => {
    expect(knownCreator({ sourceName: 'RecipeTin Eats', author: null, sourceUrl: null, originalUrl: null })).toBe('RecipeTin Eats')
    expect(knownCreator({ sourceName: null, author: null, sourceUrl: 'https://www.seriouseats.com/x', originalUrl: null })).toBe('Serious Eats')
    expect(knownCreator({ sourceName: '@weeknight_wok', author: null, sourceUrl: null, originalUrl: null })).toBe('weeknight wok')
    expect(knownCreator({ sourceName: 'Mom', author: 'Grandma Rose', sourceUrl: null, originalUrl: null })).toBeNull()
  })

  it('searches the creator, the title, then how to make it, plus cuisine or the main ingredient', () => {
    expect(searchQueries({ ...base, title: 'Creamy Tuscan Chicken', sourceName: 'Cafe Delites', cuisine: 'Italian-American' })).toEqual([
      'Cafe Delites Creamy Tuscan Chicken',
      'Creamy Tuscan Chicken recipe',
      'how to make Tuscan Chicken',
      'Italian-American Tuscan Chicken recipe',
    ])
    const birria = { ...base, title: 'Birria Tacos', cuisine: 'Tacos', ingredients: [ing('3 lb beef chuck roast', 'beef chuck roast'), ing('6 dried guajillo chiles', 'guajillo chiles')] }
    expect(mainIngredient(birria)).toBe('beef')
    expect(searchQueries(birria)).toContain('beef Birria Tacos recipe')
    expect(mainIngredient({ title: 'Beef Stew', ingredients: [ing('2 lb beef', 'beef')] })).toBeNull()
  })

  it('offers simpler searches and the main technique when nothing matches', () => {
    const alts = alternativeSearches({ ...base, title: 'Miso-Glazed Eggplant', cuisine: 'Japanese' }, { id: 'score', label: 'Score', watch: 'how to score meat' })
    expect(alts.map((a) => a.q)).toEqual(['Japanese Miso-Glazed Eggplant', 'how to score eggplant'])
    const more = alternativeSearches({ ...base, title: 'The Best Creamy Lemon Garlic Butter Salmon', cuisine: 'French' }, { id: 'baste', label: 'Baste', watch: 'how to butter baste steak' })
    expect(more).toHaveLength(3)
    expect(more[0].label).toBe('Lemon Garlic Butter Salmon')
    expect(more.at(-1)?.q).toBe('how to baste salmon')
  })
})

/* ------------------------------------------------------------------------------------------------ player */

describe('the embedded player', () => {
  it('embeds from youtube-nocookie.com with the API on, our origin and the referrer', () => {
    const u = new URL(embedUrl('dQw4w9WgXcQ', { start: 42 }))
    expect(u.origin).toBe('https://www.youtube-nocookie.com')
    expect(u.pathname).toBe('/embed/dQw4w9WgXcQ')
    expect(u.searchParams.get('enablejsapi')).toBe('1')
    expect(u.searchParams.get('playsinline')).toBe('1')
    expect(u.searchParams.get('origin')).toBe(location.origin)
    expect(u.searchParams.get('start')).toBe('42')
    const f = makeEmbedFrame('dQw4w9WgXcQ', 'Tuscan chicken')
    expect(f.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')
    expect(f.allow).toContain('autoplay')
    expect(f.title).toContain('Tuscan chicken')
  })

  it('tells apart why a video can’t play', () => {
    expect(failureOf(150)).toBe('embed')
    expect(failureOf(101)).toBe('embed')
    expect(failureOf(153)).toBe('config')
    expect(failureOf(152)).toBe('config')
    expect(failureOf(100)).toBe('unavailable')
  })
})

/* ------------------------------------------------------------------------------------------------ search */

describe('finding a recipe’s videos', () => {
  beforeEach(() => vi.resetModules())
  afterEach(() => vi.restoreAllMocks())

  it('searches until something matches, then stops', async () => {
    vi.doMock('../platform', async (orig) => ({
      ...(await orig<typeof import('../platform')>()),
      isNative: true,
      fetchText: vi.fn(async (url: string) => (url.includes('miso') ? misoPage : tuscanPage)),
    }))
    const { findRecipeVideos } = await import('./search')
    const platform = await import('../platform')
    const res = await findRecipeVideos({ title: 'Creamy Tuscan Chicken', cuisine: null, sourceUrl: null, originalUrl: null, sourceName: 'Cafe Delites', author: null, ingredients: [] })
    expect(res.decision?.kind).toBe('match')
    // the creator's search and the title's, together; no third once one matched
    expect(res.queries).toEqual(['Cafe Delites Creamy Tuscan Chicken', 'Creamy Tuscan Chicken recipe'])
    expect(vi.mocked(platform.fetchText)).toHaveBeenCalledTimes(2)
  })

  it('keeps looking (within its budget) when nothing matches, and says so', async () => {
    vi.doMock('../platform', async (orig) => ({ ...(await orig<typeof import('../platform')>()), isNative: true, fetchText: vi.fn(async () => misoPage) }))
    const { findRecipeVideos } = await import('./search')
    const res = await findRecipeVideos({ title: 'Miso-Glazed Eggplant', cuisine: 'Japanese', sourceUrl: null, originalUrl: null, sourceName: 'Igloo Kitchen', author: null, ingredients: [] })
    expect(res.decision?.kind).toBe('none')
    expect(res.queries.length).toBe(3)
  })

  it('reports a browser that YouTube turns away', async () => {
    vi.doMock('../platform', async (orig) => ({
      ...(await orig<typeof import('../platform')>()),
      isNative: false,
      fetchText: vi.fn(async () => {
        throw new Error("Couldn't load www.youtube.com from the browser (many sites block this).")
      }),
    }))
    const { findRecipeVideos } = await import('./search')
    const res = await findRecipeVideos({ title: 'Pasta', cuisine: null, sourceUrl: 'https://youtu.be/dQw4w9WgXcQ', originalUrl: null, sourceName: null, author: null, ingredients: [] })
    expect(res.problem).toBe('web')
    expect(res.source?.id).toBe('dQw4w9WgXcQ')
    expect(res.decision).toBeNull()
  })
})
