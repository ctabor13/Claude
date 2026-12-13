import { describe, expect, it } from 'vitest'
import type { Recipe } from '../../../types'
import {
  COOKBOOK_BATCH, LIMITS, chatIdFor, chatMembers, cleanComment, cleanMessage, cookbookMeta, cookbookSaved, copyOf, coversOf, devicePhotoOf,
  displayName, draftFromShare, draftFromShowcase, isLoose, isUnread, isUntouchedSample, listNames, pickShowcase, planBatches, planCookbookSave,
  planShowcase, portableImage, previewOf, recipeCount, recipeSnapshot, safeCover, sameName, sharesIn, shortName, showcaseDoc, showcaseKey,
  showcasePrefs, threadIdFor, threadIdsOf, type Chat, type CookbookShare, type Share, type ShowcaseEntry,
} from './model'

const recipe = (extra: Partial<Recipe> = {}): Recipe => ({
  id: 'r1',
  title: 'Lemon tart',
  servings: 6,
  ingredients: [{ id: 'i1', raw: '3 lemons', quantity: 3, unit: null, name: 'lemons' }],
  steps: [{ id: 's1', text: 'Bake.' }],
  tags: ['dessert'],
  collectionIds: ['c1'],
  favorite: true,
  rating: 5,
  notes: 'Secret: less butter',
  timesCooked: 3,
  lastCookedAt: 123,
  createdAt: 1,
  updatedAt: 2,
  image: 'img:abc',
  imageColor: '#f2c879',
  sourceName: 'Grandma',
  ...extra,
})

describe('ids', () => {
  it('gives a pair of people one chat, whoever starts it', () => {
    expect(chatIdFor('bob', 'ana')).toBe('ana_bob')
    expect(chatIdFor('ana', 'bob')).toBe('ana_bob')
    expect(chatMembers('bob', 'ana')).toEqual(['ana', 'bob'])
  })

  it('gives a shared recipe one thread, owned by whoever shared it', () => {
    expect(threadIdFor('ana', 'r1')).toBe('ana_r1')
    // my own recipe: my thread
    expect(threadIdsOf({ id: 'r1' }, 'ana')).toEqual(['ana_r1'])
    // a copy saved from Ana: her thread first, then mine (if I pass it on)
    expect(threadIdsOf({ id: 'r9', origin: { uid: 'ana', recipeId: 'r1' } }, 'ben')).toEqual(['ana_r1', 'ben_r9'])
  })
})

describe('recipes in transit', () => {
  it('leave private things at home', () => {
    const s = recipeSnapshot(recipe({ origin: { uid: 'x', recipeId: 'y' } }))
    for (const key of ['id', 'notes', 'favorite', 'rating', 'collectionIds', 'timesCooked', 'lastCookedAt', 'origin', 'createdAt', 'updatedAt']) {
      expect(s).not.toHaveProperty(key)
    }
    expect(JSON.stringify(s)).not.toContain('Secret')
    expect(s).toMatchObject({ title: 'Lemon tart', servings: 6, tags: ['dessert'], sourceName: 'Grandma', imageColor: '#f2c879' })
    // a device photo can't be shown elsewhere: it travels separately
    expect(s.image).toBeNull()
    expect(recipeSnapshot(recipe({ image: 'cover:tart' })).image).toBe('cover:tart')
    expect(recipeSnapshot(recipe({ image: 'https://x.test/a.jpg' })).image).toBe('https://x.test/a.jpg')
  })

  it('is plain JSON (nothing undefined for Firestore)', () => {
    const s = recipeSnapshot(recipe({ description: undefined, cuisine: undefined }))
    expect(Object.values(s)).not.toContain(undefined)
    expect('description' in s).toBe(false)
  })

  it('knows which pictures can travel as they are', () => {
    expect(portableImage('cover:soup')).toBe('cover:soup')
    expect(portableImage('https://example.com/p.jpg')).toBe('https://example.com/p.jpg')
    expect(portableImage('http://example.com/p.jpg')).toBeNull()
    expect(portableImage('img:abc')).toBeNull()
    expect(portableImage('data:image/png;base64,AAAA')).toBeNull()
    expect(devicePhotoOf('img:abc')).toEqual({ kind: 'stored', id: 'abc' })
    expect(devicePhotoOf('data:image/jpeg;base64,AA')).toEqual({ kind: 'inline', url: 'data:image/jpeg;base64,AA' })
    expect(devicePhotoOf('cover:x')).toBeNull()
  })

  it('arrive as a fresh copy that remembers where it came from', () => {
    const share: Share = {
      id: 'sh1', from: 'ana', to: 'ben', recipeId: 'r1', threadId: 'ana_r1', title: 'Lemon tart',
      recipe: recipeSnapshot(recipe({ sourceName: null })), image: null, imageColor: '#f2c879', thumb: null, hasPhoto: true,
      note: 'Try it', createdAt: 1, savedAt: null, cookbook: null, pos: null,
    }
    const d = draftFromShare(share, 'img:new', { name: 'Ana Cook', handle: 'ana' })
    expect(d).toMatchObject({
      title: 'Lemon tart', image: 'img:new', sourceName: 'Ana Cook', favorite: false, timesCooked: 0, collectionIds: [],
      origin: { uid: 'ana', recipeId: 'r1', shareId: 'sh1', name: 'Ana Cook', handle: 'ana' },
    })
    expect(d.notes).toBeUndefined()
    // a recipe with its own source keeps it
    expect(draftFromShare({ ...share, recipe: recipeSnapshot(recipe()) }, null, { name: 'Ana', handle: null }).sourceName).toBe('Grandma')
  })
})

