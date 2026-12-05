// Query understanding, relevance and per-site status (query.ts, rank.ts, status.ts), with the owner's real search.
import { afterEach, describe, expect, it } from 'vitest'
import { analyzeQuery, fallbackQueries, normQuery, proteinConflict, proteinsIn } from './query'
import { judge, mentions } from './rank'
import { mergeResults, appendMerged } from './merge'
import { isRoundup, stem, words } from './text'
import { parseWpPosts, readWpPosts } from './wordpress'
import { classifyFailure, clearSearchLog, historyFor, searchLog, SourceError, statusLabel, tally } from './status'
import { logOutcome, searchOnline } from './search'
import type { WpSite } from './sites'
import { captchaPage, wpDisabled, wpPinchCrockpot, wpSalsaChicken } from './fixtures'

const POY: WpSite = { host: 'pinchofyum.com', name: 'Pinch of Yum' }
const OWNER = 'CrockPot salsa chicken'
const titles = (rs: { title: string }[]) => rs.map((r) => r.title)
const toks = (s: string) => words(s).map(stem)

/* ------------------------------------------------------------- synonyms */

describe('query understanding', () => {
  it('normalises case, spaces, quotes and minus signs', () => {
    expect(normQuery('  CrockPot   Salsa  CHICKEN ')).toBe('crockpot salsa chicken')
    expect(normQuery('“mac & cheese” -spicy')).toBe('mac & cheese spicy')
  })

  it('reads every spelling of a slow cooker as one thing, a method', () => {
    for (const q of ['CrockPot salsa chicken', 'crock pot salsa chicken', 'Crock-Pot salsa chicken', 'slow cooker salsa chicken']) {
      const info = analyzeQuery(q)
      expect(info.concepts.map((c) => c.role)).toEqual(['method', 'word', 'protein'])
      expect(info.concepts[0].group?.[0]).toBe('slow cooker')
      expect(info.proteins).toEqual(['chicken'])
    }
  })

  it('matches a synonym in a title however it is written', () => {
    const [crock] = analyzeQuery('crockpot').concepts
    for (const t of ['Easy Crock-Pot Chili', 'Crock Pot Chili', 'CROCKPOT CHILI', 'Slow Cooker Chili', 'Slow-Cooker Chili', 'Crockpots 101']) {
      expect(mentions(toks(t), crock)).toBe(true)
    }
    expect(mentions(toks('Pot Roast in a Dutch Oven'), crock)).toBe(false)
    const pairs: [string, string][] = [
      ['instant pot ribs', 'Pressure Cooker Ribs'],
      ['pressure cooker ribs', 'Instant Pot Ribs'],
      ['airfryer wings', 'Air Fryer Wings'],
      ['air fryer wings', 'Air-Fried Wings'],
      ['BBQ chicken', 'Barbecue Chicken'],
      ['barbecue chicken', 'Barbeque Chicken'],
      ['mac and cheese', 'Baked Macaroni and Cheese'],
      ['macaroni cheese', 'Mac & Cheese'],
      ['mac n cheese', "Mac 'n' Cheese"],
      ['prawn curry', 'Shrimp Curry'],
    ]
    for (const [q, t] of pairs) {
      const [c] = analyzeQuery(q).concepts
      expect(mentions(toks(t), c), `${q} -> ${t}`).toBe(true)
    }
  })

  it('plans simpler searches for a site that finds little', () => {
    expect(fallbackQueries(analyzeQuery(OWNER))).toEqual(['slow cooker salsa chicken', 'salsa chicken'])
    expect(fallbackQueries(analyzeQuery('slow cooker salsa chicken'))).toEqual(['crock pot salsa chicken', 'salsa chicken'])
    expect(fallbackQueries(analyzeQuery('Instant Pot butter chicken'))).toEqual(['pressure cooker butter chicken', 'butter chicken'])
    expect(fallbackQueries(analyzeQuery('creamy tuscan garlic chicken'))).toEqual(['tuscan chicken'])
    expect(fallbackQueries(analyzeQuery('easy mac & cheese'))).toEqual(['macaroni and cheese'])
    // nothing simpler to try
    expect(fallbackQueries(analyzeQuery('chicken thighs'))).toEqual([])
    expect(fallbackQueries(analyzeQuery('crockpot chicken'))).toEqual(['slow cooker chicken'])
    expect(fallbackQueries(analyzeQuery('soup'))).toEqual([])
  })
})

