import { describe, expect, it } from 'vitest'
import { formatMetric, formatQuantity, parseQuantity } from './quantity'

const v = (s: string) => parseQuantity(s)?.value
const r = (s: string) => {
  const q = parseQuantity(s)
  return q ? [q.value, q.max ?? null] : null
}

describe('parseQuantity', () => {
  it('reads integers and decimals', () => {
    expect(parseQuantity('2 cups')).toEqual({ value: 2, length: 1 })
    expect(parseQuantity('12 eggs')).toEqual({ value: 12, length: 2 })
    expect(v('1.5 cups')).toBe(1.5)
    expect(v('.5 tsp')).toBe(0.5)
    expect(v('0.25')).toBe(0.25)
  })

  it('reads European decimal commas but not thousands separators', () => {
    expect(v('1,5 kg')).toBe(1.5)
    expect(v('0,75 l')).toBe(0.75)
    expect(v('1,500 g')).toBe(1500)
    expect(parseQuantity('2, 3 eggs')).toEqual({ value: 2, length: 1 })
  })

  it('reads fractions and mixed numbers', () => {
    expect(v('1/2 cup')).toBe(0.5)
    expect(v('3/4')).toBe(0.75)
    expect(v('1⁄3 cup')).toBeCloseTo(1 / 3)
    expect(parseQuantity('1 1/2 cups')).toEqual({ value: 1.5, length: 5 })
    expect(parseQuantity('2 1/2 cups')?.length).toBe(5)
    expect(v('1-1/2 cups')).toBe(1.5)
    expect(v('1 and 1/2 cups')).toBe(1.5)
    expect(v('2-3/4 cups')).toBe(2.75)
  })

  it('reads unicode fractions', () => {
    expect(parseQuantity('½ cup')).toEqual({ value: 0.5, length: 1 })
    expect(v('⅓')).toBeCloseTo(1 / 3)
    expect(v('⅔')).toBeCloseTo(2 / 3)
    expect(v('¼')).toBe(0.25)
    expect(v('¾')).toBe(0.75)
    expect(v('⅛')).toBe(0.125)
    expect(v('⅜')).toBe(0.375)
    expect(v('⅝')).toBe(0.625)
    expect(v('⅞')).toBe(0.875)
    expect(v('⅕')).toBe(0.2)
    expect(v('⅙')).toBeCloseTo(1 / 6)
    expect(parseQuantity('1½ cups')).toEqual({ value: 1.5, length: 2 })
    expect(parseQuantity('1 ½ cups')).toEqual({ value: 1.5, length: 3 })
    expect(v('2¼')).toBe(2.25)
  })

  it('reads ranges', () => {
    expect(parseQuantity('2-3 cloves')).toEqual({ value: 2, max: 3, length: 3 })
    expect(parseQuantity('2 – 3 cloves')).toEqual({ value: 2, max: 3, length: 5 })
    expect(r('2—3')).toEqual([2, 3])
    expect(parseQuantity('2 to 3 tbsp')).toEqual({ value: 2, max: 3, length: 6 })
    expect(r('1 or 2 eggs')).toEqual([1, 2])
    expect(r('1/2-3/4 cup')).toEqual([0.5, 0.75])
    expect(r('1½-2 cups')).toEqual([1.5, 2])
    expect(r('1 1/2 to 2 cups')).toEqual([1.5, 2])
    expect(r('one or two')).toEqual([1, 2])
    expect(r('2 to 3')).toEqual([2, 3])
  })

  it('does not treat decreasing or unit hyphens as ranges', () => {
    expect(parseQuantity('1-inch piece')).toEqual({ value: 1, length: 1 })
    expect(parseQuantity('3-2')).toEqual({ value: 3, length: 1 })
    expect(parseQuantity('2 to taste')).toEqual({ value: 2, length: 1 })
  })

  it('reads number words', () => {
    expect(v('one onion')).toBe(1)
    expect(v('Two eggs')).toBe(2)
    expect(v('twelve')).toBe(12)
    expect(parseQuantity('a pinch of salt')).toEqual({ value: 1, length: 1 })
    expect(parseQuantity('An onion')).toEqual({ value: 1, length: 2 })
    expect(v('half an onion')).toBe(0.5)
    expect(v('half a cup')).toBe(0.5)
    expect(v('a half cup')).toBe(0.5)
    expect(v('one-third cup')).toBeCloseTo(1 / 3)
    expect(v('two-thirds cup')).toBeCloseTo(2 / 3)
    expect(v('three quarters')).toBe(0.75)
    expect(v('a dozen eggs')).toBe(12)
    expect(v('half a dozen eggs')).toBe(6)
    expect(v('2 dozen eggs')).toBe(24)
    expect(v('two dozen')).toBe(24)
    expect(v('one and a half cups')).toBe(1.5)
    expect(v('1 and a half cups')).toBe(1.5)
    expect(v('a couple of carrots')).toBe(2)
    expect(parseQuantity('a couple of carrots')?.length).toBe('a couple of'.length)
  })

  it('returns null when there is no amount', () => {
    expect(parseQuantity('salt to taste')).toBeNull()
    expect(parseQuantity('a few sprigs thyme')).toBeNull()
    expect(parseQuantity('a little oil')).toBeNull()
    expect(parseQuantity('apple')).toBeNull()
    expect(parseQuantity('tender')).toBeNull()
    expect(parseQuantity('halfway')).toBeNull()
    expect(parseQuantity('')).toBeNull()
    expect(parseQuantity('one-pot')?.value).toBe(1) // caller decides; "one" is a number word
  })

  it('counts leading whitespace in length', () => {
    expect(parseQuantity('  2 cups')).toEqual({ value: 2, length: 3 })
  })
})

