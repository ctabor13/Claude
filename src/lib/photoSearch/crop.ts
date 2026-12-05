// Crop and zoom maths for the photo cropper (components/PhotoCropper.tsx). Pure: sizes and points in, sizes and points out.
//
// The frame is a fixed box with the recipe hero's shape (4:5, like every card, so a cropped photo morphs from card to
// hero without distortion). The picture moves under it:
//   base  the picture's size on screen at zoom 1, the smallest that covers the frame (so zoom 1 = "fill the frame")
//   view  { x, y, z }: where the picture's centre is, relative to the frame's centre (px), and its zoom (>= 1)
// A view is valid when the picture covers the frame: |x| <= (base.w * z - frame.w) / 2, the same for y, 1 <= z <= zMax.
// While a finger drags past those limits the picture follows with resistance (rubberView); let go, it springs to the
// nearest valid view (clampView).
import { rubber } from '../motion'

export interface Size {
  w: number
  h: number
}
export interface Point {
  x: number
  y: number
}
export interface Box extends Size {
  x: number
  y: number
}
export interface View {
  x: number
  y: number
  z: number
}

/** The recipe hero's shape (RecipeDetail .d-hero, cards, the editor's cover): width / height. */
export const HERO_ASPECT = 4 / 5
/** Output: the longest side of a cropped photo, in pixels. */
export const OUTPUT_MAX_SIDE = 1600
/** Zooming in stops when the frame would show fewer source pixels across than this (or at MAX_ZOOM). */
export const MIN_CROP_PX = 280
export const MAX_ZOOM = 6
/** Double-tap zooms in to this, or back to 1. */
export const TAP_ZOOM = 2.5

export const IDENTITY: View = { x: 0, y: 0, z: 1 }

/** The largest box of `aspect` (width / height) that fits in `area` with `pad` around it, centred. */
export function fitBox(area: Box, aspect: number, pad = 0): Box {
  const aw = Math.max(1, area.w - pad * 2)
  const ah = Math.max(1, area.h - pad * 2)
  const w = Math.min(aw, ah * aspect)
  const h = w / aspect
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h }
}

/** The picture shown whole inside `area` (contain). */
export function containBox(img: Size, area: Box, pad = 0): Box {
  return fitBox(area, img.w / img.h, pad)
}

/** The picture's size at zoom 1: just covering a frame (cover). */
export function coverSize(img: Size, frame: Size): Size {
  const s = Math.max(frame.w / img.w, frame.h / img.h)
  return { w: img.w * s, h: img.h * s }
}

/** How far in a picture can be zoomed: never past MAX_ZOOM, nor so far that the frame shows under MIN_CROP_PX pixels. */
export function maxZoom(img: Size, frame: Size): number {
  const base = coverSize(img, frame)
  // source pixels across the frame at zoom z: frame.w * img.w / (base.w * z)
  const bySource = (frame.w * img.w) / (base.w * MIN_CROP_PX)
  return Math.max(1, Math.min(MAX_ZOOM, bySource))
}

/** How far the picture's centre may move from the frame's at zoom z, each way. */
export function limits(base: Size, frame: Size, z: number): Point {
  return { x: Math.max(0, (base.w * z - frame.w) / 2), y: Math.max(0, (base.h * z - frame.h) / 2) }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The nearest view in which the picture covers the frame. */
export function clampView(v: View, base: Size, frame: Size, zMax: number): View {
  const z = clamp(v.z, 1, Math.max(1, zMax))
  const l = limits(base, frame, z)
  return { x: clamp(v.x, -l.x, l.x), y: clamp(v.y, -l.y, l.y), z }
}

/** Past the limits, the picture follows with growing resistance (a rubber band), for a view under a finger. */
export function rubberView(v: View, base: Size, frame: Size, zMax: number): View {
  const lo = 0
  const hi = Math.log(Math.max(1, zMax))
  const lz = Math.log(Math.max(v.z, 1e-3))
  // zoom resists in log space: about 1.4x past either end at most
  const z = Math.exp(lz < lo ? lo - rubber(lo - lz, 0.35) : lz > hi ? hi + rubber(lz - hi, 0.35) : lz)
  const l = limits(base, frame, z)
  const band = (d: number, lim: number, dim: number) => (d > lim ? lim + rubber(d - lim, dim) : d < -lim ? -lim - rubber(-lim - d, dim) : d)
  return { x: band(v.x, l.x, frame.w * 0.5), y: band(v.y, l.y, frame.h * 0.5), z }
}

/** Zooms to `z` keeping the point of the picture under `at` (relative to the frame's centre) where it is. */
export function zoomAt(v: View, z: number, at: Point): View {
  const k = z / v.z
  return { x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k, z }
}

/**
 * A two-finger gesture: the view when it started, the fingers' midpoint then and now (relative to the frame's centre),
 * and how far apart they are now compared with then. The picture point under the first midpoint stays under the
 * fingers, so pinching also pans.
 */
export function pinchView(start: View, from: Point, to: Point, ratio: number): View {
  const z = start.z * ratio
  return { x: to.x - (from.x - start.x) * ratio, y: to.y - (from.y - start.y) * ratio, z }
}

/** Double-tap: zoomed out, zoom in on the tapped point; zoomed in, back to the whole frame. Result is valid. */
export function doubleTapView(v: View, at: Point, base: Size, frame: Size, zMax: number): View {
  if (v.z > 1.15) return { ...IDENTITY }
  return clampView(zoomAt(v, Math.min(TAP_ZOOM, zMax), at), base, frame, zMax)
}

/** Whether a view differs from the starting one (for the Reset button). */
export function isAdjusted(v: View): boolean {
  return Math.abs(v.z - 1) > 0.01 || Math.abs(v.x) > 0.5 || Math.abs(v.y) > 0.5
}

/** The part of the picture inside the frame, in the picture's own pixels (rounded, kept within the picture). */
export function cropRect(v: View, img: Size, frame: Size): Box {
  const base = coverSize(img, frame)
  const k = img.w / (base.w * v.z) // source pixels per screen pixel
  const left = (base.w * v.z) / 2 - v.x - frame.w / 2
  const top = (base.h * v.z) / 2 - v.y - frame.h / 2
  const w = Math.min(img.w, frame.w * k)
  const h = Math.min(img.h, frame.h * k)
  const x = clamp(left * k, 0, img.w - w)
  const y = clamp(top * k, 0, img.h - h)
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }
}

/** The output size for a crop: at most `maxSide` on its longest side, never enlarged. */
export function outputSize(crop: Size, maxSide = OUTPUT_MAX_SIDE): Size {
  const s = Math.min(1, maxSide / Math.max(crop.w, crop.h))
  return { w: Math.max(1, Math.round(crop.w * s)), h: Math.max(1, Math.round(crop.h * s)) }
}

/**
 * Where a frame-shaped box lands on another of the same shape (the hero): for the cropped photo's flight. A point at
 * `p` (in the same coordinates as both boxes) goes to the returned point, and sizes scale by `scale`.
 */
export function mapBox(from: Box, to: Box): { scale: number; map: (p: Point) => Point } {
  const scale = to.w / from.w
  const fc = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
  const tc = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
  return { scale, map: (p) => ({ x: tc.x + (p.x - fc.x) * scale, y: tc.y + (p.y - fc.y) * scale }) }
}
