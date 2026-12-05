/*
  The archive's depth, part 3: puts a scene behind the shelf and moves it with the scrolls.

  - Built and painted once per size, in idle time (a few ms at a go, far layer first), then faded in. After
    that each layer is a still texture: nothing repaints while you scroll.
  - Parallax: where scroll-driven animations exist (Chromium 116+, every current Android System WebView),
    each layer's transforms are CSS animations on two named scroll timelines, the page (--arc-page) and the
    shelf (--arc-shelf): compositor only, no script per frame. Elsewhere one passive listener per scroller
    writes the same transforms in a frame callback.
  - Still (reduced motion): no parallax, no drift, no flying books; the depth stays.
  - A scene may bring an organizer (organize.ts): books that fly between shelves, as sprites inside the layers.
*/
import { padsOf, paintSteps, PAGE_RANGE, type LayerDef, type View } from './engine'
import { startOrganizer, type Organizer } from './organize'
import { sceneByKey } from './scenes'
import './archive.css'

export interface ArchiveHandle {
  setStill(still: boolean): void
  destroy(): void
}

/** Matches the CSS: @supports (animation-timeline: scroll()) and (timeline-scope: --a) */
export const SCROLL_TIMELINES =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timeline', 'scroll()') && CSS.supports('timeline-scope', '--a')

/** Runs cb in idle time with a budget in ms (what the browser says is left, 4..12 ms). */
const idle = (cb: (budget: number) => void): (() => void) => {
  if (typeof window.requestIdleCallback === 'function') {
    const h = window.requestIdleCallback((d) => cb(Math.max(4, Math.min(12, d.timeRemaining()))), { timeout: 600 })
    return () => window.cancelIdleCallback(h)
  }
  const t = window.setTimeout(() => cb(6), 16)
  return () => window.clearTimeout(t)
}

interface Live {
  el: HTMLDivElement
  cv: HTMLCanvasElement
  def: LayerDef
  /** where flying books live (the self-organizing archive): moves with the canvas */
  act?: HTMLDivElement
  pads: { l: number; t: number }
}

/**
 * Mounts scene `key` into `host` (an empty .arc-deep element). `root` holds the screen (.cb scroller, shelf);
 * the backdrop measures the shelf there so the archive's vanishing point sits behind the volume in focus.
 */