/* ------------------------------------------------------------- proteins */

describe('proteins', () => {
  it('knows the protein of a dish, carnitas included', () => {
    expect(proteinsIn(toks('Easy Crockpot Carnitas'))).toEqual(['pork'])
    expect(proteinsIn(toks('Carne Asada Tacos'))).toEqual(['beef'])
    expect(proteinsIn(toks('Garlic Butter Prawns'))).toEqual(['shrimp'])
    expect(proteinsIn(toks('Chicken and Shrimp Paella')).sort()).toEqual(['chicken', 'shrimp'])
    expect(proteinsIn(toks('Hamburger Buns'))).toEqual([])
  })

  it('spots a title about another protein, both ways', () => {
    expect(proteinConflict(['chicken'], ['pork'])).toBe(true)
    expect(proteinConflict(['pork'], ['chicken'])).toBe(true)
    expect(proteinConflict(['chicken'], ['chicken', 'pork'])).toBe(false) // "Chicken Carnitas"
    expect(proteinConflict(['chicken'], [])).toBe(false)
    expect(proteinConflict(['fish'], ['salmon'])).toBe(false)
    expect(proteinConflict(['seafood'], ['shrimp'])).toBe(false)
    expect(proteinConflict(['veg'], ['beef'])).toBe(true)
    expect(proteinConflict(['veg'], ['tofu'])).toBe(false)
  })

  it('drops other proteins, keeps vegan versions for vegan searches', () => {
    expect(judge({ title: 'Easy Crockpot Carnitas' }, 'salsa chicken')).toMatchObject({ keep: false, why: 'protein' })
    expect(judge({ title: 'Crockpot Chicken Tacos' }, 'carnitas')).toMatchObject({ keep: false, why: 'protein' })
    expect(judge({ title: 'Garlic Shrimp Pasta' }, 'beef pasta')).toMatchObject({ keep: false, why: 'protein' })
    expect(judge({ title: 'Beef Chili' }, 'vegan chili')).toMatchObject({ keep: false, why: 'protein' })
    expect(judge({ title: 'Vegan Buffalo Cauliflower' }, 'buffalo chicken')).toMatchObject({ keep: false, why: 'protein' })
    expect(judge({ title: 'Three Bean Chili' }, 'vegan chili').keep).toBe(true)
    expect(judge({ title: 'Chicken Carnitas' }, 'chicken tacos').keep).toBe(true)
  })
})

/* ------------------------------------------------------------- roundups */

describe('roundups', () => {
  it('spots collection posts however they are titled', () => {
    for (const t of [
      'Favorite Mexican Crockpot Recipes',
      'Our Favourite Slow Cooker Recipes',
      'The Best Chicken Recipes',
      'Easy Weeknight Dinner Ideas',
      'Holiday Cookie Roundup',
      'Fall Round-Up',
      'Weekly Meal Plan',
      'Thanksgiving Menu',
      'Holiday Gift Guide',
      'What to Serve with Chili',
      'What to Make with Leftover Ham',
      '10 Ways to Use Zucchini',
      'Easy Freezer Meals',
      'Meals for Two',
      '12 Cozy Soups',
    ]) {
      expect(isRoundup(t), t).toBe(true)
    }
  })

  it('keeps recipes, even ones with a number or "recipe" in the title', () => {
    for (const t of [
      'Crockpot Mexican Chicken',
      'My Favorite Chocolate Chip Cookies',
      'The Best Banana Bread Recipe',
      '5 Ingredient Peanut Butter Cookies',
      '30 Minute Chicken Fajitas',
      'Meal Prep Burrito Bowls',
      'One Pot Chili',
    ]) {
      expect(isRoundup(t), t).toBe(false)
    }
  })
})

/* --------------------------------------------------------- the owner's search */

