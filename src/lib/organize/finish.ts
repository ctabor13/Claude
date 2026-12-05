// The finish: the filed recipes' photos fly into their cookbooks. On the Cookbooks tab each lands in its cookbook's
// row in the Index (or its volume on the shelf), which catches it as its count ticks up; anywhere else they fly to
// the Cookbooks tab. Nothing flies with reduced motion (fly.ts), the counts just change.
import type { ID } from '../../types'
import { flyToEach, flyToTab } from '../fly'
import { useNav } from '../../store/nav'
import { useOrganize } from './store'

export interface Flight {
  /** the photo in the review row */
  el: Element
  /** the cookbook it goes to */
  target: ID
}

/** About how long after the flights start the first one lands (fly.ts: two frames, then a 0.62 s arc). */
const LAND_MS = 680

function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth
}

function catcher(id: ID): Element | null {
  const all = [...document.querySelectorAll(`[data-organize-target="${CSS.escape(id)}"]`)]
  return all.find(onScreen) ?? null
}

/** Call right after filing, before anything re-renders away (the photos are measured now). */
export function landFiled(flights: Flight[]) {
  useOrganize.setState({ landAt: Date.now() + LAND_MS })
  const nav = useNav.getState()
  const onShelf = nav.tab === 'cookbooks' && nav.stack.length === 0
  if (!onShelf) {
    flyToTab(
      flights.map((f) => f.el),
      'cookbooks',
    )
    return
  }
  // The Index rows catch them: bring the Index into view if none of the cookbooks is on screen (on a phone this
  // happens behind the closing sheet).
  const ids = [...new Set(flights.map((f) => f.target))]
  if (!ids.some((id) => catcher(id))) {
    const scroller = document.querySelector<HTMLElement>('[data-tab-scroll="cookbooks"]')
    const index = scroller?.querySelector<HTMLElement>('.arc-index')
    if (scroller && index) {
      const top = index.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      scroller.scrollTo({ top: Math.max(0, top - scroller.clientHeight * 0.3) })
    }
  }
  flyToEach(
    flights.map((f) => f.el),
    (i) => catcher(flights[i].target),
  )
}