describe('chats', () => {
  const chat = (extra: Partial<Chat>): Chat => ({
    id: 'ana_ben', members: ['ana', 'ben'], other: 'ben', lastAt: 100, lastFrom: 'ben', lastText: 'hi', lastKind: 'text', lastRead: {}, ...extra,
  })

  it('are unread when the other person wrote after my read mark', () => {
    expect(isUnread(chat({}), 'ana')).toBe(true)
    expect(isUnread(chat({ lastRead: { ana: 100 } }), 'ana')).toBe(false)
    expect(isUnread(chat({ lastRead: { ana: 99 } }), 'ana')).toBe(true)
    expect(isUnread(chat({ lastFrom: 'ana' }), 'ana')).toBe(false)
    expect(isUnread(chat({ lastAt: null }), 'ana')).toBe(false)
  })

  it('preview messages and recipe cards on one short line', () => {
    expect(previewOf('text', '  hello\n\nthere ')).toBe('hello there')
    expect(previewOf('recipe', '', 'Lemon tart')).toBe('Shared a recipe: Lemon tart')
    expect(previewOf('recipe', 'so good', 'Lemon tart')).toBe('Shared a recipe: Lemon tart · so good')
    expect(previewOf('cookbook', '', 'Weeknight', 12)).toBe('Shared a cookbook: Weeknight · 12 recipes')
    expect(previewOf('cookbook', ' our usuals ', 'Soups', 1)).toBe('Shared a cookbook: Soups · 1 recipe · our usuals')
    expect(previewOf('text', 'x'.repeat(500)).length).toBeLessThanOrEqual(140)
  })

  it('refuse empty and overlong messages', () => {
    expect(cleanMessage('  \n ')).toEqual({ ok: false, reason: 'empty' })
    expect(cleanMessage('x'.repeat(2001))).toEqual({ ok: false, reason: 'long' })
    expect(cleanMessage('  hi there  \n')).toEqual({ ok: true, text: '  hi there' })
    expect(cleanComment('  great  ')).toBe('great')
    expect(cleanComment('   ')).toBeNull()
    expect(cleanComment('x'.repeat(1001))).toBeNull()
  })
})

describe('names', () => {
  it('fall back from name to handle to a neutral word', () => {
    expect(displayName({ displayName: 'Ana Cook', handle: 'ana' })).toBe('Ana Cook')
    expect(displayName({ displayName: null, handle: 'ana' })).toBe('@ana')
    expect(displayName(null)).toBe('Someone')
    expect(shortName({ displayName: 'Ana María López', handle: 'ana' })).toBe('Ana')
    expect(listNames(['Ana'])).toBe('Ana')
    expect(listNames(['Ana', 'Ben'])).toBe('Ana and Ben')
    expect(listNames(['Ana', 'Ben', 'Cat', 'Dan'])).toBe('Ana, Ben and 2 others')
  })
})

