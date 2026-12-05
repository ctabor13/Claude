import { describe, expect, it } from 'vitest'
import { KEEP_FINISHED_MS, KEEP_WAITING_MS, STALE_WORK_MS, claimable, decodeLink, expired, nextToImport, pendingLinks, queuedFor, type QueuedLink } from './model'

const link = (over: Partial<QueuedLink> = {}): QueuedLink => ({
  id: 'link_a',
  url: 'https://airfried.com/crunchwrap/',
  status: 'waiting',
  error: null,
  recipeId: null,
  title: null,
  device: null,
  createdAt: 1000,
  updatedAt: 1000,
  deleted: false,
  ...over,
})

describe('send to phone: the queue', () => {
  it('reads link documents and ignores everything else in meta', () => {
    const raw = { data: { type: 'link', url: 'https://x.com/a', status: 'done', recipeId: 'r1', title: 'Pie', createdAt: 5 }, updatedAt: 9, deleted: false }
    expect(decodeLink('link_1', raw)).toMatchObject({ id: 'link_1', url: 'https://x.com/a', status: 'done', recipeId: 'r1', title: 'Pie', createdAt: 5, updatedAt: 9 })
    expect(decodeLink('settings', { data: { theme: 'dark' } })).toBeNull()
    expect(decodeLink('link_2', { data: { type: 'other', url: 'https://x.com' } })).toBeNull()
    expect(decodeLink('link_3', { data: { type: 'link' } })).toBeNull()
    expect(decodeLink('link_4', { data: { type: 'link', url: 'https://x.com', status: 'weird' }, deleted: true })).toMatchObject({ status: 'waiting', deleted: true })
  })

  it('lets a phone take waiting links, and links a quiet phone left behind', () => {
    const now = 10_000_000
    expect(claimable(link(), now)).toBe(true)
    expect(claimable(link({ status: 'working', updatedAt: now - 1000 }), now)).toBe(false)
    expect(claimable(link({ status: 'working', updatedAt: now - STALE_WORK_MS - 1 }), now)).toBe(true)
    expect(claimable(link({ status: 'done' }), now)).toBe(false)
    expect(claimable(link({ status: 'failed' }), now)).toBe(false)
    expect(claimable(link({ deleted: true }), now)).toBe(false)
  })

  it('imports the oldest first and skips what it already tried', () => {
    const a = link({ id: 'link_a', createdAt: 30 })
    const b = link({ id: 'link_b', createdAt: 10 })
    const c = link({ id: 'link_c', createdAt: 20, status: 'done' })
    expect(nextToImport([a, b, c], 100)?.id).toBe('link_b')
    expect(nextToImport([a, b, c], 100, new Set(['link_b']))?.id).toBe('link_a')
    expect(nextToImport([c], 100)).toBeNull()
  })

  it('tidies finished links after a couple of days, and never-collected ones after a month', () => {
    const now = 100 * 24 * 60 * 60_000
    expect(expired(link({ status: 'done', updatedAt: now - KEEP_FINISHED_MS - 1 }), now)).toBe(true)
    expect(expired(link({ status: 'failed', updatedAt: now - 1000 }), now)).toBe(false)
    expect(expired(link({ createdAt: now - KEEP_WAITING_MS - 1 }), now)).toBe(true)
    expect(expired(link({ createdAt: now - 1000 }), now)).toBe(false)
    expect(expired(link({ deleted: true, status: 'done', updatedAt: 0 }), now)).toBe(false)
  })

  it('lists what is still on its way, newest first, and reuses a page sent twice', () => {
    const list = [
      link({ id: 'link_old', createdAt: 1 }),
      link({ id: 'link_done', createdAt: 3, status: 'done' }),
      link({ id: 'link_new', createdAt: 2, status: 'failed', url: 'https://b.com/' }),
      link({ id: 'link_gone', createdAt: 4, deleted: true }),
    ]
    expect(pendingLinks(list).map((l) => l.id)).toEqual(['link_new', 'link_old'])
    expect(queuedFor(list, 'https://b.com/')?.id).toBe('link_new')
    expect(queuedFor([link({ status: 'done' })], 'https://airfried.com/crunchwrap/')).toBeNull()
  })
})
