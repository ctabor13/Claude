import { describe, expect, it } from 'vitest'
import { decide, decodeKeys, holdsKeys, merged, toApply, validAi, validYouTube, type KeysDoc } from './model'

const AI = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'
const AI2 = 'sk-ant-api03-zyxwvutsrqponmlkjihgfedcba9876543210'
const YT = 'AIzaSyA1234567890abcdefghijklmnopqrstu'
const none = { ai: '', youtube: '' }
const live = (keys: KeysDoc['keys'], updatedAt = 100): KeysDoc => ({ keys, updatedAt, deleted: false })

describe('account keys', () => {
  it('checks what keys look like', () => {
    expect(validAi(AI)).toBe(true)
    expect(validAi('sk-short')).toBe(false)
    expect(validAi('hello there this is not a key')).toBe(false)
    expect(validYouTube(YT)).toBe(true)
    expect(validYouTube(AI)).toBe(false)
  })

  it('reads the document, dropping anything that is not a key', () => {
    expect(decodeKeys({ data: { ai: ` ${AI} `, youtube: 'nope' }, updatedAt: 5, deleted: false })).toEqual(live({ ai: AI }, 5))
    expect(decodeKeys({ updatedAt: 9, deleted: true })).toEqual({ keys: {}, updatedAt: 9, deleted: true })
    expect(decodeKeys({ data: {} })).toBeNull()
    expect(decodeKeys(null)).toBeNull()
  })

  it('fills a device in with keys newer than it last saw', () => {
    expect(toApply(live({ ai: AI }), none, 0)).toEqual({ ai: AI })
    expect(toApply(live({ ai: AI, youtube: YT }), { ai: AI, youtube: '' }, 0)).toEqual({ youtube: YT })
    // Already taken (or saved from here), or the same key: nothing.
    expect(toApply(live({ ai: AI }, 100), none, 100)).toBeNull()
    expect(toApply(live({ ai: AI }), { ai: AI, youtube: '' }, 0)).toBeNull()
    // A new key saved on the phone replaces the Echo's old one.
    expect(toApply(live({ ai: AI2 }, 200), { ai: AI, youtube: '' }, 100)).toEqual({ ai: AI2 })
    expect(toApply({ keys: {}, updatedAt: 300, deleted: true }, none, 0)).toBeNull()
  })

  it('saves this device over the account, keeping what this device lacks', () => {
    expect(merged({ ai: AI2, youtube: '' }, { ai: AI, youtube: YT })).toEqual({ ai: AI2, youtube: YT })
    expect(merged({ ai: 'typo', youtube: '' }, { ai: AI })).toEqual({ ai: AI })
    expect(merged(none, null)).toEqual({})
  })

  it('decides: take newer keys, save to an account that never had any, leave a turned-off account alone', () => {
    expect(decide(live({ ai: AI }), none, 0)).toEqual({ type: 'apply', patch: { ai: AI } })
    expect(decide(null, { ai: AI, youtube: '' }, 0)).toEqual({ type: 'save', keys: { ai: AI } })
    expect(decide(null, none, 0)).toEqual({ type: 'none' })
    expect(decide({ keys: {}, updatedAt: 5, deleted: true }, { ai: AI, youtube: '' }, 0)).toEqual({ type: 'none' })
    // Changed here since it last saved: goes up.
    expect(decide(live({ ai: AI }, 100), { ai: AI2, youtube: '' }, 100)).toEqual({ type: 'save', keys: { ai: AI2 } })
    // Nothing new either way.
    expect(decide(live({ ai: AI }, 100), { ai: AI, youtube: '' }, 100)).toEqual({ type: 'none' })
    expect(holdsKeys(live({ ai: AI }))).toBe(true)
    expect(holdsKeys(live({}))).toBe(false)
  })
})
