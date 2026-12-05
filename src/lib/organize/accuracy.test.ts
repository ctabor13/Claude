// How good the device's own suggestions are on realistic libraries (fixtures.ts): the app's default shelf, another
// cook's shelf named by type and cuisine (its expectations were written before tuning), and a shelf whose names say
// nothing, where only what is filed can teach. Run with --silent=false to see the numbers.
import { describe, expect, it } from 'vitest'
import { altLibrary, fixtureLibrary, opaqueLibrary, type FixtureLibrary } from './fixtures'
import { suggestOffline } from './offline'

interface Score {
  /** of the cookbooks suggested as sure, how many a person would pick */
  precision: number
  /** recipes with at least one sure suggestion */
  coverage: number
  /** recipes whose first pre-selected cookbook (sure or best guess) is one a person would pick */
  top1: number
  n: number
}

function measure(lib: FixtureLibrary): Score {
  const targets = Object.values(lib.recipes).filter((r) => !r.collectionIds.length).map((r) => r.id)
  const s = suggestOffline(targets, lib.recipes, lib.collections)
  let sure = 0
  let right = 0
  let covered = 0
  let top1 = 0
  let n = 0
  for (const id of targets) {
    const want = lib.expect[id]
    if (!want.length) continue
    const p = s.plans[id]
    n++
    if (!p.guess) {
      covered++
      for (const x of p.picks) {
        if (x.id.startsWith('new:')) continue
        sure++
        if (want.includes(x.id)) right++
      }
    }
    if (want.includes(p.picks[0]?.id)) top1++
  }
  return { precision: sure ? right / sure : 1, coverage: covered / n, top1: top1 / n, n }
}

const third = (_k: string, i: number) => i % 3 === 0
const report: Record<string, Score> = {}

describe('suggestions on realistic libraries', () => {
  it('the default shelf, nothing filed (the cookbooks were lost)', () => {
    const m = (report['default, none filed'] = measure(fixtureLibrary()))
    expect(m.precision).toBeGreaterThanOrEqual(0.9)
    expect(m.top1).toBeGreaterThanOrEqual(0.9)
    expect(m.coverage).toBeGreaterThanOrEqual(0.9)
  })

  it('the default shelf with a third still filed', () => {
    const m = (report['default, a third filed'] = measure(fixtureLibrary(third)))
    expect(m.precision).toBeGreaterThanOrEqual(0.88)
    expect(m.top1).toBeGreaterThanOrEqual(0.9)
  })

  it('a shelf by type and cuisine it was not tuned on', () => {
    const cold = (report['by type, none filed'] = measure(altLibrary()))
    const warm = (report['by type, a third filed'] = measure(altLibrary(third)))
    expect(cold.precision).toBeGreaterThanOrEqual(0.85)
    expect(cold.top1).toBeGreaterThanOrEqual(0.9)
    expect(warm.precision).toBeGreaterThanOrEqual(0.85)
  })

  it('names that say nothing: learns from what is filed', () => {
    const m = (report['opaque names, a third filed'] = measure(opaqueLibrary(third)))
    expect(m.top1).toBeGreaterThanOrEqual(0.6)
    const half = (report['opaque names, half filed'] = measure(opaqueLibrary((_k, i) => i % 2 === 0)))
    expect(half.top1).toBeGreaterThanOrEqual(0.65)
    console.log(
      '\nOrganize for me, offline suggestions:\n' +
        Object.entries(report)
          .map(([k, v]) => `  ${k.padEnd(30)} precision ${v.precision.toFixed(2)}  sure coverage ${v.coverage.toFixed(2)}  first pick right ${v.top1.toFixed(2)}  (${v.n} recipes)`)
          .join('\n'),
    )
  })
})
