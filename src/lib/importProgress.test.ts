import { describe, expect, it } from 'vitest'
import { ImportProgress, PLANS, STAGE_LABELS, itemLabel } from './importProgress'

/** Samples every `step` ms from `from` to `to`, returning the values. */
function run(p: ImportProgress, from: number, to: number, step = 16) {
  const out: number[] = []
  for (let t = from; t <= to; t += step) out.push(p.sample(t).value)
  return out
}

const nonDecreasing = (xs: number[]) => xs.every((x, i) => i === 0 || x >= xs[i - 1] - 1e-9)

describe('ImportProgress', () => {
  it('creeps inside a stage without ever reaching its end, and never stalls', () => {
    const p = new ImportProgress('link', 0)
    p.stage('fetch', 0)
    const values = run(p, 0, 20_000, 50)
    expect(nonDecreasing(values)).toBe(true)
    // fetch is 42% of the stages' 96%: at its expected time the bar is near the end of the slice...
    expect(p.sample(20_000).value).toBeLessThan(0.99)
    const at2600 = new ImportProgress('link', 0)
    at2600.stage('fetch', 0)
    run(at2600, 0, 2600, 16)
    expect(at2600.sample(2600).value).toBeGreaterThan(0.3)
    expect(at2600.sample(2600).value).toBeLessThan(0.45)
    // ...and a slow page keeps it moving: later is always further along.
    expect(values[values.length - 1]).toBeGreaterThan(values[Math.floor(values.length / 2)])
  })

  it('never goes backwards when a long stage is followed by later ones', () => {
    const p = new ImportProgress('link', 0)
    p.stage('fetch', 0)
    const before = run(p, 0, 9000, 30)
    const reached = before[before.length - 1]
    // The page arrives late: the parse stages start below where the bar already is.
    p.stage('read', 9000)
    p.item({ id: 'title', ok: true }, 9000)
    p.stage('ingredients', 9000)
    p.item({ id: 'ingredients', ok: true, count: 9 }, 9000)
    p.stage('steps', 9000)
    p.item({ id: 'steps', ok: true, count: 6 }, 9000)
    p.stage('photo', 9000)
    p.item({ id: 'photo', ok: true }, 9000)
    p.complete(9000)
    const after = run(p, 9000, 13_000, 16)
    expect(after[0]).toBeGreaterThanOrEqual(reached - 1e-9)
    expect(nonDecreasing([...before, ...after])).toBe(true)
    const end = p.sample(13_000)
    expect(end.value).toBe(1)
    expect(end.done).toBe(true)
    expect(end.label).toBe(STAGE_LABELS.done)
  })

  it('paces events so found items tick in one by one', () => {
    const p = new ImportProgress('page', 0)
    p.stage('page', 0)
    p.stage('read', 0)
    p.item({ id: 'title', ok: true }, 0)
    p.stage('ingredients', 0)
    p.item({ id: 'ingredients', ok: true, count: 9 }, 0)
    p.stage('steps', 0)
    p.item({ id: 'steps', ok: true, count: 6 }, 0)
    // All reported at t=0, but shown in sequence.
    expect(p.sample(0).items).toEqual([])
    const seen: number[] = []
    let last = 0
    for (let t = 0; t <= 3000; t += 10) {
      const n = p.sample(t).items.length
      if (n > last) {
        seen.push(t)
        last = n
      }
    }
    expect(seen).toHaveLength(3)
    expect(seen[1] - seen[0]).toBeGreaterThanOrEqual(150)
    expect(seen[2] - seen[1]).toBeGreaterThanOrEqual(150)
    expect(p.sample(3000).items.map((i) => i.id)).toEqual(['title', 'ingredients', 'steps'])
    expect(p.sample(3000).label).toBe(STAGE_LABELS.steps)
  })

  it('jumps over skipped stages smoothly and ignores stages from the past', () => {
    const p = new ImportProgress('video', 0)
    p.stage('video', 0)
    p.stage('caption', 1000)
    p.stage('read', 1500) // no AI
    const mid = run(p, 0, 2500, 16)
    expect(nonDecreasing(mid)).toBe(true)
    p.stage('video', 2600) // earlier stage: ignored
    expect(p.sample(2600).stage).toBe('read')
    // An eased jump, not a teleport: one frame moves only part of the way.
    const p2 = new ImportProgress('video', 0)
    p2.stage('video', 0)
    p2.sample(100)
    p2.stage('read', 100)
    const a = p2.sample(116).value
    const b = p2.sample(2000).value
    expect(b - a).toBeGreaterThan(0.1)
  })

  it('a repeated item replaces the first report', () => {
    const p = new ImportProgress('ai', 0)
    p.item({ id: 'photo', ok: false }, 0)
    p.item({ id: 'photo', ok: true }, 0)
    const s = p.sample(2000)
    expect(s.items).toEqual([{ id: 'photo', ok: true }])
  })

  it('says when it will be done', () => {
    const p = new ImportProgress('link', 0)
    expect(p.doneAt()).toBeNull()
    p.stage('fetch', 0)
    p.stage('read', 1000)
    p.complete(1000)
    const at = p.doneAt()!
    expect(at).toBeGreaterThan(1000)
    expect(p.sample(at - 1).done).toBe(false)
    expect(p.sample(at).done).toBe(true)
  })

  it('every plan has known stages', () => {
    for (const plan of Object.values(PLANS)) for (const [id] of plan) expect(STAGE_LABELS[id]).toBeTruthy()
  })

  it('labels found items', () => {
    expect(itemLabel({ id: 'steps', ok: true, count: 6 })).toBe('Steps')
    expect(itemLabel({ id: 'steps', ok: false })).toBe('No steps')
  })
})