export function mountArchive(host: HTMLElement, key: string, opts: { root: HTMLElement; still: boolean; onPainted?: (ms: number) => void }): ArchiveHandle {
  const scene = sceneByKey(key)
  if (!scene) return { setStill() {}, destroy() {} }
  const root = opts.root
  let still = opts.still
  host.dataset.scene = scene.id
  host.dataset.mode = scene.mode ?? 'slide'
  host.toggleAttribute('data-still', still)
  const veil = document.createElement('div')
  veil.className = 'arc-deep-veil'
  host.appendChild(veil)

  let layers: Live[] = []
  let organizer: Organizer | null = null
  let cancel: (() => void) | null = null
  let size = { w: 0, h: 0 }
  let first = true
  const scroller = root.querySelector<HTMLElement>('.cb')
  const shelf = root.querySelector<HTMLElement>('.arc-shelf')

  // The shelf pans the layers over eight volumes, centred on the one it opens on (All recipes, the second), so
  // the scene sits exactly as composed on arrival: --pan-from .. --pan-to on the shelf's scroll timeline.
  let step = 144
  const PAN_BEFORE = 4
  const PAN_AFTER = 4
  const measureStep = () => {
    const vols = shelf?.querySelectorAll<HTMLElement>('.arc-vol')
    if (vols && vols.length > 1) step = vols[1].offsetLeft - vols[0].offsetLeft || step
    host.style.setProperty('--pan-from', `${(1 - PAN_BEFORE) * step}px`)
    host.style.setProperty('--pan-to', `${(1 + PAN_AFTER) * step}px`)
  }

  const measure = (): View | null => {
    const w = host.clientWidth
    const h = host.clientHeight
    if (!w || !h) return null
    measureStep()
    const top = host.getBoundingClientRect().top
    const ledgeEl = root.querySelector('.arc-ledge')
    const vol = root.querySelector<HTMLElement>('.arc-vol')
    const ledge = ledgeEl ? ledgeEl.getBoundingClientRect().top - top + (scroller?.scrollTop ?? 0) : h * 0.45
    const volH = vol?.offsetHeight || 230
    return { w, h, ledge, volH, vx: w / 2, vy: ledge - volH / 2, wide: w >= 800 }
  }

  // ----- parallax without scroll timelines: the same transforms, written per frame
  let raf = 0
  const apply = () => {
    raf = 0
    if (SCROLL_TIMELINES) return
    const page = still || !scroller ? 0 : Math.min(scroller.scrollTop, PAGE_RANGE)
    const from = (1 - PAN_BEFORE) * step
    const span = (PAN_BEFORE + PAN_AFTER) * step
    const k = still || !shelf ? 0 : Math.max(-1, Math.min(1, 1 - (2 * (shelf.scrollLeft - from)) / span))
    for (const L of layers) {
      const d = L.def
      L.el.style.translate = `0 ${(-d.py * page).toFixed(2)}px`
      L.el.style.scale = d.zoom ? String(1 + ((d.zoom - 1) * page) / PAGE_RANGE) : ''
      for (const m of L.act ? [L.cv, L.act] : [L.cv]) {
        m.style.transform = `translateX(${(d.px * k).toFixed(2)}px)`
        m.style.rotate = d.spin ? `${(d.spin * k).toFixed(3)}deg` : ''
      }
    }
  }
  const onScroll = () => {
    if (!raf) raf = requestAnimationFrame(apply)
  }
  if (!SCROLL_TIMELINES) {
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    shelf?.addEventListener('scroll', onScroll, { passive: true })
  }

  const build = () => {
    cancel?.()
    const v = measure()
    if (!v) return
    size = { w: v.w, h: v.h }
    const t0 = performance.now()
    let spent = 0
    cancel = idle(() => {
      const tb = performance.now()
      const built = scene.build(v)
      const buildMs = performance.now() - tb
      spent += buildMs
      let slice = 0
      const origin = built.origin ?? [v.vx, v.vy]
      const next: Live[] = built.layers.map((def, i) => {
        const p = padsOf(def, v)
        const el = document.createElement('div')
        el.className = 'arc-deep-layer'
        if (def.drift) el.setAttribute('data-drift', '')
        if (def.shimmer) el.dataset.shimmer = def.shimmer
        const o = `${p.l + origin[0]}px ${p.t + origin[1]}px`
        el.style.cssText =
          `left:${-p.l}px;top:${-p.t}px;width:${v.w + p.l + p.r}px;height:${v.h + p.t + p.b}px;transform-origin:${o};` +
          `--py:${def.py};--px:${def.px}px;--zoom:${def.zoom ?? 1};--spin:${def.spin ?? 0}deg;--drift:${def.drift ?? 0}px;--i:${i}`
        const cv = document.createElement('canvas')
        el.appendChild(cv)
        let act: HTMLDivElement | undefined
        if (built.organizer && !def.only) {
          act = document.createElement('div')
          act.className = 'arc-deep-actors'
          el.appendChild(act)
        }
        return { el, cv, def, act, pads: { l: p.l, t: p.t } }
      })
      // paint far to near, a slice of a layer per idle period
      let i = 0
      let steps: Generator<void, void, void> | null = null
      const step = (budget: number) => {
        const ts = performance.now()
        while (i < next.length && performance.now() - ts < budget) {
          steps ??= paintSteps(next[i].cv, next[i].def, built.items, v)
          if (steps.next().done) {
            steps = null
            i++
          }
        }
        const took = performance.now() - ts
        spent += took
        slice = Math.max(slice, took)
        if (i < next.length) {
          cancel = idle(step)
          return
        }
        cancel = null
        organizer?.stop()
        organizer = null
        for (const o of layers) o.el.remove()
        for (const L of next) host.insertBefore(L.el, veil)
        layers = next
        apply()
        if (built.organizer) {
          const acts = next.filter((L) => L.act).map((L) => ({ el: L.act!, ox: L.pads.l, oy: L.pads.t, z: L.def.z }))
          organizer = startOrganizer(built.organizer, acts, host, { still })
        }
        const show = () => next.forEach((L) => L.el.setAttribute('data-ready', ''))
        if (first) requestAnimationFrame(() => requestAnimationFrame(show))
        else show()
        first = false
        host.dataset.paintMs = String(Math.round(spent))
        host.dataset.buildMs = String(Math.round(buildMs))
        host.dataset.sliceMs = String(Math.round(slice))
        host.dataset.readyMs = String(Math.round(performance.now() - t0))
        opts.onPainted?.(spent)
      }
      cancel = idle(step)
    })
  }

  let resizeT: ReturnType<typeof setTimeout> | undefined
  const ro = new ResizeObserver(() => {
    const w = host.clientWidth
    const h = host.clientHeight
    if (Math.abs(w - size.w) < 2 && Math.abs(h - size.h) < 2) return
    clearTimeout(resizeT)
    resizeT = setTimeout(build, size.w ? 220 : 0)
  })
  ro.observe(host)

  return {
    setStill(s) {
      if (s === still) return
      still = s
      host.toggleAttribute('data-still', s)
      organizer?.setStill(s)
      apply()
    },
    destroy() {
      cancel?.()
      organizer?.stop()
      clearTimeout(resizeT)
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
      scroller?.removeEventListener('scroll', onScroll)
      shelf?.removeEventListener('scroll', onScroll)
      host.replaceChildren()
    },
  }
}
