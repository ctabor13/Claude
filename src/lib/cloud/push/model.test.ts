import { describe, expect, it } from 'vitest'
import { CHANNELS, readPrefs, targetOf } from './model'

describe('notifications', () => {
  it('reads where a tapped notification goes', () => {
    expect(targetOf({ type: 'chat', uid: 'ben' })).toEqual({ type: 'chat', uid: 'ben' })
    expect(targetOf({ type: 'share', shareId: 's1', uid: 'ben' })).toEqual({ type: 'share', shareId: 's1', uid: 'ben' })
    expect(targetOf({ type: 'comment', threadId: 'ben_r1' })).toEqual({ type: 'comment', threadId: 'ben_r1' })
    expect(targetOf({ type: 'cookbook', id: 'cb1', uid: 'ben' })).toEqual({ type: 'cookbook', id: 'cb1', uid: 'ben' })
    expect(targetOf({ type: 'cookbook', id: 'cb1' })).toEqual({ type: 'cookbook', id: 'cb1', uid: undefined })
    expect(targetOf({ type: 'cookbook' })).toBeNull()
    expect(targetOf({ type: 'chat' })).toBeNull()
    expect(targetOf(null)).toBeNull()
    expect(targetOf('chat')).toBeNull()
  })

  it('treats missing preferences as on', () => {
    expect(readPrefs(undefined)).toEqual({ messages: true, recipes: true, comments: true })
    expect(readPrefs({ comments: false })).toEqual({ messages: true, recipes: true, comments: false })
  })

  it('has a channel for every kind the functions send', () => {
    expect(CHANNELS.map((c) => c.id).sort()).toEqual(['comments', 'messages', 'recipes'])
  })
})
