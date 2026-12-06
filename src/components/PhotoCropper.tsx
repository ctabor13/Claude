// The photo stage: a chosen picture grows out of its thumbnail to be seen large ("look"), then is framed for the
// recipe's hero ("crop": drag, pinch, wheel, double-tap, reset), and the result flies into the hero it is for.
// Part of the lazy photo finder (PhotoFinderSheet.tsx); also opened on its own to adjust a recipe's photo.
//
// One <img>, moved by three motion values: its centre (cx, cy, in the stage's pixels) and its zoom z, relative to
// `base`, the size that just covers the 4:5 frame. Growing from a tile, landing in the hero and going home again
// animate those plus a clip box (the tile's, the frame's, the hero's), all on the same spring, so the picture stays one
// continuous thing. Gestures write the motion values directly (never React state per frame) and hand their velocity to
// the spring that settles them. Reduced motion: fades instead of flights; gestures still follow the finger.
import { animate, motion, useMotionValue, type AnimationPlaybackControlsWithThen, type MotionValue, type Transition } from 'motion/react'
import { Check, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { overlayRoot } from './Sheet'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { toast } from '../store/toast'
import { spring, velocityTracker } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import type { PickedPhoto } from '../lib/photoFinder'
import {
  clampView, containBox, corsProxy, coverSize, cropRect, doubleTapView, fitBox, HERO_ASPECT, isAdjusted, isNative,
  loadPhoto, mapBox, maxZoom, pinchView, rubberView, storeCrop, storeWhole, zoomAt, IDENTITY,
  type Box, type LoadedPhoto, type Point, type Size, type View,
} from '../lib/photoSearch'

export interface StageSource {
  /** shown at once: the thumbnail already on screen */
  thumb: string
  /** its pixel size, when known (the tile measured it) */
  thumbSize?: Size
  /** the full picture's size, when the source said */
  size?: Size
  /** where to download the full picture from, best first */
  urls: string[]
  site?: string
  title?: string
  credit?: string
}

interface Props {
  source: StageSource
  /** where it grows from and goes home to (a gallery tile, the hero), or null when that is gone or out of view */
  from?: () => HTMLElement | null
  /** straight to framing: adjusting the recipe's own photo, a photo from the phone */
  startCrop?: boolean
  /** adjusting the recipe's current photo: no "Use as is" (that would change nothing) */
  adjust?: boolean
  /** where the result settles (the recipe's hero, the editor's cover) */
  target: () => HTMLElement | null
  /** a photo was chosen and starts flying home (the gallery can close underneath) */
  onLaunch?: () => void
  /** the photo is stored: put it on the recipe */
  onPicked: (p: PickedPhoto) => void
  /** the full picture can't be downloaded at all */
  onBroken?: () => void
  /** gone, after its exit */
  onClosed: () => void
}

type Phase = 'enter' | 'look' | 'crop' | 'saving' | 'fly' | 'leave'

interface Geo {
  stage: Size
  area: Box
  img: Size
  frame: Box
  base: Size
  look: Box
  zMax: number
}

interface ClipBox extends Box {
  r: number
}

/** The longest side, in device pixels, the picture's element is drawn at (see paint). */
const RENDER_MAX = 2048
function renderScale(base: Size): number {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  return Math.min(1, RENDER_MAX / (Math.max(base.w, base.h) * dpr))
}

/** the crop frame's corner radius (.pc-frame in PhotoFinderSheet.css) */
const FRAME_RADIUS = 22
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Resolves once the hero shows its new photo (RecipeImage fades a photo in the first time), or after a moment. */
function heroShows(el: HTMLElement | null): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    const check = () => {
      const img = el?.querySelector('img')
      const shown = !!img && img.complete && img.naturalWidth > 0 && parseFloat(getComputedStyle(img).opacity) > 0.97
      if (shown || !el || performance.now() - t0 > 900) resolve()
      else requestAnimationFrame(check)
    }
    // the recipe re-renders with the new photo first
    requestAnimationFrame(check)
  })
}
const radiusOf = (el: Element | null | undefined) => (el ? parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 : 0)
const coarse = () => {
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return true
  }
}

