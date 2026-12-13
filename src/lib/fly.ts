// Things fly to where they went: adding recipes to the list, the plan or a cookbook sends little copies of their
// photos along an arc to that tab, which catches each one with a pop. When a pushed screen covers the tab bar, they
// fly into the toast that says where they went instead. A cookbook sent to friends flies as itself (flyCopy: a copy
// of its volume swoops into each friend's avatar). With reduced motion nothing flies: the target just pops.
import { animate } from 'motion/react'
import type { Tab } from '../store/nav'
import { useNav } from '../store/nav'
import { reduceMotionNow } from './motionPref'

/** How many copies fly at most (the rest of a big selection goes without a flight). */
const MAX = 6
/** the copy's size in flight (px); it starts at the size of what it came from */
const SIZE = 54

function visible(r: DOMRect): boolean {
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth
}

/** The tab's icon where it rests (the tab bar may be sliding back in after select mode). */
function tabTarget(tab: Tab): DOMRect | null {
  const bar = document.querySelector<HTMLElement>('.tabbar')
  const icon = bar?.querySelector<HTMLElement>(`[data-tab="${tab}"] .tab-icon`)
  if (!bar || !icon) return null
  const r = icon.getBoundingClientRect()
  if (!r.width) return null
  let dx = 0
  let dy = 0
  const t = getComputedStyle(bar).transform
  if (t && t !== 'none') {
    const m = new DOMMatrixReadOnly(t)
    dx = m.m41
    dy = m.m42
  }
  return new DOMRect(r.left - dx, r.top - dy, r.width, r.height)
}

function toastTarget(): DOMRect | null {
  const el = document.querySelector<HTMLElement>('.toast .toast-icon')
  const r = el?.getBoundingClientRect()
  return r && r.width ? r : null
}

/** Pops the tab (or the toast icon) that caught something. */
function popTarget(tab: Tab, intoToast: boolean) {
  const el = intoToast
    ? document.querySelector<HTMLElement>('.toast .toast-icon')
    : document.querySelector<HTMLElement>(`.tabbar [data-tab="${tab}"]`)
  popCatch(el)
}

/** The picture a source shows (a recipe photo), or its placeholder colour. */
function look(el: Element): { image: string | null; color: string } {
  const img = el.querySelector('img') as HTMLImageElement | null
  const image = img?.currentSrc || img?.src || null
  const box = (el.querySelector('.rimg') as HTMLElement | null) ?? (el as HTMLElement)
  return { image, color: getComputedStyle(box).backgroundColor || 'var(--accent)' }
}

interface Start {
  /** its place in the list of sources (some may be off screen and not fly) */
  index: number
  rect: DOMRect
  image: string | null
  color: string
}

/** Where the flights start: the sources as they are now (call it before anything moves), on screen, at most MAX. */
function measure(from: Element | Element[] | null | undefined, picture?: Element | null): Start[] {
  const sources = (Array.isArray(from) ? from : from ? [from] : []).filter((el) => el.isConnected)
  return sources
    .map((el, index) => ({ index, rect: el.getBoundingClientRect(), ...look(picture ?? el) }))
    .filter((s) => visible(s.rect))
    .slice(0, MAX)
}

/** Flies each start to its end (measured once the flights begin), then calls `land` for it. */
function launch(starts: Start[], endOf: (i: number) => DOMRect | null, land: (i: number) => void) {
  // Two frames: the toast mounts and the tab bar starts sliding back before we measure where to go.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      starts.forEach((s, i) => {
        const end = endOf(s.index)
        if (!end) return land(s.index)
        const el = document.createElement('div')
        el.className = 'fly'
        el.setAttribute('aria-hidden', 'true')
        el.style.background = s.image ? `center / cover no-repeat url("${s.image.replace(/"/g, '%22')}"), ${s.color}` : s.color
        document.body.appendChild(el)
        const x0 = s.rect.left + s.rect.width / 2 - SIZE / 2
        const y0 = s.rect.top + s.rect.height / 2 - SIZE / 2
        const x1 = end.left + end.width / 2 - SIZE / 2
        const y1 = end.top + end.height / 2 - SIZE / 2
        const s0 = Math.max(0.6, Math.min(2.6, Math.min(s.rect.width, s.rect.height) / SIZE))
        const delay = i * 0.06
        const duration = 0.62
        // Different easings on x and y draw an arc: y first swings a little the other way (the negative control
        // point), then carries on to the target.
        void animate(
          el,
          { x: [x0, x1], y: [y0, y1], scale: [s0, s0 * 0.86, 0.34], opacity: [0.95, 1, 0.9], borderRadius: ['18px', '18px', '50%'] },
          {
            delay,
            x: { duration, ease: [0.32, 0, 0.58, 1], delay },
            y: { duration, ease: [0.45, -0.55, 0.78, 1], delay },
            scale: { duration, times: [0, 0.4, 1], ease: 'easeIn', delay },
            opacity: { duration, times: [0, 0.2, 1], delay },
            borderRadius: { duration, times: [0, 0.5, 1], delay },
          },
        ).then(() => {
          el.remove()
          land(s.index)
        })
      })
    }),
  )
}

/** Restarts the .catch pop on an element (it bounces and flashes violet as something lands in it). */
export function popCatch(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement)) return
  el.classList.remove('catch')
  void el.offsetWidth
  el.classList.add('catch')
  window.setTimeout(() => el.classList.remove('catch'), 700)
}

