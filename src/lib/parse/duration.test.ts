import { describe, expect, it } from 'vitest'
import { formatMinutes, parseDuration, parseHumanDuration, parseIsoDuration } from './duration'

describe('parseIsoDuration', () => {
  it('parses common recipe durations', () => {
    expect(parseIsoDuration('PT1H30M')).toBe(90)
    expect(parseIsoDuration('PT90M')).toBe(90)
    expect(parseIsoDuration('PT1H')).toBe(60)
    expect(parseIsoDuration('PT20M')).toBe(20)
    expect(parseIsoDuration('P0DT0H20M')).toBe(20)
    expect(parseIsoDuration('P0Y0M0DT0H35M0.000S')).toBe(35)
    expect(parseIsoDuration('PT1H30M0S')).toBe(90)
    expect(parseIsoDuration('P1DT2H')).toBe(1560)
    expect(parseIsoDuration('PT45S')).toBe(1)
    expect(parseIsoDuration('PT0S')).toBe(0)
    expect(parseIsoDuration('pt15m')).toBe(15)
    expect(parseIsoDuration('PT1.5H')).toBe(90)
    expect(parseIsoDuration(' PT 10M ')).toBe(10)
  })

  it('rejects non-ISO input', () => {
    expect(parseIsoDuration('')).toBeNull()
    expect(parseIsoDuration(null)).toBeNull()
    expect(parseIsoDuration('P')).toBeNull()
    expect(parseIsoDuration('PT')).toBeNull()
    expect(parseIsoDuration('20 minutes')).toBeNull()
    expect(parseIsoDuration('PTXM')).toBeNull()
  })
})

describe('parseHumanDuration', () => {
  it('parses hours and minutes', () => {
    expect(parseHumanDuration('1 hr 15 mins')).toBe(75)
    expect(parseHumanDuration('1 hour and 30 minutes')).toBe(90)
    expect(parseHumanDuration('45 mins')).toBe(45)
    expect(parseHumanDuration('90 minutes')).toBe(90)
    expect(parseHumanDuration('2 hours')).toBe(120)
    expect(parseHumanDuration('1h 30m')).toBe(90)
    expect(parseHumanDuration('1h30')).toBe(90)
    expect(parseHumanDuration('1h30m')).toBe(90)
    expect(parseHumanDuration('1.5 hours')).toBe(90)
    expect(parseHumanDuration('1½ hours')).toBe(90)
    expect(parseHumanDuration('1 1/2 hours')).toBe(90)
    expect(parseHumanDuration('half an hour')).toBe(30)
    expect(parseHumanDuration('an hour')).toBe(60)
    expect(parseHumanDuration('1:15')).toBe(75)
    expect(parseHumanDuration('2 days')).toBe(2880)
    expect(parseHumanDuration('30 secs')).toBe(1)
  })

  it('uses the upper bound of ranges', () => {
    expect(parseHumanDuration('25-30 min')).toBe(30)
    expect(parseHumanDuration('1 to 2 hours')).toBe(120)
  })

  it('ignores surrounding text', () => {
    expect(parseHumanDuration('about 20 minutes')).toBe(20)
    expect(parseHumanDuration('Cook: 1 hr')).toBe(60)
  })

  it('returns null without a duration', () => {
    expect(parseHumanDuration('overnight')).toBeNull()
    expect(parseHumanDuration('4 servings')).toBeNull()
    expect(parseHumanDuration('')).toBeNull()
  })
})

describe('parseDuration', () => {
  it('accepts ISO, text and numbers', () => {
    expect(parseDuration('PT25M')).toBe(25)
    expect(parseDuration('25 minutes')).toBe(25)
    expect(parseDuration(25)).toBe(25)
    expect(parseDuration(null)).toBeNull()
    expect(parseDuration(-5)).toBeNull()
  })
})

describe('formatMinutes', () => {
  it('formats for display', () => {
    expect(formatMinutes(45)).toBe('45 min')
    expect(formatMinutes(75)).toBe('1 hr 15 min')
    expect(formatMinutes(60)).toBe('1 hr')
    expect(formatMinutes(120)).toBe('2 hr')
    expect(formatMinutes(0)).toBe('0 min')
    expect(formatMinutes(1440)).toBe('1 day')
    expect(formatMinutes(1500)).toBe('1 day 1 hr')
    expect(formatMinutes(2 * 1440 + 30)).toBe('2 days 30 min')
    expect(formatMinutes(12.6)).toBe('13 min')
  })

  it('returns empty for invalid input', () => {
    expect(formatMinutes(null)).toBe('')
    expect(formatMinutes(Number.NaN)).toBe('')
    expect(formatMinutes(-1)).toBe('')
  })
})