describe('"CrockPot salsa chicken" (the owner\'s phone)', () => {
  const poy = parseWpPosts(wpPinchCrockpot, POY)

  it('reads the four results it got', () => {
    expect(titles(poy)).toEqual(['Easy Crockpot Carnitas', 'Jalapeño Lime Chicken Soup', 'Favorite Mexican Crockpot Recipes', 'Crockpot Mexican Chicken'])
  })

  it('drops the carnitas (pork) and the roundup; Crockpot Mexican Chicken ranks first', () => {
    const v = Object.fromEntries(poy.map((r) => [r.title, judge(r, OWNER)]))
    expect(v['Easy Crockpot Carnitas']).toMatchObject({ keep: false, why: 'protein' })
    expect(v['Favorite Mexican Crockpot Recipes']).toMatchObject({ keep: false, why: 'roundup' })
    const top = v['Crockpot Mexican Chicken']
    const soup = v['Jalapeño Lime Chicken Soup']
    expect(top.keep && soup.keep).toBe(true)
    expect(top.score).toBeGreaterThan(0.5)
    expect(top.score).toBeGreaterThan(soup.score)
    expect(titles(mergeResults([poy], OWNER))).toEqual(['Crockpot Mexican Chicken', 'Jalapeño Lime Chicken Soup'])
  })

  it('ranks on titles alone too (no excerpts)', () => {
    const bare = poy.map((r) => ({ ...r, excerpt: undefined }))
    expect(titles(mergeResults([bare], OWNER))).toEqual(['Crockpot Mexican Chicken', 'Jalapeño Lime Chicken Soup'])
  })

  it('ranks titles with the dish word (salsa) above those sharing only the protein or method', () => {
    const score = (title: string) => judge({ title }, OWNER).score
    expect(score('Salsa Verde Chicken')).toBeGreaterThan(score('Crockpot Mexican Chicken'))
    expect(score('Crockpot Mexican Chicken')).toBeGreaterThan(score('Chicken Fajitas'))
    expect(score('Salsa Verde Chicken')).toBeGreaterThan(score('Slow Cooker Chicken Peanut Noodles'))
    expect(judge({ title: 'Chicken Fajitas' }, OWNER).keep).toBe(true)
  })

  it('scores a title with every concept highest, whichever spelling it uses', () => {
    for (const t of ['Crockpot Salsa Chicken', 'Slow Cooker Salsa Chicken', 'Crock-Pot Salsa Chicken Tacos']) {
      expect(judge({ title: t }, OWNER).score, t).toBeGreaterThan(0.9)
    }
    // a side with no chicken anywhere is too loose
    expect(judge({ title: 'Homemade Salsa' }, OWNER).keep).toBe(false)
    expect(judge({ title: 'Chocolate Chip Cookies' }, OWNER)).toMatchObject({ keep: false, why: 'offtopic' })
  })
})

/* ------------------------------------------------------------- the search */

function fakeSites(routes: Record<string, (search: string, url: URL) => Promise<string> | string>) {
  const calls: string[] = []
  const fetchText = async (url: string) => {
    calls.push(url)
    const u = new URL(url)
    const route = routes[u.host]
    if (!route) throw new Error(`Couldn't reach ${u.host} (Unable to resolve host "${u.host}": No address associated with hostname). Check your connection and try again.`)
    return route(u.searchParams.get('search') ?? u.searchParams.get('s') ?? '', u)
  }
  return { fetchText, calls }
}

const site = (host: string, name: string): WpSite => ({ host, name })