/**
 * Sends copies of `from` (recipe photos, or any element) flying to `tab`. Call it right after the action, before
 * anything moves; the flights start a couple of frames later, once the toast is up and the tab bar is on its way
 * back. `picture`: whose photo the copies show, when `from` is a button.
 */
export function flyToTab(from: Element | Element[] | null | undefined, tab: Tab, opts?: { picture?: Element | null }): void {
  const intoToast = useNav.getState().stack.length > 0
  const starts = reduceMotionNow() ? [] : measure(from, opts?.picture)
  if (!starts.length) {
    requestAnimationFrame(() => popTarget(tab, intoToast))
    return
  }
  const end = () => (intoToast ? toastTarget() : tabTarget(tab)) ?? new DOMRect(window.innerWidth / 2 - 15, window.innerHeight - 60, 30, 30)
  launch(starts, end, () => popTarget(tab, intoToast))
}

/**
 * Sends each of `from` to its own target (found when the flights begin, e.g. once a sheet has gone and a list has
 * updated), which catches it with a pop. A missing target just pops nothing.
 */
export function flyToEach(from: Element[], targets: (i: number) => Element | null | undefined): void {
  const starts = reduceMotionNow() ? [] : measure(from)
  if (!starts.length) {
    requestAnimationFrame(() => requestAnimationFrame(() => from.forEach((_, i) => popCatch(targets(i)))))
    return
  }
  launch(
    starts,
    (i) => {
      const r = targets(i)?.getBoundingClientRect()
      return r && r.width && visible(r) ? r : null
    },
    (i) => popCatch(targets(i)),
  )
}

/** The photos of these recipes as they are on screen (cards carry data-origin="img-<origin>-<id>"). */
export function recipeImages(ids: string[], origin: string): Element[] {
  const out: Element[] = []
  for (const id of ids) {
    const el = document.querySelector(`[data-origin="${CSS.escape(`img-${origin}-${id}`)}"]`)
    if (el) out.push(el)
  }
  return out
}

/**
 * Flies a copy of `source` itself (a cookbook's volume) into each target (a friend's avatar): it lifts off, swoops
 * along a curve bowed to one side (alternating, so several fan out), turns and shrinks into the target, which
 * catches it with a pop. `onLand(i)` as each arrives. Returns how long until the last lands (ms). With reduced
 * motion, or a source off screen, nothing flies and the targets just pop.
 */
export function flyCopy(source: Element | null | undefined, targets: Element[], opts: { onLand?: (i: number) => void } = {}): number {
  const land = (i: number) => {
    popCatch(targets[i])
    opts.onLand?.(i)
  }
  const from = source instanceof HTMLElement ? source.getBoundingClientRect() : null
  if (!from || !visible(from) || reduceMotionNow()) {
    requestAnimationFrame(() => targets.forEach((_, i) => land(i)))
    return 0
  }
  const duration = 0.82
  const step = 0.12
  const start = 0.04
  targets.forEach((t, i) => {
    const to = t.getBoundingClientRect()
    const box = document.createElement('div')
    box.className = 'fly-copy'
    box.setAttribute('aria-hidden', 'true')
    box.style.left = `${from.left}px`
    box.style.top = `${from.top}px`
    box.style.width = `${from.width}px`
    box.style.height = `${from.height}px`
    box.appendChild(source!.cloneNode(true))
    document.body.appendChild(box)
    const dx = to.left + to.width / 2 - (from.left + from.width / 2)
    const dy = to.top + to.height / 2 - (from.top + from.height / 2)
    const len = Math.hypot(dx, dy) || 1
    // Bowed towards the middle of the screen (alternating, past the first), so it never swings off an edge.
    const startX = from.left + from.width / 2
    const inward = startX < window.innerWidth / 2 ? 1 : -1
    const sign = (dy >= 0 ? -inward : inward) * (i % 2 ? -1 : 1)
    const bow = Math.min(150, len * 0.32) * sign
    // the control point: off to one side, and lifted a little (it rises before it dives), kept on screen
    const margin = Math.min(from.width, 60)
    const cx = Math.max(margin - startX, Math.min(window.innerWidth - margin - startX, dx / 2 + (-dy / len) * bow))
    const cy = dy / 2 + (dx / len) * bow - Math.min(70, len * 0.12)
    const end = Math.max(0.1, Math.min(1, (Math.min(to.width, to.height) * 0.9) / Math.max(from.width, from.height)))
    const turn = (i % 2 ? -1 : 1) * 14
    void animate(0, 1, {
      duration,
      delay: start + i * step,
      ease: [0.45, 0, 0.2, 1],
      onUpdate: (p) => {
        const u = 1 - p
        const x = 2 * u * p * cx + p * p * dx
        const y = 2 * u * p * cy + p * p * dy
        const scale = (1 + 0.14 * Math.sin(Math.PI * p)) * (1 + (end - 1) * p * p)
        box.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${(turn * Math.sin(Math.PI * p)).toFixed(1)}deg) scale(${scale.toFixed(3)})`
        box.style.opacity = p < 0.84 ? '1' : (1 - ((p - 0.84) / 0.16) * 0.75).toFixed(3)
      },
    }).then(() => {
      box.remove()
      land(i)
    })
  })
  return (start + (targets.length - 1) * step + duration) * 1000
}