export function PhotoStage({ source, from, startCrop, adjust, target, onLaunch, onPicked, onBroken, onClosed }: Props) {
  const reduce = useReduceMotion()
  const wide = useWide()
  const [phase, setPhaseState] = useState<Phase>('enter')
  // While the picture fills the screen, everything underneath stops being drawn: a phone's graphics memory then goes
  // to the picture alone (with the recipe list, the editor and the gallery all still drawn, a phone can run short and
  // leave parts of the picture or its buttons undrawn). They come back before the picture flies home.
  const covering = phase === 'look' || phase === 'crop' || phase === 'saving'
  useLayoutEffect(() => {
    if (!covering) return
    const t = setTimeout(() => document.documentElement.classList.add('pc-covered'), 320)
    return () => {
      clearTimeout(t)
      document.documentElement.classList.remove('pc-covered')
    }
  }, [covering])
  const phaseRef = useRef<Phase>('enter')
  const setPhase = (p: Phase) => {
    phaseRef.current = p
    setPhaseState(p)
  }
  const [thumbSize, setThumbSize] = useState<Size | undefined>(source.thumbSize)
  const [loaded, setLoaded] = useState<LoadedPhoto | null>(null)
  const [failed, setFailed] = useState(false)
  const [changed, setChanged] = useState(false)
  const [hint, setHintState] = useState(true)
  const hintOn = useRef(true)
  const hideHint = () => {
    if (!hintOn.current) return
    hintOn.current = false
    setHintState(false)
  }
  const loading = useRef<Promise<LoadedPhoto | null> | null>(null)

  const root = useRef<HTMLDivElement>(null)
  const areaEl = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const imgEl = useRef<HTMLImageElement>(null)
  const [areaBox, setAreaBox] = useState<{ stage: Size; area: Box } | null>(null)

  const cx = useMotionValue(0)
  const cy = useMotionValue(0)
  const z = useMotionValue(1)
  const clipP = useMotionValue(1)
  const veil = useMotionValue(0)
  const alpha = useMotionValue(1)
  const clip = useRef<{ from: ClipBox; to: ClipBox } | null>(null)

  // Natural size: the full picture's once it is here, else what the source said, else the thumbnail's.
  const img: Size | undefined = loaded?.size ?? (source.size && thumbSize ? source.size : thumbSize)
  const geo = useRef<Geo | null>(null)
  const g: Geo | null =
    areaBox && img
      ? (() => {
          const frame = fitBox(areaBox.area, HERO_ASPECT, wide ? 28 : 18)
          return {
            ...areaBox,
            img,
            frame,
            base: coverSize(img, frame),
            look: containBox(img, areaBox.area, wide ? 24 : 10),
            zMax: maxZoom(img, frame),
          }
        })()
      : null

  /* ------------------------------------------------------------- painting */

  const paint = useCallback(() => {
    const G = geo.current
    const el = imgEl.current
    const lay = layer.current
    if (!G || !el || !lay) return
    // The element is drawn at most RENDER_MAX device pixels on its longest side (a big picture as one layer can be
    // more than a phone's graphics can hold, and show blank or cut off), and the transform makes up the difference.
    const s = renderScale(G.base)
    el.style.width = `${G.base.w * s}px`
    el.style.height = `${G.base.h * s}px`
    el.style.transform = `translate3d(${cx.get() - (G.base.w * s) / 2}px, ${cy.get() - (G.base.h * s) / 2}px, 0) scale(${z.get() / s})`
    const c = clip.current
    if (!c) {
      lay.style.clipPath = ''
      return
    }
    const t = clipP.get()
    const x = lerp(c.from.x, c.to.x, t)
    const y = lerp(c.from.y, c.to.y, t)
    const w = lerp(c.from.w, c.to.w, t)
    const h = lerp(c.from.h, c.to.h, t)
    const r = Math.max(0, lerp(c.from.r, c.to.r, t))
    lay.style.clipPath = `inset(${y}px ${G.stage.w - x - w}px ${G.stage.h - y - h}px ${x}px round ${r}px)`
  }, [cx, cy, z, clipP])

  useEffect(() => {
    const off = [cx, cy, z, clipP].map((v) => v.on('change', paint))
    return () => off.forEach((f) => f())
  }, [cx, cy, z, clipP, paint])

  const runs = useRef<AnimationPlaybackControlsWithThen[]>([])
  const stopAll = () => {
    for (const r of runs.current) r.stop()
    runs.current = []
  }
  const go = (v: MotionValue<number>, to: number, opts: Transition) => {
    // Zoom and clip progress are small numbers: a spring must settle to a hair, not to the presets' half pixel.
    const a = animate(v, to, v === z || v === clipP ? { ...opts, restDelta: 0.0005, restSpeed: 0.005 } : opts)
    runs.current.push(a)
    return a
  }
  const moving = (on: boolean) => root.current?.toggleAttribute('data-moving', on)

  /* ------------------------------------------------------------- geometry */

  const toStage = (r: DOMRect | null | undefined): Box | null => {
    const s = root.current?.getBoundingClientRect()
    if (!r || !s || !r.width || !r.height) return null
    return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height }
  }
  const onScreen = (b: Box | null, G: Geo): b is Box => !!b && b.y + b.h > 8 && b.y < G.stage.h - 8 && b.x + b.w > 8 && b.x < G.stage.w - 8

  const measure = useCallback(() => {
    const s = root.current?.getBoundingClientRect()
    const a = areaEl.current?.getBoundingClientRect()
    if (!s || !a || !a.width || !a.height) return
    setAreaBox({ stage: { w: s.width, h: s.height }, area: { x: a.left - s.left, y: a.top - s.top, w: a.width, h: a.height } })
  }, [])
  useLayoutEffect(() => {
    measure()
    const ro = new ResizeObserver(measure)
    if (root.current) ro.observe(root.current)
    if (areaEl.current) ro.observe(areaEl.current)
    // Rotation, the keyboard going away, the address bar: measured again once the screen has settled.
    const later = () => requestAnimationFrame(() => requestAnimationFrame(measure))
    window.addEventListener('resize', later)
    window.addEventListener('orientationchange', later)
    window.visualViewport?.addEventListener('resize', later)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', later)
      window.removeEventListener('orientationchange', later)
      window.visualViewport?.removeEventListener('resize', later)
    }
  }, [measure])

  const view = (): View => {
    const G = geo.current!
    return { x: cx.get() - (G.frame.x + G.frame.w / 2), y: cy.get() - (G.frame.y + G.frame.h / 2), z: z.get() }
  }
  const setView = (v: View) => {
    const G = geo.current!
    cx.set(G.frame.x + G.frame.w / 2 + v.x)
    cy.set(G.frame.y + G.frame.h / 2 + v.y)
    z.set(v.z)
  }
  const lookState = (G: Geo) => ({ cx: G.look.x + G.look.w / 2, cy: G.look.y + G.look.h / 2, z: G.look.w / G.base.w })
  const cropState = (G: Geo, v: View = IDENTITY) => ({ cx: G.frame.x + G.frame.w / 2 + v.x, cy: G.frame.y + G.frame.h / 2 + v.y, z: v.z })
  /** what part of the picture shows now: its box, within the stage */
  const visibleNow = (G: Geo): Box => {
    const w = G.base.w * z.get()
    const h = G.base.h * z.get()
    const x0 = Math.max(0, cx.get() - w / 2)
    const y0 = Math.max(0, cy.get() - h / 2)
    const x1 = Math.min(G.stage.w, cx.get() + w / 2)
    const y1 = Math.min(G.stage.h, cy.get() + h / 2)
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
  }

  /* ------------------------------------------------------------- the picture */

  // The thumbnail's size, when the tile didn't know it.
  useEffect(() => {
    if (thumbSize) return
    let live = true
    const i = new Image()
    i.src = source.thumb
    i.decode().then(
      () => live && setThumbSize({ w: i.naturalWidth, h: i.naturalHeight }),
      () => live && setThumbSize({ w: 4, h: 5 }),
    )
    return () => {
      live = false
    }
  }, [source.thumb, thumbSize])

  // The full picture, downloaded so it can be cropped. Started at once: looking at it gives it time.
  useEffect(() => {
    let live = true
    const p = loadPhoto(source.urls, { native: isNative, corsProxy: corsProxy() }).then(
      (photo) => {
        if (live) {
          setLoaded(photo)
          requestAnimationFrame(() => requestAnimationFrame(measure))
        }
        else photo.release()
        return photo
      },
      () => {
        if (live) setFailed(true)
        return null
      },
    )
    loading.current = p
    return () => {
      live = false
      void p.then((photo) => photo?.release())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Geometry changed (measured, the full picture arrived with its real shape, a rotation): keep the picture in place.
  const placed = useRef<Geo | null>(null)
  useLayoutEffect(() => {
    geo.current = g
  })
  useLayoutEffect(() => {
    geo.current = g
    const prev = placed.current
    placed.current = g
    if (!g) return
    if (!prev) {
      enter(g)
      return
    }
    const same = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
    if (same(prev.frame, g.frame) && same(prev.look, g.look) && prev.base.w === g.base.w && prev.base.h === g.base.h) return
    const ph = phaseRef.current
    if (ph === 'look' || ph === 'crop') {
      // Anything still moving (the grow, the step into the frame) was aiming at the old layout: stop it and settle on
      // the new one, or the picture ends up sized and clipped for a screen that's gone.
      stopAll()
      clip.current = null
      moving(false)
      veil.jump(1)
      alpha.jump(1)
    }
    if (ph === 'look') {
      const s = lookState(g)
      cx.jump(s.cx)
      cy.jump(s.cy)
      z.jump(s.z)
    } else if (ph === 'crop') {
      const pf = prev.frame
      const k = g.frame.w / pf.w
      const v = { x: (cx.get() - (pf.x + pf.w / 2)) * k, y: (cy.get() - (pf.y + pf.h / 2)) * k, z: z.get() }
      setView(clampView(v, g.base, g.frame, g.zMax))
    }
    paint()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g ? [g.stage.w, g.stage.h, g.frame.x, g.frame.y, g.frame.w, g.frame.h, g.base.w, g.base.h, g.look.x, g.look.y, g.look.w, g.look.h, g.zMax].join() : ''])

  /* ------------------------------------------------------------- motion */

  function enter(G: Geo) {
    const end = startCrop ? cropState(G) : lookState(G)
    const fromEl = from?.()
    const T = toStage(fromEl?.getBoundingClientRect())
    veil.jump(0)
    if (!T || reduce || !onScreen(T, G)) {
      // Nothing to grow from (or keeping still): it fades in, rising a touch unless motion is reduced.
      cx.jump(end.cx)
      cy.jump(end.cy)
      z.jump(reduce ? end.z : end.z * 0.94)
      paint()
      alpha.jump(0)
      go(alpha, 1, { duration: reduce ? 0.14 : 0.2 })
      go(veil, 1, { duration: reduce ? 0.14 : 0.2 })
      if (!reduce) go(z, end.z, spring.settle)
      setPhase(startCrop ? 'crop' : 'look')
      return
    }
    // Grow out of the tile: the tile shows the picture covering its box, so start exactly like that.
    cx.jump(T.x + T.w / 2)
    cy.jump(T.y + T.h / 2)
    z.jump(coverSize(G.img, T).w / G.base.w)
    const endBox: Box = startCrop ? { x: 0, y: 0, w: G.stage.w, h: G.stage.h } : G.look
    clip.current = { from: { ...T, r: radiusOf(fromEl) }, to: { ...endBox, r: startCrop ? 0 : 6 } }
    clipP.jump(0)
    paint()
    moving(true)
    go(veil, 1, { duration: 0.26, ease: [0.22, 1, 0.36, 1] })
    go(cx, end.cx, spring.morph)
    go(cy, end.cy, spring.morph)
    go(z, end.z, spring.morph)
    const a = go(clipP, 1, spring.morph)
    void a.then(() => {
      if (runs.current.includes(a)) {
        clip.current = null
        paint()
        moving(false)
      }
    })
    setPhase(startCrop ? 'crop' : 'look')
  }

  /** look -> crop: the picture fills the frame, the frame fades in around it */
  const toCrop = () => {
    const G = geo.current
    if (!G) return
    buzz('light')
    stopAll()
    clip.current = null
    const end = cropState(G)
    setPhase('crop')
    if (reduce) {
      cx.jump(end.cx)
      cy.jump(end.cy)
      z.jump(end.z)
      return
    }
    moving(true)
    go(cx, end.cx, spring.settle)
    go(cy, end.cy, spring.settle)
    void go(z, end.z, spring.settle).then(() => moving(false))
  }

  const close = () => {
    const ph = phaseRef.current
    if (ph === 'fly' || ph === 'leave' || ph === 'saving') return
    const G = geo.current
    stopAll()
    setPhase('leave')
    const fromEl = from?.()
    const T = toStage(fromEl?.getBoundingClientRect())
    if (!G || !T || reduce || !onScreen(T, G)) {
      go(veil, 0, { duration: 0.16 })
      void go(alpha, 0, { duration: 0.18 }).then(onClosed)
      return
    }
    moving(true)
    clip.current = { from: { ...(ph === 'crop' ? G.frame : visibleNow(G)), r: ph === 'crop' ? FRAME_RADIUS : 6 }, to: { ...T, r: radiusOf(fromEl) } }
    clipP.jump(0)
    go(veil, 0, { duration: 0.24, ease: [0.4, 0, 1, 1] })
    go(cx, T.x + T.w / 2, spring.morph)
    go(cy, T.y + T.h / 2, spring.morph)
    go(z, coverSize(G.img, T).w / G.base.w, spring.morph)
    void go(clipP, 1, spring.morph).then(onClosed)
  }
  useBackHandler(phase === 'enter' || phase === 'look' || phase === 'crop', close)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  /**
   * The photo flies into the hero at once: the frame (or the whole picture) maps onto the hero's box. It is kept on the
   * device once it has landed, while nothing moves (encoding a big photo would cost the flight frames), and goes on the
   * recipe then; this copy lets go when the hero shows the same photo.
   */
  const fly = (cropped: boolean, fromCrop: boolean, keep: () => Promise<PickedPhoto>) => {
    const G = geo.current
    const el = target()
    stopAll()
    setPhase('fly')
    onLaunch?.()
    const H = toStage(el?.getBoundingClientRect())
    const land = async () => {
      let ok = true
      try {
        const picked = await keep()
        buzz('success')
        onPicked(picked)
        await heroShows(el)
        el?.classList.remove('pf-landed')
        void el?.offsetWidth
        el?.classList.add('pf-landed')
        window.setTimeout(() => el?.classList.remove('pf-landed'), 900)
      } catch {
        ok = false
        buzz('error')
        toast({ text: 'Couldn’t keep that photo. Try another one.', icon: 'info' })
      }
      go(veil, 0, { duration: 0.18 })
      await animate(alpha, 0, { duration: ok ? 0.2 : 0.16, ease: [0.4, 0, 1, 1] })
      onClosed()
    }
    if (!G || !H || reduce || !onScreen(H, G)) {
      void land()
      return
    }
    moving(true)
    const radius = radiusOf(el)
    const start = fromCrop ? G.frame : visibleNow(G)
    let end: { cx: number; cy: number; z: number }
    if (cropped) {
      const { scale, map } = mapBox(G.frame, H)
      const c = map({ x: cx.get(), y: cy.get() })
      end = { cx: c.x, cy: c.y, z: z.get() * scale }
    } else {
      end = { cx: H.x + H.w / 2, cy: H.y + H.h / 2, z: coverSize(G.img, H).w / G.base.w }
    }
    clip.current = { from: { ...start, r: fromCrop ? FRAME_RADIUS : 6 }, to: { ...H, r: radius } }
    clipP.jump(0)
    go(veil, 0, { duration: 0.32, ease: [0.4, 0, 0.2, 1] })
    go(cx, end.cx, spring.morph)
    go(cy, end.cy, spring.morph)
    go(z, end.z, spring.morph)
    void go(clipP, 1, spring.morph).then(() => {
      moving(false)
      void land()
    })
  }

  /* ------------------------------------------------------------- saving */

  const save = async (whole: boolean) => {
    const ph = phaseRef.current
    if (ph === 'saving' || ph === 'fly' || ph === 'leave') return
    const fromCrop = ph === 'crop'
    const v = geo.current && fromCrop ? view() : IDENTITY
    const frame = geo.current?.frame
    setPhase('saving')
    buzz('medium')
    // The full picture is usually here by now; if not, the frame flashes while it arrives.
    const photo = loaded ?? (await loading.current)
    if (!photo) {
      buzz('error')
      setFailed(true)
      setPhase(fromCrop ? 'crop' : 'look')
      return
    }
    const cropped = photo.readable && !whole && !!frame
    fly(cropped, fromCrop, async () => {
      if (!photo.readable) return { image: photo.url }
      if (cropped) {
        const { ref, color } = await storeCrop(photo.img, cropRect(v, photo.size, frame))
        return { image: ref, imageColor: color }
      }
      const blob = photo.blob ?? (await (await fetch(photo.src)).blob())
      const { ref, color } = await storeWhole(blob)
      return { image: ref, imageColor: color }
    })
  }

  const useIt = () => {
    // A picture the browser may show but not read can't be cropped: it is used as it is.
    if (loaded && !loaded.readable) return void save(true)
    if (phaseRef.current === 'look' || phaseRef.current === 'enter') toCrop()
  }

  /* ------------------------------------------------------------- gestures */

  useEffect(() => {
    const el = areaEl.current
    if (!el) return
    const pts = new Map<number, Point>()
    let pan: { start: View; sx: number; sy: number } | null = null
    let pinch: { start: View; mid: Point; d: number } | null = null
    let lastMid: Point = { x: 0, y: 0 }
    let tap: { t: number; x: number; y: number; far: boolean } | null = null
    let lastTap: { t: number; x: number; y: number } | null = null
    const vx = velocityTracker()
    const vy = velocityTracker()
    const local = (e: PointerEvent): Point => {
      const s = root.current!.getBoundingClientRect()
      return { x: e.clientX - s.left, y: e.clientY - s.top }
    }
    const rel = (p: Point): Point => {
      const G = geo.current!
      return { x: p.x - (G.frame.x + G.frame.w / 2), y: p.y - (G.frame.y + G.frame.h / 2) }
    }
    const anchor = () => {
      const list = [...pts.values()]
      pan = null
      pinch = null
      if (list.length === 1) pan = { start: view(), sx: list[0].x, sy: list[0].y }
      else if (list.length >= 2) {
        const [a, b] = list
        pinch = { start: view(), mid: rel({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)) }
      }
      vx.reset()
      vy.reset()
    }
    const settle = (vX: number, vY: number) => {
      const G = geo.current
      if (!G) return
      let v = view()
      const zc = Math.min(Math.max(v.z, 1), G.zMax)
      if (zc !== v.z) v = zoomAt(v, zc, lastMid)
      const target = clampView({ x: v.x + vX * 0.08, y: v.y + vY * 0.08, z: v.z }, G.base, G.frame, G.zMax)
      const end = cropState(G, target)
      setChanged(isAdjusted(target))
      if (reduce) {
        setView(target)
        moving(false)
        return
      }
      go(cx, end.cx, { ...spring.settle, velocity: vX })
      go(cy, end.cy, { ...spring.settle, velocity: vY })
      void go(z, end.z, spring.settle).then(() => moving(false))
    }
    const down = (e: PointerEvent) => {
      if (phaseRef.current !== 'crop' || !geo.current) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      e.preventDefault()
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* gone already */
      }
      stopAll()
      moving(true)
      const p = local(e)
      pts.set(e.pointerId, p)
      tap = pts.size === 1 ? { t: e.timeStamp, x: p.x, y: p.y, far: false } : null
      anchor()
      hideHint()
    }
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId) || !geo.current) return
      const G = geo.current
      const p = local(e)
      pts.set(e.pointerId, p)
      if (tap && Math.hypot(p.x - tap.x, p.y - tap.y) > 8) tap.far = true
      if (pinch) {
        const [a, b] = [...pts.values()]
        const mid = rel({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
        lastMid = mid
        const d = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))
        setView(rubberView(pinchView(pinch.start, pinch.mid, mid, d / pinch.d), G.base, G.frame, G.zMax))
      } else if (pan) {
        const v = { x: pan.start.x + p.x - pan.sx, y: pan.start.y + p.y - pan.sy, z: pan.start.z }
        setView(rubberView(v, G.base, G.frame, G.zMax))
      }
      vx.add(cx.get(), e.timeStamp)
      vy.add(cy.get(), e.timeStamp)
    }
    const up = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return
      pts.delete(e.pointerId)
      if (pts.size) {
        anchor()
        return
      }
      const G = geo.current
      const t = tap
      tap = null
      pan = null
      pinch = null
      if (G && t && !t.far && e.timeStamp - t.t < 280 && e.type === 'pointerup') {
        const last = lastTap
        if (last && e.timeStamp - last.t < 320 && Math.hypot(t.x - last.x, t.y - last.y) < 36) {
          lastTap = null
          const target = doubleTapView(view(), rel(t), G.base, G.frame, G.zMax)
          buzz('selection')
          setChanged(isAdjusted(target))
          const end = cropState(G, target)
          if (reduce) {
            setView(target)
            moving(false)
            return
          }
          go(cx, end.cx, spring.settle)
          go(cy, end.cy, spring.settle)
          void go(z, end.z, spring.settle).then(() => moving(false))
          return
        }
        lastTap = { t: e.timeStamp, x: t.x, y: t.y }
      }
      settle(e.type === 'pointercancel' ? 0 : vx.get(), e.type === 'pointercancel' ? 0 : vy.get())
    }
    let wheelEnd: number | undefined
    const wheel = (e: WheelEvent) => {
      const G = geo.current
      if (phaseRef.current !== 'crop' || !G) return
      e.preventDefault()
      stopAll()
      moving(true)
      hideHint()
      const step = e.deltaMode === 1 ? 0.06 : 0.0025
      const v = view()
      const nz = Math.min(G.zMax, Math.max(1, v.z * Math.exp(-e.deltaY * step)))
      const p = local(e as unknown as PointerEvent)
      const next = clampView(zoomAt(v, nz, rel(p)), G.base, G.frame, G.zMax)
      setView(next)
      window.clearTimeout(wheelEnd)
      wheelEnd = window.setTimeout(() => {
        moving(false)
        setChanged(isAdjusted(view()))
      }, 160)
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.clearTimeout(wheelEnd)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce])

  const reset = () => {
    const G = geo.current
    if (!G) return
    buzz('selection')
    stopAll()
    setChanged(false)
    const end = cropState(G)
    if (reduce) return setView(IDENTITY)
    moving(true)
    go(cx, end.cx, spring.settle)
    go(cy, end.cy, spring.settle)
    void go(z, end.z, spring.settle).then(() => moving(false))
  }

  /* ------------------------------------------------------------- render */

  const unreadable = !!loaded && !loaded.readable
  const busy = phase === 'saving'
  const frame = g?.frame
  const showCrop = phase === 'crop' || phase === 'saving'
  const touch = coarse()

  return createPortal(
    <motion.div className="pc" ref={root} data-phase={phase} style={{ opacity: alpha }} role="dialog" aria-modal="true" aria-label="Photo">
      <motion.div className="pc-veil" style={{ opacity: veil }} />
      <div className="pc-layer" ref={layer}>
        <img
          ref={imgEl}
          className="pc-img"
          src={loaded?.src ?? source.thumb}
          alt={source.title ?? ''}
          draggable={false}
          referrerPolicy="no-referrer"
          style={g ? { width: g.base.w * renderScale(g.base), height: g.base.h * renderScale(g.base) } : { visibility: 'hidden' }}
        />
      </div>
      {frame && (
        <div className="pc-frame" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} aria-hidden>
          <span className="pc-grid" />
          <i className="pc-corner tl" />
          <i className="pc-corner tr" />
          <i className="pc-corner bl" />
          <i className="pc-corner br" />
        </div>
      )}

      <div className="pc-top">
        <button type="button" className="icon-btn glass" aria-label="Close" onClick={close}>
          <X size={22} strokeWidth={2.4} />
        </button>
        <div className="pc-heading">
          <p className="pc-title">{showCrop ? (adjust ? 'Adjust photo' : 'Frame it') : source.site}</p>
          {showCrop && (
            <p className="pc-hint" data-off={hint && !busy ? undefined : ''}>
              {touch ? 'Drag to move · pinch to zoom' : 'Drag to move · scroll to zoom'}
            </p>
          )}
        </div>
        <button
          type="button"
          className="icon-btn glass pc-reset"
          aria-label="Reset"
          data-on={showCrop && changed ? '' : undefined}
          tabIndex={showCrop && changed ? 0 : -1}
          onClick={reset}
        >
          <RotateCcw size={20} strokeWidth={2.4} />
        </button>
      </div>

      <div className="pc-area" ref={areaEl} />

      <div className="pc-bottom">
        {failed && !loaded ? (
          <div className="pc-bar">
            <p className="pc-note">This photo couldn’t be downloaded. Try another one.</p>
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => {
                onBroken?.()
                close()
              }}
            >
              Back
            </button>
          </div>
        ) : showCrop && unreadable ? (
          <div className="pc-bar">
            <p className="pc-note">This site doesn’t let the browser crop its photo. It can be used as it is.</p>
            <button type="button" className="btn btn-primary pc-use" disabled={busy} onClick={() => void save(true)}>
              {busy ? <LoaderCircle size={20} className="pc-spin" /> : <Check size={20} strokeWidth={2.6} />}
              Use as is
            </button>
          </div>
        ) : showCrop ? (
          <div className="pc-bar">
            {!adjust && (
              <button type="button" className="btn btn-ghost pc-asis" disabled={busy} onClick={() => void save(true)}>
                Use as is
              </button>
            )}
            <button type="button" className="btn btn-primary pc-use" disabled={busy || (!!adjust && !changed)} onClick={() => void save(false)}>
              {busy ? <LoaderCircle size={20} className="pc-spin" /> : <Check size={20} strokeWidth={2.6} />}
              {adjust ? 'Save' : 'Done'}
            </button>
          </div>
        ) : (
          <div className="pc-bar">
            <div className="pc-meta">
              {source.title && <p className="pc-meta-title">{source.title}</p>}
              <p className="pc-meta-src">
                {unreadable ? 'Used as it is: this site doesn’t allow cropping in the browser' : (source.credit ?? source.site)}
              </p>
            </div>
            <button type="button" className="btn btn-primary pc-use" disabled={busy || phase === 'fly'} onClick={useIt}>
              {busy ? <LoaderCircle size={20} className="pc-spin" /> : <Check size={20} strokeWidth={2.6} />}
              Use this photo
            </button>
          </div>
        )}
      </div>
    </motion.div>,
    overlayRoot(),
  )
}
