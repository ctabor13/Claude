import { describe, expect, it } from 'vitest'
import {
  clampView, containBox, coverSize, cropRect, doubleTapView, fitBox, HERO_ASPECT, IDENTITY, isAdjusted, limits, mapBox,
  maxZoom, outputSize, pinchView, rubberView, zoomAt, type View,
} from './crop'

const frame = { w: 400, h: 500 }
const landscape = { w: 3000, h: 2000 }
const portrait = { w: 1000, h: 2000 }

const near = (v: View, w: View) => {
  expect(v.x).toBeCloseTo(w.x, 6)
  expect(v.y).toBeCloseTo(w.y, 6)
  expect(v.z).toBeCloseTo(w.z, 6)
}

describe('crop geometry', () => {
  it('fits the hero’s 4:5 frame in any area, centred', () => {
    expect(fitBox({ x: 0, y: 0, w: 390, h: 600 }, HERO_ASPECT, 15)).toEqual({ x: 15, y: 75, w: 360, h: 450 })
    // a wide, short area: the height decides
    expect(fitBox({ x: 100, y: 50, w: 1280, h: 520 }, HERO_ASPECT, 20)).toEqual({ x: 100 + (1280 - 384) / 2, y: 70, w: 384, h: 480 })
    expect(containBox(landscape, { x: 0, y: 0, w: 300, h: 600 })).toEqual({ x: 0, y: 200, w: 300, h: 200 })
  })

  it('covers the frame at zoom 1', () => {
    expect(coverSize(landscape, frame)).toEqual({ w: 750, h: 500 })
    expect(coverSize(portrait, frame)).toEqual({ w: 400, h: 800 })
  })

  it('limits the zoom by MAX_ZOOM and by the pixels left in the frame', () => {
    expect(maxZoom({ w: 6000, h: 4000 }, frame)).toBe(6)
    // the frame shows 1600 of the 3000x2000 picture's pixels across: 1600/280 ~ 5.7x
    expect(maxZoom(landscape, frame)).toBeCloseTo(1600 / 280, 6)
    // a 1000px wide picture covering a 400px frame: 1000/280 ~ 3.57x before fewer than 280 pixels are left
    expect(maxZoom(portrait, frame)).toBeCloseTo(1000 / 280, 6)
    // small already: no zoom at all
    expect(maxZoom({ w: 200, h: 250 }, frame)).toBe(1)
  })

  it('keeps the picture covering the frame', () => {
    const base = coverSize(landscape, frame)
    expect(limits(base, frame, 1)).toEqual({ x: 175, y: 0 })
    expect(limits(base, frame, 2)).toEqual({ x: 550, y: 250 })
    near(clampView({ x: 999, y: -999, z: 2 }, base, frame, 6), { x: 550, y: -250, z: 2 })
    near(clampView({ x: 10, y: 10, z: 0.5 }, base, frame, 6), { x: 10, y: 0, z: 1 })
    near(clampView({ x: 0, y: 0, z: 9 }, base, frame, 6), { x: 0, y: 0, z: 6 })
  })

  it('lets a finger pull past the limits with resistance, never as far as the finger', () => {
    const base = coverSize(landscape, frame)
    const r = rubberView({ x: 175 + 300, y: 0, z: 1 }, base, frame, 6)
    expect(r.x).toBeGreaterThan(175)
    expect(r.x).toBeLessThan(175 + 200) // half the frame at most
    expect(rubberView({ x: 100, y: 0, z: 1 }, base, frame, 6)).toEqual({ x: 100, y: 0, z: 1 })
    const out = rubberView({ x: 0, y: 0, z: 0.4 }, base, frame, 6)
    expect(out.z).toBeLessThan(1)
    expect(out.z).toBeGreaterThan(0.7)
    expect(rubberView({ x: 0, y: 0, z: 20 }, base, frame, 6).z).toBeLessThan(6 * 1.42)
  })

  it('zooms about a point, keeping what is under it in place', () => {
    const v = zoomAt({ x: 0, y: 0, z: 1 }, 2, { x: 100, y: 50 })
    near(v, { x: -100, y: -50, z: 2 })
    // the picture point under (100, 50) was 100 right of the centre at zoom 1; at zoom 2 it is 200 right of the new one
    expect(v.x + 200).toBeCloseTo(100, 6)
    // zooming back at the same point undoes it
    near(zoomAt(v, 1, { x: 100, y: 50 }), { x: 0, y: 0, z: 1 })
  })

  it('pinches: scales by the fingers’ spread and pans with their midpoint', () => {
    near(pinchView({ x: 0, y: 0, z: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 2), { x: 0, y: 0, z: 2 })
    near(pinchView({ x: 0, y: 0, z: 1 }, { x: 50, y: 0 }, { x: 80, y: 20 }, 1), { x: 30, y: 20, z: 1 })
    near(pinchView({ x: 10, y: 0, z: 2 }, { x: 60, y: 0 }, { x: 60, y: 0 }, 1.5), { x: -15, y: 0, z: 3 })
  })

  it('double-tap zooms in on the point, and out again', () => {
    const base = coverSize(landscape, frame)
    const inV = doubleTapView(IDENTITY, { x: 100, y: 100 }, base, frame, 6)
    expect(inV.z).toBe(2.5)
    // the result is valid: the picture still covers the frame
    expect(clampView(inV, base, frame, 6)).toEqual(inV)
    expect(doubleTapView(inV, { x: 0, y: 0 }, base, frame, 6)).toEqual(IDENTITY)
    // a picture that can't zoom far zooms in only as far as it can
    expect(doubleTapView(IDENTITY, { x: 0, y: 0 }, coverSize(portrait, frame), frame, 1.5).z).toBe(1.5)
  })

  it('knows when the view was changed', () => {
    expect(isAdjusted(IDENTITY)).toBe(false)
    expect(isAdjusted({ x: 0, y: 0, z: 1.2 })).toBe(true)
    expect(isAdjusted({ x: 3, y: 0, z: 1 })).toBe(true)
  })
})

describe('crop output', () => {
  it('at zoom 1, centred: the middle 4:5 of a landscape picture, full height', () => {
    // base 750x500 for a 3000x2000 picture: 4 source px per screen px; the frame's 400 px are 1600 source px
    expect(cropRect(IDENTITY, landscape, frame)).toEqual({ x: 700, y: 0, w: 1600, h: 2000 })
  })

  it('follows a pan and a zoom', () => {
    // moved right by 175 (the limit): the picture's left edge is at the frame's left edge
    expect(cropRect({ x: 175, y: 0, z: 1 }, landscape, frame)).toEqual({ x: 0, y: 0, w: 1600, h: 2000 })
    // zoom 2: half as many source pixels, centred
    expect(cropRect({ x: 0, y: 0, z: 2 }, landscape, frame)).toEqual({ x: 1100, y: 500, w: 800, h: 1000 })
    // zoom 2 moved up by 100 screen px: the crop is 200 source px lower
    expect(cropRect({ x: 0, y: -100, z: 2 }, landscape, frame)).toEqual({ x: 1100, y: 700, w: 800, h: 1000 })
  })

  it('keeps the 4:5 shape and stays inside the picture', () => {
    for (const v of [IDENTITY, { x: 30, y: -40, z: 1.7 }, { x: -500, y: 500, z: 3 }]) {
      const r = cropRect(v, portrait, frame)
      expect(r.w / r.h).toBeCloseTo(0.8, 2)
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.w).toBeLessThanOrEqual(portrait.w)
      expect(r.y + r.h).toBeLessThanOrEqual(portrait.h)
    }
  })

  it('outputs at most 1600 px on the long side, never enlarged', () => {
    expect(outputSize({ w: 1600, h: 2000 })).toEqual({ w: 1280, h: 1600 })
    expect(outputSize({ w: 800, h: 1000 })).toEqual({ w: 800, h: 1000 })
    expect(outputSize({ w: 4000, h: 5000 }, 1000)).toEqual({ w: 800, h: 1000 })
  })

  it('maps the frame onto the hero for the flight home', () => {
    const { scale, map } = mapBox({ x: 10, y: 100, w: 400, h: 500 }, { x: 0, y: 0, w: 200, h: 250 })
    expect(scale).toBe(0.5)
    expect(map({ x: 210, y: 350 })).toEqual({ x: 100, y: 125 })
    expect(map({ x: 10, y: 100 })).toEqual({ x: 0, y: 0 })
  })
})