describe('formatQuantity', () => {
  it('shows whole numbers plainly', () => {
    expect(formatQuantity(1)).toBe('1')
    expect(formatQuantity(3)).toBe('3')
    expect(formatQuantity(0)).toBe('0')
    expect(formatQuantity(2.0000001)).toBe('2')
    expect(formatQuantity(2.98)).toBe('3')
  })

  it('uses unicode fractions', () => {
    expect(formatQuantity(2.5)).toBe('2½')
    expect(formatQuantity(0.5)).toBe('½')
    expect(formatQuantity(0.333)).toBe('⅓')
    expect(formatQuantity(1 / 3)).toBe('⅓')
    expect(formatQuantity(2 / 3)).toBe('⅔')
    expect(formatQuantity(0.125)).toBe('⅛')
    expect(formatQuantity(0.25)).toBe('¼')
    expect(formatQuantity(0.75)).toBe('¾')
    expect(formatQuantity(1.75)).toBe('1¾')
    expect(formatQuantity(1.125)).toBe('1⅛')
    expect(formatQuantity(1.3)).toBe('1⅓')
  })

  it('snaps small amounts to the nearest eighth or third', () => {
    expect(formatQuantity(0.37)).toBe('⅜')
    expect(formatQuantity(0.3)).toBe('⅓')
    expect(formatQuantity(0.9)).toBe('⅞')
    expect(formatQuantity(0.97)).toBe('1')
    expect(formatQuantity(0.07)).toBe('⅛')
    expect(formatQuantity(0.05)).toBe('0.05')
  })

  it('uses one decimal for awkward amounts between 1 and 10', () => {
    expect(formatQuantity(1.4)).toBe('1.4')
    expect(formatQuantity(2.0833)).toBe('2.1')
    expect(formatQuantity(1.1)).toBe('1.1')
    expect(formatQuantity(7.05)).toBe('7')
    expect(formatQuantity(2.2046)).toBe('2¼')
  })

  it('rounds large amounts', () => {
    expect(formatQuantity(12.5)).toBe('12½')
    expect(formatQuantity(12.4)).toBe('12')
    expect(formatQuantity(10.25)).toBe('10¼')
    expect(formatQuantity(453.6)).toBe('454')
    expect(formatQuantity(150.5)).toBe('151')
  })

  it('formats ranges with an en dash', () => {
    expect(formatQuantity(2, 3)).toBe('2–3')
    expect(formatQuantity(0.5, 0.75)).toBe('½–¾')
    expect(formatQuantity(2, 2)).toBe('2')
    expect(formatQuantity(2, null)).toBe('2')
    expect(formatQuantity(3, 2)).toBe('3')
  })

  it('handles junk input', () => {
    expect(formatQuantity(Number.NaN)).toBe('')
    expect(formatQuantity(-0.5)).toBe('-½')
  })
})

describe('formatMetric', () => {
  it('never shows fractions', () => {
    expect(formatMetric(2.5)).toBe('2.5')
    expect(formatMetric(7)).toBe('7')
    expect(formatMetric(0.25)).toBe('0.25')
    expect(formatMetric(453.6)).toBe('454')
    expect(formatMetric(12.4)).toBe('12')
  })

  it('rounds converted amounts above 100 to the nearest 5', () => {
    expect(formatMetric(453.6, true)).toBe('455')
    expect(formatMetric(226.8, true)).toBe('225')
    expect(formatMetric(56.7, true)).toBe('57')
    expect(formatMetric(5, true)).toBe('5')
  })
})
