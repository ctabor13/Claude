import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CART_BASE, WalmartLinkError, cartUrl, cleanTitle, isWalmartShare, itemFromUrl, linksIn, livePick, matchKey,
  parseWalmartLink, receiveWalmartShare, resolveWalmartLink, searchUrl, titleFromSlug, useWalmart,
} from './walmart'
import { useNav } from '../store/nav'

const MILK = 'https://www.walmart.com/ip/Great-Value-Whole-Vitamin-D-Milk-Gallon-128-fl-oz/10450114'

describe('itemFromUrl: product links', () => {
  const cases: [string, string, string | null][] = [
    [MILK, '10450114', 'Great-Value-Whole-Vitamin-D-Milk-Gallon-128-fl-oz'],
    ['https://www.walmart.com/ip/10450114', '10450114', null],
    ['https://www.walmart.com/ip/10450114/', '10450114', null],
    [
      'https://www.walmart.com/ip/Land-O-Lakes-Salted-Butter-4-Sticks-16-oz/10291496?athbdg=L1200&from=/search&classType=REGULAR&adsRedirect=true',
      '10291496',
      'Land-O-Lakes-Salted-Butter-4-Sticks-16-oz',
    ],
    ['https://www.walmart.com/ip/Bananas-each/44390948?selectedSellerId=0&variantFieldId=actual_color#about', '44390948', 'Bananas-each'],
    ['https://m.walmart.com/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['https://mobile.walmart.com/ip/44390948', '44390948', null],
    ['http://walmart.com/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['walmart.com/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['www.walmart.com/ip/44390948?sid=abc', '44390948', null],
    ['https://WWW.WALMART.COM/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['https://www.walmart.com/grocery/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['https://www.walmart.com/ip/Caf%C3%A9-Bustelo-Espresso-Ground-Coffee-10-oz/12345678', '12345678', 'Café-Bustelo-Espresso-Ground-Coffee-10-oz'],
    ['https://www.walmart.com/ip/7-Up-Lemon-Lime-Soda-2-L-Bottle/5085227443', '5085227443', '7-Up-Lemon-Lime-Soda-2-L-Bottle'],
    ['https://www.walmart.com/reviews/product/10450114', '10450114', null],
    ['walmart://ip/44390948', '44390948', null],
    // tracking and affiliate wrappers
    [
      'https://www.walmart.com/sp/track?bt=1&eventST=click&plmt=sp-search-middle~desktop~&pos=2&rd=https%3A%2F%2Fwww.walmart.com%2Fip%2FFresh-Banana-Fruit-Each%2F44390948%3FclassType%3DREGULAR&adUid=x',
      '44390948',
      'Fresh-Banana-Fruit-Each',
    ],
    ['https://goto.walmart.com/c/1234567/568844/9383?veh=aff&sourceid=imp_1&u=https%3A%2F%2Fwww.walmart.com%2Fip%2F44390948', '44390948', null],
    [
      'https://click.linksynergy.com/deeplink?id=abc&mid=2149&murl=https%3A%2F%2Fwww.walmart.com%2Fip%2FFresh-Banana-Fruit-Each%2F44390948',
      '44390948',
      'Fresh-Banana-Fruit-Each',
    ],
    ['https://www.google.com/url?q=https://www.walmart.com/ip/Fresh-Banana-Fruit-Each/44390948&sa=D', '44390948', 'Fresh-Banana-Fruit-Each'],
    ['https://www.walmart.com/track?path=/ip/Fresh-Banana-Fruit-Each/44390948', '44390948', 'Fresh-Banana-Fruit-Each'],
    // Walmart's bot check keeps the page's path, base64-encoded
    [`https://www.walmart.com/blocked?url=${btoa('/ip/Fresh-Banana-Fruit-Each/44390948')}&uuid=1-2-3&vid=&g=b`, '44390948', 'Fresh-Banana-Fruit-Each'],
  ]
  it.each(cases)('%s', (url, itemId, slug) => {
    expect(itemFromUrl(url)).toEqual({ itemId, slug })
  })

  it('rejects links that are not a Walmart product', () => {
    for (const url of [
      'https://www.walmart.com/search?q=butter',
      'https://www.walmart.com/cart',
      'https://www.walmart.com/browse/food/dairy-eggs/976759_9176907',
      'https://www.walmart.com/ip/Some-Product/5ZS6B2Y6UFJK',
      'https://www.walmart.ca/en/ip/great-value-butter/6000197441441',
      'https://www.amazon.com/dp/B07FZ8S74R',
      'https://notwalmart.com/ip/12345678',
      'https://walmart.com.evil.example/ip/12345678',
      'https://www.walmart.com/ip/123',
      'mailto:someone@walmart.com',
      'not a link at all',
    ]) {
      expect(itemFromUrl(url), url).toBeNull()
    }
  })
})

describe('linksIn', () => {
  it('finds full and bare links and trims punctuation', () => {
    expect(linksIn(`Look (${MILK}). Also walmart.com/ip/44390948, ok?`)).toEqual([MILK, 'walmart.com/ip/44390948'])
    expect(linksIn('Short: https://walmrt.us/3xYzAbC!')).toEqual(['https://walmrt.us/3xYzAbC'])
    expect(linksIn('no links here')).toEqual([])
  })
})

describe('titles', () => {
  it('turns a slug into words', () => {
    expect(titleFromSlug('Great-Value-Whole-Vitamin-D-Milk-Gallon-128-fl-oz')).toBe('Great Value Whole Vitamin D Milk Gallon 128 fl oz')
    expect(titleFromSlug('fresh-banana-fruit-each')).toBe('Fresh banana fruit each')
  })

  it('cleans a share subject or text', () => {
    expect(cleanTitle('Great Value Large White Eggs, 12 Count - Walmart.com')).toBe('Great Value Large White Eggs, 12 Count')
    expect(cleanTitle('Check out this item at Walmart: Great Value Large White Eggs, 12 Count')).toBe('Great Value Large White Eggs, 12 Count')
    expect(cleanTitle(`Great Value Butter ${MILK}`)).toBe('Great Value Butter')
    expect(cleanTitle('Fresh Banana Fruit, Each | Walmart')).toBe('Fresh Banana Fruit, Each')
    expect(cleanTitle('“Fresh Banana Fruit, Each”')).toBe('Fresh Banana Fruit, Each')
    expect(cleanTitle('Walmart: Fresh Banana Fruit, Each')).toBe('Fresh Banana Fruit, Each')
    expect(cleanTitle('I found this on Walmart: Fresh Banana Fruit, Each')).toBe('Fresh Banana Fruit, Each')
    expect(cleanTitle('Walmart.com')).toBeNull()
    expect(cleanTitle('Check this out!')).toBeNull()
    expect(cleanTitle('Robot or human?')).toBeNull()
    expect(cleanTitle(MILK)).toBeNull()
    expect(cleanTitle('')).toBeNull()
    expect(cleanTitle('x'.repeat(300))!.length).toBeLessThanOrEqual(140)
  })
})

describe('parseWalmartLink', () => {
  it('reads id, a readable title and a clean link', () => {
    expect(parseWalmartLink(`${MILK}?athbdg=L1600&from=/search`)).toEqual({
      itemId: '10450114',
      title: 'Great Value Whole Vitamin D Milk Gallon 128 fl oz',
      url: MILK,
    })
  })

  it("prefers a share's own title when it names the same product", () => {
    const p = parseWalmartLink(MILK, 'Great Value Whole Vitamin D Milk, Gallon, 128 fl oz')
    expect(p?.title).toBe('Great Value Whole Vitamin D Milk, Gallon, 128 fl oz')
    // ...but not a share title that is about something else
    expect(parseWalmartLink(MILK, 'My weekly groceries')?.title).toBe('Great Value Whole Vitamin D Milk Gallon 128 fl oz')
  })

  it('uses text around an id-only link as the title', () => {
    const p = parseWalmartLink('Check out this item at Walmart: Great Value Large White Eggs, 12 Count https://www.walmart.com/ip/145051970?sid=x')
    expect(p).toEqual({ itemId: '145051970', title: 'Great Value Large White Eggs, 12 Count', url: 'https://www.walmart.com/ip/145051970' })
  })

  it('falls back to the item number', () => {
    expect(parseWalmartLink('https://www.walmart.com/ip/145051970')?.title).toBe('Walmart item 145051970')
  })

  it('skips other links before the Walmart one', () => {
    expect(parseWalmartLink(`https://example.com/recipe and ${MILK}`)?.itemId).toBe('10450114')
    expect(parseWalmartLink('https://example.com/recipe')).toBeNull()
  })
})

describe('resolveWalmartLink', () => {
  it('reads direct links without the network', async () => {
    const fetcher = vi.fn()
    const p = await resolveWalmartLink({ title: 'Great Value Whole Vitamin D Milk, Gallon, 128 fl oz', url: MILK }, fetcher)
    expect(p).toEqual({ itemId: '10450114', title: 'Great Value Whole Vitamin D Milk, Gallon, 128 fl oz', url: MILK })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('follows a walmrt.us short link to the product', async () => {
    const fetcher = vi.fn(async () => ({ url: `${MILK}?wmlspartner=x`, text: '<html></html>' }))
    const p = await resolveWalmartLink('https://walmrt.us/3xYzAbC', fetcher)
    expect(fetcher).toHaveBeenCalledWith('https://walmrt.us/3xYzAbC')
    expect(p.itemId).toBe('10450114')
    expect(p.url).toBe(MILK)
  })

  it("reads the page's canonical link and title when the redirect lands elsewhere", async () => {
    const html = `<html><head><title>Robot or human?</title>
      <meta property="og:title" content="Great Value Large White Eggs, 12 Count - Walmart.com">
      <link rel="canonical" href="https://www.walmart.com/ip/Great-Value-Large-White-Eggs-12-Count/145051970"></head></html>`
    const fetcher = vi.fn(async () => ({ url: 'https://bit.ly/abc123', text: html }))
    const p = await resolveWalmartLink('Eggs https://bit.ly/abc123', fetcher)
    expect(p).toEqual({
      itemId: '145051970',
      title: 'Great Value Large White Eggs, 12 Count',
      url: 'https://www.walmart.com/ip/Great-Value-Large-White-Eggs-12-Count/145051970',
    })
  })

  it('explains what went wrong', async () => {
    const failing = vi.fn(async () => {
      throw new Error('HTTP 412')
    })
    await expect(resolveWalmartLink('https://walmrt.us/3xYzAbC', failing)).rejects.toThrow(/short link/)
    await expect(resolveWalmartLink('butter', failing)).rejects.toThrow(/doesn't look like a link/)
    await expect(resolveWalmartLink('https://www.walmart.com/search?q=butter', failing)).rejects.toThrow(/not a product/)
    await expect(resolveWalmartLink('https://www.amazon.com/dp/B07FZ8S74R', failing)).rejects.toThrow(/isn't a Walmart product/)
    await expect(resolveWalmartLink('https://walmrt.us/3xYzAbC', failing)).rejects.toBeInstanceOf(WalmartLinkError)
    // A long page link on another site is never fetched.
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe('cartUrl', () => {
  it("builds Walmart's documented add-to-cart link", () => {
    expect(
      cartUrl([
        { itemId: '945193065', qty: 1 },
        { itemId: '660768274', qty: 2 },
      ]),
    ).toBe('https://www.walmart.com/sc/cart/addToCart?items=945193065,660768274_2')
  })

  it('adds up repeats, clamps quantities and skips bad ids', () => {
    expect(
      cartUrl([
        { itemId: '10450114', qty: 1 },
        { itemId: '10450114', qty: 2 },
        { itemId: 'abc', qty: 1 },
        { itemId: '44390948', qty: 0 },
        { itemId: '145051970', qty: Number.NaN },
        { itemId: '10291496', qty: 500 },
        { itemId: '5085227443', qty: 2.6 },
      ]),
    ).toBe(`${CART_BASE}?items=10450114_3,44390948,145051970,10291496_24,5085227443_3`)
    expect(cartUrl([])).toBeNull()
    expect(cartUrl([{ itemId: 'nope', qty: 1 }])).toBeNull()
  })
})

describe('searchUrl', () => {
  it('searches walmart.com for the item', () => {
    expect(searchUrl('chicken thighs')).toBe('https://www.walmart.com/search?q=chicken%20thighs')
    expect(searchUrl(' half & half ')).toBe('https://www.walmart.com/search?q=half%20%26%20half')
  })
})

describe('isWalmartShare', () => {
  it('claims Walmart pages and short links only', () => {
    expect(isWalmartShare({ url: MILK })).toBe(true)
    expect(isWalmartShare({ text: 'Fresh Banana', url: 'https://walmrt.us/3xYzAbC' })).toBe(true)
    expect(isWalmartShare({ text: 'look walmart.com/ip/44390948' })).toBe(true)
    expect(isWalmartShare({ url: 'https://www.walmart.com/search?q=butter' })).toBe(true)
    expect(isWalmartShare({ url: 'https://www.seriouseats.com/the-best-chili' })).toBe(false)
    expect(isWalmartShare({ url: 'https://www.seriouseats.com/the-best-chili', text: `buy at ${MILK}` })).toBe(false)
    expect(isWalmartShare({ text: '2 cups flour, 1 tsp salt' })).toBe(false)
    expect(isWalmartShare({ image: 'data:image/jpeg;base64,xx', url: MILK })).toBe(false)
  })
})

describe('matches store', () => {
  const milk = { itemId: '10450114', title: 'Great Value Milk', url: MILK }
  const eggs = { itemId: '145051970', title: 'Great Value Eggs', url: 'https://www.walmart.com/ip/145051970' }

  beforeEach(() => {
    useWalmart.setState({ ready: true, matches: {}, pick: null, open: false, incoming: null, fresh: null })
  })

  it('keys matches by grocery key and remembers the last quantity', () => {
    const w = useWalmart.getState()
    w.match('Large Eggs', eggs)
    expect(useWalmart.getState().matches[matchKey('eggs')]).toMatchObject({ ...eggs, qty: 1 })
    w.setQty('eggs, beaten', 3)
    expect(useWalmart.getState().matches.egg.qty).toBe(3)
    // a different product for the same line keeps the quantity
    w.match('eggs', { ...eggs, itemId: '999999999' })
    expect(useWalmart.getState().matches.egg).toMatchObject({ itemId: '999999999', qty: 3 })
    w.setQty('eggs', 99)
    expect(useWalmart.getState().matches.egg.qty).toBe(24)
    w.setQty('eggs', -2)
    expect(useWalmart.getState().matches.egg.qty).toBe(1)
  })

  it('forgets a match with undo', () => {
    const w = useWalmart.getState()
    w.match('milk', milk)
    const undo = w.unmatch('Milk')
    expect(useWalmart.getState().matches.milk).toBeUndefined()
    undo()
    expect(useWalmart.getState().matches.milk).toMatchObject(milk)
    expect(w.unmatch('nothing here')).toBeTypeOf('function')
  })

  it('clears the waiting pick when its line is matched', () => {
    const w = useWalmart.getState()
    w.startPick('whole milk')
    expect(useWalmart.getState().pick).toMatchObject({ key: matchKey('whole milk'), name: 'whole milk' })
    w.match('eggs', eggs)
    expect(useWalmart.getState().pick).not.toBeNull()
    w.match('whole milk', milk)
    expect(useWalmart.getState().pick).toBeNull()
    expect(useWalmart.getState().fresh).toBe(matchKey('whole milk'))
  })

  it('forgets a pick after a few hours', () => {
    const now = Date.now()
    expect(livePick({ key: 'milk', name: 'milk', at: now - 60_000 }, now)).not.toBeNull()
    expect(livePick({ key: 'milk', name: 'milk', at: now - 7 * 3600_000 }, now)).toBeNull()
    expect(livePick(null)).toBeNull()
  })
})

describe('receiveWalmartShare', () => {
  beforeEach(() => {
    useWalmart.setState({ ready: true, matches: {}, pick: null, open: false, incoming: null, fresh: null })
    useNav.setState({ tab: 'recipes' })
  })

  it('matches the shared product to the line the user went looking for', async () => {
    useWalmart.getState().startPick('butter')
    await receiveWalmartShare({ title: 'Land O Lakes Salted Butter, 4 Sticks, 16 oz', url: 'https://www.walmart.com/ip/Land-O-Lakes-Salted-Butter-4-Sticks-16-oz/10291496' })
    const s = useWalmart.getState()
    expect(s.open).toBe(true)
    expect(useNav.getState().tab).toBe('groceries')
    expect(s.matches.butter).toMatchObject({ itemId: '10291496', title: 'Land O Lakes Salted Butter, 4 Sticks, 16 oz', qty: 1 })
    expect(s.pick).toBeNull()
    expect(s.incoming).toBeNull()
  })

  it('asks which line a product is for when nothing is waiting', async () => {
    await receiveWalmartShare({ url: MILK })
    const s = useWalmart.getState()
    expect(s.open).toBe(true)
    expect(s.incoming).toMatchObject({ itemId: '10450114' })
    expect(Object.keys(s.matches)).toEqual([])
  })
})

describe('persistence', () => {
  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  it('loads saved matches (and a recent pick) and saves changes under its own key', async () => {
    vi.resetModules()
    localStorage.setItem(
      'mise:walmart',
      JSON.stringify({
        version: 1,
        matches: {
          milk: { itemId: '10450114', title: 'Milk', url: MILK, qty: 2, at: 1 },
          junk: { itemId: 'nope', title: 'x' },
        },
        pick: { key: 'egg', name: 'eggs', at: Date.now() },
      }),
    )
    const fresh = await import('./walmart')
    await fresh.useWalmart.getState().hydrate()
    const s = fresh.useWalmart.getState()
    expect(s.ready).toBe(true)
    expect(s.matches).toEqual({ milk: { itemId: '10450114', title: 'Milk', url: MILK, qty: 2, at: 1 } })
    expect(s.pick).toMatchObject({ key: 'egg', name: 'eggs' })

    s.setQty('milk', 4)
    await new Promise((r) => setTimeout(r, 320))
    const saved = JSON.parse(localStorage.getItem('mise:walmart') ?? '{}')
    expect(saved.matches.milk.qty).toBe(4)
    expect(saved.pick).toMatchObject({ key: 'egg' })
  })
})

describe('openExternal (platform)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (globalThis as { Capacitor?: unknown }).Capacitor
  })

  it('web: opens a new tab without an opener, and says when it was blocked', async () => {
    vi.resetModules()
    const { openExternal } = await import('./platform')
    const tab = { opener: window as unknown }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    expect(openExternal('https://www.walmart.com/search?q=butter')).toBe(true)
    expect(open).toHaveBeenCalledWith('https://www.walmart.com/search?q=butter', '_blank')
    expect(tab.opener).toBeNull()
    open.mockReturnValue(null)
    expect(openExternal(MILK)).toBe(false)
    expect(openExternal('javascript:alert(1)')).toBe(false)
    expect(openExternal('not a url')).toBe(false)
  })

  it('native: hands the link to the WebView, which passes other hosts to Android', async () => {
    ;(globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' }
    vi.resetModules()
    const { openExternal, isNative } = await import('./platform')
    expect(isNative).toBe(true)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    expect(openExternal(MILK)).toBe(true)
    expect(open).toHaveBeenCalledWith(MILK, '_blank')
  })
})