describe('the showcase (favourites and ratings on a profile)', () => {
  const box = (n: number, make: (i: number) => Partial<Recipe>) =>
    Array.from({ length: n }, (_, i) => recipe({ id: 'r' + i, createdAt: 1, updatedAt: 1000 + i, favorite: false, rating: null, ...make(i) }))
  const both = showcasePrefs({})

  it('shows both unless turned off', () => {
    expect(showcasePrefs({})).toEqual({ favorites: true, ratings: true })
    expect(showcasePrefs({ showFavorites: false })).toEqual({ favorites: false, ratings: true })
    expect(showcasePrefs({ showFavorites: true, showRatings: false })).toEqual({ favorites: true, ratings: false })
  })

  it('picks favourites and rated recipes, newest first, a recipe once, with its heart and stars', () => {
    const recipes = [
      recipe({ id: 'fav', updatedAt: 30, favorite: true, rating: null }),
      recipe({ id: 'both', updatedAt: 20, favorite: true, rating: 5 }),
      recipe({ id: 'rated', updatedAt: 40, favorite: false, rating: 3 }),
      recipe({ id: 'plain', updatedAt: 50, favorite: false, rating: null }),
      recipe({ id: 'zero', updatedAt: 60, favorite: false, rating: 0 }),
    ]
    const picks = pickShowcase(recipes, both)
    expect([...picks.keys()]).toEqual(['rated', 'fav', 'both'])
    expect(picks.get('both')).toMatchObject({ favorite: true, rating: 5 })
    expect(picks.get('fav')).toMatchObject({ favorite: true, rating: null })
    expect(picks.get('rated')).toMatchObject({ favorite: false, rating: 3 })
    expect(picks.get('both')!.key).toBe(showcaseKey({ updatedAt: 20, favorite: true, rating: 5 }))
  })

  it('keeps what the owner hides out of it', () => {
    const recipes = [recipe({ id: 'fav', favorite: true, rating: null }), recipe({ id: 'both', favorite: true, rating: 4 }), recipe({ id: 'rated', favorite: false, rating: 2 })]
    const noRatings = pickShowcase(recipes, { favorites: true, ratings: false })
    expect([...noRatings.keys()].sort()).toEqual(['both', 'fav'])
    expect(noRatings.get('both')!.rating).toBeNull()
    const noFavs = pickShowcase(recipes, { favorites: false, ratings: true })
    expect([...noFavs.keys()].sort()).toEqual(['both', 'rated'])
    expect(noFavs.get('both')!.favorite).toBe(false)
    expect(pickShowcase(recipes, { favorites: false, ratings: false }).size).toBe(0)
  })

  it('caps each kind at the most recent ones', () => {
    const recipes = [...box(70, () => ({ favorite: true })), ...box(70, (i) => ({ id: 'x' + i, rating: 4 }))]
    const picks = pickShowcase(recipes, both, { favorites: 60, rated: 60 })
    expect(picks.size).toBe(120)
    // the ten oldest favourites are left out
    expect(picks.has('r0')).toBe(false)
    expect(picks.has('r10')).toBe(true)
    expect(picks.has('r69')).toBe(true)
  })

  it('leaves the untouched sample recipes out (their hearts and stars came with the app)', () => {
    expect(isUntouchedSample({ id: 'r_shakshuka', createdAt: 5, updatedAt: 5 })).toBe(true)
    expect(isUntouchedSample({ id: 'r_shakshuka', createdAt: 5, updatedAt: 9 })).toBe(false)
    expect(isUntouchedSample({ id: 'rlx2abc', createdAt: 5, updatedAt: 5 })).toBe(false)
    const picks = pickShowcase([recipe({ id: 'r_tart', createdAt: 1, updatedAt: 1, favorite: true }), recipe({ id: 'r_soup', createdAt: 1, updatedAt: 2, favorite: true })], both)
    expect([...picks.keys()]).toEqual(['r_soup'])
  })

  it('publishes a snapshot: no notes, cookbooks or device photo paths; the thumbnail only within the limit', () => {
    const p = pickShowcase([recipe({ favorite: true, rating: 4 })], both).get('r1')!
    const doc = showcaseDoc(p, 'data:image/jpeg;base64,AAAA')
    expect(doc).toMatchObject({ title: 'Lemon tart', image: null, imageColor: '#f2c879', thumb: 'data:image/jpeg;base64,AAAA', favorite: true, rating: 4, updatedAt: 2 })
    const raw = JSON.stringify(doc)
    for (const secret of ['Secret', '"c1"', 'img:abc', 'timesCooked']) expect(raw).not.toContain(secret)
    expect(showcaseDoc(p, 'x'.repeat(LIMITS.thumb + 1)).thumb).toBeNull()
    expect(Object.values(doc)).not.toContain(undefined)
  })

  it('plans only the writes that change something, and removes what left', () => {
    const picks = new Map([
      ['same', { key: 'k1' }],
      ['changed', { key: 'k2' }],
      ['new', { key: 'k3' }],
      ['nothumb', { key: 'k4' }],
    ])
    const published = { same: 'k1', changed: 'old', gone: 'k9', nothumb: 'k4~' }
    expect(planShowcase(picks, published)).toEqual({ put: ['changed', 'new'], remove: ['gone'] })
    // a photo that wasn't ready last time gets another go
    expect(planShowcase(picks, published, new Set(['nothumb'])).put).toContain('nothumb')
    expect(planShowcase(new Map(), { a: 'x', b: 'y' })).toEqual({ put: [], remove: ['a', 'b'] })
  })

  it('saves a friend’s recipe as a fresh copy that remembers whose it was', () => {
    const e: ShowcaseEntry = {
      id: 'r1', title: 'Lemon tart', image: null, imageColor: '#f2c879', thumb: 'data:image/jpeg;base64,AA', favorite: true, rating: 5, updatedAt: 2,
      recipe: recipeSnapshot(recipe({ sourceName: null })),
    }
    const d = draftFromShowcase('ana', e, 'img:new', { name: 'Ana Cook', handle: 'ana' })
    expect(d).toMatchObject({ title: 'Lemon tart', image: 'img:new', sourceName: 'Ana Cook', favorite: false, collectionIds: [], origin: { uid: 'ana', recipeId: 'r1' } })
    expect(d.rating).toBeUndefined()
    expect(copyOf({ c1: { id: 'c1', origin: d.origin } }, 'ana', 'r1')).toBe('c1')
    expect(copyOf({ c1: { id: 'c1', origin: d.origin } }, 'ben', 'r1')).toBeNull()
  })
})