describe('searchOnline with the owner\'s query', () => {
  afterEach(() => clearSearchLog())

  const sites = [
    site('pinchofyum.com', 'Pinch of Yum'),
    site('www.budgetbytes.com', 'Budget Bytes'),
    site('www.gimmesomeoven.com', 'Gimme Some Oven'),
    site('www.recipetineats.com', 'RecipeTin Eats'),
    site('cafedelites.com', 'Cafe Delites'),
    site('slow.example', 'Slow'),
    site('gone.example', 'Gone'),
    site('picky.example', 'Picky'),
    site('closed.example', 'Closed'),
    site('ratelimited.example', 'Busy'),
  ]
  const json = (v: unknown) => JSON.stringify(v)
  const { fetchText, calls } = fakeSites({
    'pinchofyum.com': (q) => json(q === 'crockpot salsa chicken' ? wpPinchCrockpot : q === 'salsa chicken' ? wpSalsaChicken.pinchCore : []),
    'www.budgetbytes.com': (q) => json(q === 'slow cooker salsa chicken' ? wpSalsaChicken.budgetbytes : q === 'salsa chicken' ? wpSalsaChicken.budgetbytesCore : []),
    'www.gimmesomeoven.com': (q) => json(q === 'crockpot salsa chicken' ? wpSalsaChicken.gimme : []),
    'www.recipetineats.com': () => Promise.reject(new Error('www.recipetineats.com refused the request (HTTP 403).')),
    'cafedelites.com': () => captchaPage,
    'slow.example': () => new Promise<string>(() => {}),
    // trips over _fields (HTTP 400), answers without it
    'picky.example': (q, u) => (u.searchParams.has('_fields') ? Promise.reject(new Error('picky.example refused the request (HTTP 400).')) : json(q === 'salsa chicken' ? [] : [])),
    'closed.example': () => json(wpDisabled),
    'ratelimited.example': () => Promise.reject(new Error('ratelimited.example refused the request (HTTP 429).')),
    'www.themealdb.com': () => json({ meals: null }),
  })

  it('finds the real matches on other sites, ranks them first, and says how each site did', async () => {
    const out = await searchOnline(OWNER, { fetchText, sites, timeoutMs: 120 })
    const top = titles(out.results)
    expect(top).not.toContain('Easy Crockpot Carnitas')
    expect(top).not.toContain('Favorite Mexican Crockpot Recipes')
    // full matches first, one site at a time
    expect(top.slice(0, 2).sort()).toEqual(['Crock-Pot Salsa Chicken Tacos', 'Slow Cooker Salsa Chicken'])
    expect(top.indexOf('Crockpot Mexican Chicken')).toBeLessThan(top.indexOf('Jalapeño Lime Chicken Soup'))
    expect(new Set(out.results.slice(0, 3).map((r) => r.site)).size).toBe(3)

    // the simpler searches went to the sites that found little
    const searched = (host: string) => calls.filter((c) => c.includes(host)).map((c) => new URL(c).searchParams.get('search'))
    expect(searched('www.budgetbytes.com')).toEqual(['crockpot salsa chicken', 'slow cooker salsa chicken', 'salsa chicken'])
    expect(searched('pinchofyum.com')).toEqual(['crockpot salsa chicken', 'slow cooker salsa chicken', 'salsa chicken'])

    const st = Object.fromEntries(out.statuses.map((s) => [s.name, s]))
    expect(statusLabel(st['Pinch of Yum'])).toBe('3 found')
    expect(st['Pinch of Yum'].hidden).toBe(2)
    expect(statusLabel(st['Budget Bytes'])).toBe('2 found')
    expect(statusLabel(st['Gimme Some Oven'])).toBe('1 found')
    expect(st['RecipeTin Eats']).toMatchObject({ state: 'blocked', detail: 'HTTP 403' })
    expect(st['Cafe Delites']).toMatchObject({ state: 'blocked', detail: 'captcha page' })
    expect(st['Slow']).toMatchObject({ state: 'slow' })
    expect(statusLabel(st['Slow'])).toBe('Too slow')
    expect(st['Gone']).toMatchObject({ state: 'unreachable', detail: 'site not found (DNS)' })
    expect(statusLabel(st['Gone'])).toBe('Not reachable')
    expect(st['Picky']).toMatchObject({ state: 'none', count: 0, detail: 'answered without _fields' })
    expect(statusLabel(st['Picky'])).toBe('0 found')
    // asked once with _fields, then without, for the search and both simpler ones
    expect(st['Picky'].requests).toBe(4)
    expect(st['Closed']).toMatchObject({ state: 'blocked', detail: 'API closed (rest_disabled)' })
    expect(st['Busy']).toMatchObject({ state: 'blocked', detail: 'HTTP 429' })
    expect(st['TheMealDB'].state).toBe('none')
    expect(tally(out.statuses)).toEqual({ answered: 5, blocked: 4, slow: 1, unreachable: 1, pending: 0 })

    // remembered in memory for the "Where we look" list
    logOutcome(out)
    expect(searchLog()[0]).toMatchObject({ query: OWNER, results: out.results.length })
    expect(historyFor('cafedelites.com', searchLog())).toEqual(['blocked'])
  })

  it('keeps what is on screen in place while ranking the rest again', () => {
    const poy = parseWpPosts(wpPinchCrockpot, POY)
    const shown = mergeResults([poy, []], OWNER)
    const bb = parseWpPosts(wpSalsaChicken.budgetbytesCore, site('www.budgetbytes.com', 'Budget Bytes'))
    // nothing scrolled: only the first result stays put; the better newcomers go right after it
    expect(titles(appendMerged(shown, [poy, bb], OWNER, 1))).toEqual([
      'Crockpot Mexican Chicken', 'Slow Cooker Salsa Chicken', 'Salsa Chicken Rice Bowls', 'Jalapeño Lime Chicken Soup',
    ])
    // keep everything shown: newcomers after it
    expect(titles(appendMerged(shown, [poy, bb], OWNER))).toEqual([
      'Crockpot Mexican Chicken', 'Jalapeño Lime Chicken Soup', 'Slow Cooker Salsa Chicken', 'Salsa Chicken Rice Bowls',
    ])
  })
})

