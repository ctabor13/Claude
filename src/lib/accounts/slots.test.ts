// Each person's recipes on this device: moving a signed-in device's recipes under its account's own key, opening the
// right recipes at launch, swapping them when someone else's come on screen, and keeping the photos others still use.
import { beforeEach, describe, expect, it } from 'vitest'
import type { Data } from '../../store/data'
import type { Recipe } from '../../types'
import { load, save } from '../persist'
import { deleteImage } from '../images'
import { clearPins, isPinned, pinSlot, whenPinsReady } from '../photoPins'
import { listSnapshots } from '../safety'
import { defaultSettings, emptyData, useData } from '../../store/data'
import { changeRegistry, emptyRegistry, readRegistry, resetRegistryForTests, setActive, upsertAccount } from './registry'
import { loadPins, openActiveSlot } from './slots'

const recipe = (id: string, title: string, image?: string): Recipe =>
  ({ id, title, servings: 2, ingredients: [], steps: [], tags: [], collectionIds: [], favorite: false, timesCooked: 0, createdAt: 1, updatedAt: 2, image }) as Recipe

const dataWith = (...recipes: Recipe[]): Data => ({
  version: 1,
  recipes: Object.fromEntries(recipes.map((r) => [r.id, r])),
  collections: {},
  plan: [],
  groceries: [],
  settings: { ...defaultSettings, aiKey: 'sk-ant-device' },
})

const syncState = (uid: string, v: number) => ({
  v,
  uid,
  cursors: { recipes: 5, collections: 0, plan: 0, groceries: 0 },
  entries: { recipes: { r1: { h: 'x', t: 2 } }, collections: {}, plan: {}, groceries: {}, settings: {} },
  images: {},
})

const signedInBefore = (uid: string) =>
  localStorage.setItem('mise:cloud:user', JSON.stringify({ uid, email: `${uid}@example.com`, displayName: 'Chris', photoURL: null, handle: null }))

const st = () => useData.getState()

beforeEach(() => {
  localStorage.clear()
  resetRegistryForTests()
  clearPins()
  useData.setState({ ...emptyData(), slot: 'data', ready: false })
})

describe('a device signed in before accounts sat side by side', () => {
  it('moves its recipes under the account’s own key, keeping an earlier copy first', async () => {
    signedInBefore('u1')
    const mine = dataWith(recipe('r1', 'Soup'), recipe('r2', 'Stew'))
    await save('data', mine)
    await save('cloud:sync:u1', syncState('u1', 1))

    const opened = await openActiveSlot()
    expect(opened).toMatchObject({ key: 'data:u1', owner: 'u1' })
    expect(Object.keys(opened.data!.recipes)).toEqual(['r1', 'r2'])
    expect(await load<Data>('data:u1')).toEqual(mine)
    // 'data' is this device's own (signed-out) slot from now on, and nobody's recipes but the account's were in it
    expect(await load('data')).toBeUndefined()
    // the bookkeeping belongs to the account's own key now, so an older build never resumes it against other recipes
    expect(await load<{ v: number }>('cloud:sync:u1')).toMatchObject({ v: 2, uid: 'u1', cursors: { recipes: 5 } })
    expect(readRegistry().legacy).toBeUndefined()
    const copies = await listSnapshots('u1')
    expect(copies).toHaveLength(1)
    expect(copies[0]).toMatchObject({ reason: 'accounts', owner: 'u1', recipes: 2 })
  })

  it('opens them in the store, the AI key and all', async () => {
    signedInBefore('u1')
    await save('data', dataWith(recipe('r1', 'Soup')))
    await st().hydrate()
    expect(st().slot).toBe('data:u1')
    expect(st().recipes.r1.title).toBe('Soup')
    expect(st().settings.aiKey).toBe('sk-ant-device')
    // and later changes are saved under the account's key
    st().updateRecipe('r1', { title: 'Soup, edited' })
    await st().flushSaves()
    expect((await load<Data>('data:u1'))!.recipes.r1.title).toBe('Soup, edited')
    expect(await load('data')).toBeUndefined()
  })

  it('moves only once', async () => {
    signedInBefore('u1')
    await save('data', dataWith(recipe('r1', 'Soup')))
    await openActiveSlot()
    // something saved under 'data' later (this device's own, signed out) is never taken for the account's
    await save('data', dataWith(recipe('r9', 'Device only')))
    const again = await openActiveSlot()
    expect(Object.keys(again.data!.recipes)).toEqual(['r1'])
    expect(await load('data')).toBeDefined()
  })

  it('with no recipes to move, forgets the bookkeeping, so the account starts from its cloud copy', async () => {
    signedInBefore('u1')
    await save('cloud:sync:u1', syncState('u1', 1))
    await st().hydrate()
    expect(st().slot).toBe('data:u1')
    expect(Object.keys(st().recipes)).toEqual([])
    expect(await load('cloud:sync:u1')).toBeUndefined()
  })
})

