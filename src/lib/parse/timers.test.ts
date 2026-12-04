import { describe, expect, it } from 'vitest'
import { findTimers } from './timers'

const secs = (text: string) => findTimers(text).map((t) => t.seconds)
const labels = (text: string) => findTimers(text).map((t) => t.label)

describe('findTimers', () => {
  it('finds a simple duration with offsets', () => {
    const text = 'Bake for 25 minutes until golden.'
    const [t] = findTimers(text)
    expect(t).toEqual({ start: 9, end: 19, seconds: 1500, label: '25 minutes' })
    expect(text.slice(t.start, t.end)).toBe(t.label)
  })

  it('handles hours, seconds and abbreviations', () => {
    expect(secs('Simmer 1 hour.')).toEqual([3600])
    expect(secs('Blend for 30 seconds.')).toEqual([30])
    expect(secs('Rest 2 hrs.')).toEqual([7200])
    expect(secs('Cook 5 mins per side')).toEqual([300])
    expect(secs('Microwave 45 sec.')).toEqual([45])
    expect(secs('Roast 1h then 15m more')).toEqual([3600, 900])
  })

  it('uses the lower bound of ranges but keeps the full label', () => {
    expect(findTimers('Cook 10-12 minutes')).toMatchObject([{ seconds: 600, label: '10-12 minutes' }])
    expect(findTimers('bake 25 to 30 minutes')).toMatchObject([{ seconds: 1500, label: '25 to 30 minutes' }])
    expect(findTimers('simmer 2–3 hours')).toMatchObject([{ seconds: 7200, label: '2–3 hours' }])
    expect(findTimers('roast 45 minutes to 1 hour')).toMatchObject([{ seconds: 2700, label: '45 minutes to 1 hour' }])
  })

  it('combines compound durations', () => {
    expect(findTimers('Braise for 1 hour 15 minutes.')).toMatchObject([{ seconds: 4500, label: '1 hour 15 minutes' }])
    expect(findTimers('1 hr and 30 min')).toMatchObject([{ seconds: 5400, label: '1 hr and 30 min' }])
    expect(findTimers('2 minutes, 30 seconds')).toMatchObject([{ seconds: 150 }])
  })

  it('reads fractions and words', () => {
    expect(secs('Bake 1½ hours')).toEqual([5400])
    expect(secs('Bake 1 1/2 hours')).toEqual([5400])
    expect(secs('Bake 1.5 hours')).toEqual([5400])
    expect(secs('Chill for half an hour')).toEqual([1800])
    expect(secs('Chill for an hour')).toEqual([3600])
    expect(secs('Stir for a minute')).toEqual([60])
    expect(secs('Simmer for twenty minutes')).toEqual([1200])
    expect(secs('Simmer for forty-five minutes')).toEqual([2700])
    expect(secs('one and a half hours')).toEqual([5400])
    expect(secs('Let rest a couple of minutes')).toEqual([120])
  })

  it('finds several timers in one step', () => {
    const text = 'Boil the pasta for 8 minutes. Meanwhile, fry the garlic for 30 seconds, then simmer 5 minutes.'
    expect(labels(text)).toEqual(['8 minutes', '30 seconds', '5 minutes'])
  })

  it('handles hyphenated adjectives', () => {
    expect(findTimers('Give it a 10-minute rest')).toMatchObject([{ seconds: 600, label: '10-minute' }])
  })

  it('ignores vague or non-time phrases', () => {
    expect(findTimers('Marinate overnight.')).toEqual([])
    expect(findTimers('Cook a few minutes until soft.')).toEqual([])
    expect(findTimers('Bake at 350°F until golden.')).toEqual([])
    expect(findTimers('Use 5 m of string')).toEqual([])
    expect(findTimers('Marinate for 2 days')).toEqual([])
    expect(findTimers('Cook often, about 3 minutes')).toMatchObject([{ seconds: 180 }])
    expect(findTimers('')).toEqual([])
  })
})
