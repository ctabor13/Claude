import { describe, expect, it } from 'vitest'
import type { Recipe } from '../../../types'
import {
  chatIdFor, chatMembers, cleanComment, cleanMessage, devicePhotoOf, displayName, draftFromShare, isUnread, listNames, portableImage,
  previewOf, recipeSnapshot, shortName, threadIdFor, threadIdsOf, type Chat, type Share,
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
      note: 'Try it', createdAt: 1, savedAt: null,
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