describe('opening at launch', () => {
  it('opens this device’s own recipes when nobody is signed in, with the samples the first time', async () => {
    await st().hydrate()
    expect(st().slot).toBe('data')
    expect(Object.keys(st().recipes).length).toBeGreaterThan(3)
  })

  it('never fills a signed-in account with the samples when its recipes are missing', async () => {
    const now = Date.now()
    changeRegistry(() => setActive(upsertAccount(emptyRegistry(), { uid: 'u2', app: 'acct-x' }, now), 'u2', now))
    // bookkeeping that remembers recipes this device no longer has would read as deletions: it goes
    await save('cloud:sync:u2', syncState('u2', 2))
    await st().hydrate()
    expect(st().slot).toBe('data:u2')
    expect(st().recipes).toEqual({})
    expect(await load('cloud:sync:u2')).toBeUndefined()
  })
})

describe('swapping whose recipes are showing', () => {
  it('lands the last change under the old key, then saves under the new one', async () => {
    await save('data', dataWith(recipe('r1', 'Device soup')))
    await st().hydrate()
    st().updateRecipe('r1', { title: 'Changed just before the switch' })
    await st().swapSlot('data:u2', dataWith(recipe('k1', 'Karen’s tart')))
    expect(st().slot).toBe('data:u2')
    expect(Object.keys(st().recipes)).toEqual(['k1'])
    expect((await load<Data>('data'))!.recipes.r1.title).toBe('Changed just before the switch')

    st().updateRecipe('k1', { title: 'Karen’s tart, edited' })
    await st().flushSaves()
    expect((await load<Data>('data:u2'))!.recipes.k1.title).toBe('Karen’s tart, edited')
    expect((await load<Data>('data'))!.recipes.k1).toBeUndefined()

    // and back: each person's recipes are exactly as they left them
    await st().swapSlot('data', (await load<Data>('data'))!)
    expect(Object.keys(st().recipes)).toEqual(['r1'])
  })

  it('saves new recipes at once when asked (a new account’s first data)', async () => {
    await st().hydrate()
    await st().swapSlot('data:u3', emptyData(), { persist: true })
    expect(await load('data:u3')).toMatchObject({ recipes: {} })
  })
})

describe('photos other people on this device still use', () => {
  it('stay when something lets go of them here', async () => {
    await save('image:p1', 'data:image/jpeg;base64,AAAA')
    await save('image:p2', 'data:image/jpeg;base64,BBBB')
    pinSlot('data:u2', ['img:p1'])
    await deleteImage('img:p1')
    await deleteImage('img:p2')
    expect(await load('image:p1')).toBe('data:image/jpeg;base64,AAAA')
    expect(await load('image:p2')).toBeUndefined()
  })

  it('are read from every slot not showing at launch', async () => {
    const now = Date.now()
    const reg = changeRegistry(() =>
      setActive(upsertAccount(upsertAccount(emptyRegistry(), { uid: 'u1', app: '[DEFAULT]' }, now), { uid: 'u2', app: 'acct-x' }, now), 'u1', now),
    )
    await save('data:u1', dataWith(recipe('a', 'Mine', 'img:mine')))
    await save('data:u2', dataWith(recipe('b', 'Theirs', 'img:theirs')))
    await save('data', dataWith(recipe('c', 'Device', 'img:device')))
    void loadPins(reg, 'data:u1')
    await whenPinsReady()
    expect(isPinned('img:theirs')).toBe(true)
    expect(isPinned('img:device')).toBe(true)
    expect(isPinned('img:mine')).toBe(false)
  })
})