/* ---------------------------------------------------------------- status */

describe('status classification', () => {
  it("reads lib/platform's errors", () => {
    const c = (m: string) => {
      const f = classifyFailure(new Error(m), 8000)
      return [f.state, f.detail]
    }
    expect(c('www.x.com refused the request (HTTP 403).')).toEqual(['blocked', 'HTTP 403'])
    expect(c('www.x.com refused the request (HTTP 401).')).toEqual(['blocked', 'HTTP 401'])
    expect(c('www.x.com refused the request (HTTP 429).')).toEqual(['blocked', 'HTTP 429'])
    expect(c('www.x.com refused the request (HTTP 404).')).toEqual(['unreachable', 'HTTP 404'])
    expect(c('www.x.com refused the request (HTTP 503).')).toEqual(['unreachable', 'HTTP 503'])
    expect(c('timed out')).toEqual(['slow', 'no answer in 8 s'])
    expect(c("Couldn't reach x.com (java.net.SocketTimeoutException: timeout). Check your connection and try again.")).toEqual(['slow', 'no answer in 8 s'])
    expect(c("Couldn't reach x.com (Unable to resolve host \"x.com\"). Check your connection and try again.")).toEqual(['unreachable', 'site not found (DNS)'])
    expect(c("Couldn't reach x.com (javax.net.ssl.SSLHandshakeException: bad cert). Check your connection.")).toEqual(['unreachable', 'secure connection failed'])
    expect(c("Couldn't load x.com from the browser (many sites block this). Add a CORS proxy in Settings, use the Android app, or paste the recipe text instead.")).toEqual(['blocked', 'browser blocked (CORS)'])
    expect(c("You're offline, so x.com can't be loaded right now.")).toEqual(['unreachable', 'offline'])
    // worth asking again without _fields
    expect(classifyFailure(new Error('x refused the request (HTTP 400).')).retry).toBe(true)
    expect(classifyFailure(new Error('x refused the request (HTTP 403).')).retry).toBe(false)
  })

  it('reads answers that are not results', () => {
    const fail = (body: unknown) => {
      try {
        readWpPosts(body, POY)
      } catch (e) {
        return e instanceof SourceError ? [e.state, e.detail] : ['threw', String(e)]
      }
      return ['ok']
    }
    expect(fail(captchaPage)).toEqual(['blocked', 'captcha page'])
    expect(fail('<!DOCTYPE html><html><body>Welcome to our blog</body></html>')).toEqual(['blocked', 'web page, not results'])
    expect(fail(JSON.stringify(wpDisabled))).toEqual(['blocked', 'API closed (rest_disabled)'])
    expect(fail(JSON.stringify({ code: 'rest_no_route', message: 'No route', data: { status: 404 } }))).toEqual(['unreachable', 'rest_no_route'])
    expect(fail('')).toEqual(['unreachable', 'empty answer'])
    expect(fail('[]')).toEqual(['ok'])
    // a PHP notice printed before the JSON is skipped
    expect(readWpPosts(`<br />\n<b>Deprecated</b>: something in plugin.php<br />\n${JSON.stringify(wpPinchCrockpot)}`, POY)).toHaveLength(4)
  })

  it('labels each state', () => {
    expect(statusLabel({ state: 'found', count: 4 })).toBe('4 found')
    expect(statusLabel({ state: 'none', count: 0 })).toBe('0 found')
    expect(statusLabel({ state: 'blocked', count: 0 })).toBe('Blocked')
    expect(statusLabel({ state: 'slow', count: 0 })).toBe('Too slow')
    expect(statusLabel({ state: 'unreachable', count: 0 })).toBe('Not reachable')
  })
})