describe('cookbooks in transit', () => {
  const share = (id: string, extra: Partial<Share> = {}): Share => ({
    id, from: 'ana', to: 'ben', recipeId: 'r_' + id, threadId: 'ana_r_' + id, title: 'Recipe ' + id, recipe: recipeSnapshot(recipe()), image: null,
    imageColor: null, thumb: null, hasPhoto: false, note: null, createdAt: 1, savedAt: null, cookbook: 'cb1', pos: 0, ...extra,
  })
  const cb: CookbookShare = { id: 'cb1', from: 'ana', to: 'ben', name: 'Weeknight', color: '#f08a24', icon: 'Zap', count: 3, note: null, createdAt: 1, savedAt: null }

  it('go in batches the rules and the request size allow, in order', () => {
    expect(planBatches([])).toEqual([])
    expect(planBatches([1, 1, 1, 1, 1, 1, 1, 1, 1])).toEqual([[0, 1, 2, 3], [4, 5, 6, 7], [8]])
    // big photos close a batch early; one bigger than the limit goes alone
    const max = { recipes: COOKBOOK_BATCH.recipes, bytes: 1000 }
    expect(planBatches([400, 400, 400, 100], max)).toEqual([[0, 1], [2, 3]])
    expect(planBatches([100, 5000, 100], max)).toEqual([[0], [1], [2]])
    // a batch of recipes with photos stays well inside a request's 10 MB
    expect(COOKBOOK_BATCH.bytes).toBeLessThan(10_000_000 - 1_000_000)
  })

  it('carry a name, colour and icon that are safe to show', () => {
    expect(cookbookMeta({ name: '  Weeknight ', color: '#F08A24', icon: 'Zap' })).toEqual({ name: 'Weeknight', color: '#F08A24', icon: 'Zap' })
    expect(cookbookMeta({ name: '', color: 'red; background: url(x)', icon: '<svg>' })).toEqual({ name: 'Cookbook', color: null, icon: null })
    expect(cookbookMeta({ name: 'x'.repeat(200) }).name.length).toBe(LIMITS.cookbookName)
    expect(recipeCount(1)).toBe('1 recipe')
  })

  it('show only pictures that are safe and small on their cards', () => {
    expect(safeCover('cover:soup')).toBe('cover:soup')
    expect(safeCover('https://example.com/a.jpg')).toBe('https://example.com/a.jpg')
    expect(safeCover('data:image/jpeg;base64,AAAA')).toBe('data:image/jpeg;base64,AAAA')
    expect(safeCover('img:abc')).toBeNull()
    expect(safeCover('javascript:alert(1)')).toBeNull()
    expect(safeCover('data:text/html;base64,AAAA')).toBeNull()
    expect(safeCover('data:image/jpeg;base64,' + 'A'.repeat(LIMITS.cover))).toBeNull()
    const shares = [share('a', { image: 'cover:a' }), share('b'), share('c', { thumb: 'data:image/jpeg;base64,BB' }), share('d', { image: 'cover:d' }), share('e', { image: 'cover:e' })]
    expect(coversOf(shares)).toEqual(['cover:a', 'data:image/jpeg;base64,BB', 'cover:d'])
  })

  it('group the shares of one cookbook, from its sender to its recipient, in order', () => {
    const list = [
      share('c', { pos: 2 }),
      share('a', { pos: 0 }),
      share('b', { pos: 1 }),
      share('loose', { cookbook: null, pos: null }),
      share('other', { cookbook: 'cb2' }),
      // someone else tagging their share with this id doesn't get it into the cookbook
      share('sneaky', { from: 'cat', threadId: 'cat_r' }),
    ]
    expect(sharesIn(cb, list).map((s) => s.id)).toEqual(['a', 'b', 'c'])
    expect(list.filter(isLoose).map((s) => s.id)).toEqual(['loose'])
  })

  it('save into my cookbook of the same name, skipping what I saved from these shares before', () => {
    const shares = [share('a', { pos: 0 }), share('b', { pos: 1 }), share('c', { pos: 2 })]
    const mine = { id: 'm1', origin: { uid: 'ana', recipeId: 'r_a', shareId: 'a' }, collectionIds: ['c_old'] }
    const filed = { id: 'm2', origin: { uid: 'ana', recipeId: 'r_b', shareId: 'b' }, collectionIds: ['c_week'] }
    // a copy of the same recipe from another share doesn't count: only these very shares do
    const other = { id: 'm3', origin: { uid: 'ana', recipeId: 'r_c', shareId: 'zzz' }, collectionIds: [] }
    const recipes = { m1: mine, m2: filed, m3: other }
    const collections = { c_old: { id: 'c_old', name: 'Old', order: 0 }, c_week: { id: 'c_week', name: ' weeknight', order: 1 } }
    expect(planCookbookSave(cb, shares, recipes, collections)).toEqual({ into: 'c_week', save: [shares[2]], file: ['m1'], have: 1 })
    // no cookbook by that name: a new one, and every earlier copy goes into it
    expect(planCookbookSave({ name: 'Soups' }, shares, recipes, collections)).toEqual({ into: null, save: [shares[2]], file: ['m1', 'm2'], have: 0 })
    expect(sameName('Date  Night', 'date night ')).toBe(true)
    expect(cookbookSaved(shares, recipes)).toBe(false)
    expect(cookbookSaved(shares.slice(0, 2), recipes)).toBe(true)
    expect(cookbookSaved([], recipes)).toBe(false)
  })
})
