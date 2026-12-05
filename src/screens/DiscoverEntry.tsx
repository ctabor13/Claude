// The doors into Discover (online recipe search), kept small because they ship in the main bundle: the lazy route
// for App's stack, the "Search online" row under the Library's search results, and openDiscover() for the + sheet.
// The screen itself (screens/Discover.tsx + lib/discover) loads on first use.
import { ArrowLeft, ChevronRight, CloudOff, Globe } from 'lucide-react'
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import type { DiscoverResult } from '../lib/discover/types'
import { nav } from '../store/nav'
import { buzz } from '../lib/haptics'
import './DiscoverEntry.css'

type Props = { query?: string; open?: DiscoverResult }

const load = () => import('./Discover')

/** The lazy screen. If its code can't be fetched (a web build offline, or replaced by a new release), it says so and
 *  the next attempt fetches again, instead of the error taking the whole app down. */
let Discover = makeLazy()
function makeLazy() {
  return lazy<ComponentType<Props>>(() =>
    load().catch(() => {
      Discover = makeLazy()
      return { default: Unavailable }
    }),
  )
}

/** Starts loading the Discover screen's code, so it opens without a blank frame. Safe to call often. */
export function preloadDiscover() {
  void load().catch(() => {})
}

/** App's stack route: the search (with an optional starting query), or one result's preview. */
export function DiscoverRoute(props: Props) {
  const [Screen] = useState(() => Discover)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

/** While the code loads (a moment, the first time): a way back, at least. */
function Waiting() {
  return (
    <div className="dse-wait">
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}

function Unavailable() {
  return (
    <div className="dse-wait">
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
      <div className="empty dse-unavailable">
        <div className="art">
          <CloudOff size={34} />
        </div>
        <h3>Discover didn’t load</h3>
        <p>Check your connection, then go back and try again.</p>
      </div>
    </div>
  )
}

export function openDiscover(query?: string) {
  nav.push({ name: 'discover', query: query?.trim() || undefined })
}

/** The last row of the Library's search results: the same words, searched online. */
export function SearchOnlineRow({ query }: { query: string }) {
  // Someone typing a search may well go online next: have the screen ready.
  useEffect(preloadDiscover, [])
  return (
    <div className="dse-wrap">
      <button
        type="button"
        className="dse-row press"
        onClick={() => {
          buzz('light')
          openDiscover(query)
        }}
      >
        <span className="dse-icon">
          <Globe size={20} strokeWidth={2.3} />
        </span>
        <span className="dse-text">
          <b>
            Search online for <q>{query}</q>
          </b>
          <span className="faint">Food blogs and TheMealDB</span>
        </span>
        <ChevronRight size={19} strokeWidth={2.4} className="dse-chev" />
      </button>
    </div>
  )
}
