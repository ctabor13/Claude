import { describe, expect, it } from 'vitest'
import { friendsFor } from './time'

const DAY = 86_400_000

describe('friendsFor', () => {
  const now = new Date(2026, 11, 5, 15, 0).getTime()
  it('says how long someone has been in your friends', () => {
    expect(friendsFor(null, now)).toBe('Friends')
    expect(friendsFor(now - 60_000, now)).toBe('Friends since today')
    expect(friendsFor(now - DAY, now)).toBe('Friends since yesterday')
    expect(friendsFor(now - 5 * DAY, now)).toBe('Friends for 5 days')
    expect(friendsFor(now - 20 * DAY, now)).toBe('Friends for 2 weeks')
    expect(friendsFor(now - 100 * DAY, now)).toBe('Friends for 3 months')
    expect(friendsFor(now - 800 * DAY, now)).toBe('Friends for 2 years')
  })
})
