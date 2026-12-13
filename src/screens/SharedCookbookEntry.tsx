// The door into a cookbook someone sent (screens/SharedCookbook.tsx), kept small because it ships in the main bundle:
// the screen loads on first use, and only someone signed in ever opens one.
import { ArrowLeft } from 'lucide-react'
import { lazy, Suspense, useState, type ComponentType } from 'react'
import { nav } from '../store/nav'

const load = () => import('./SharedCookbook')

type Props = { id: string }

// If the code can't be fetched (a web build offline, or replaced by a new release), a way back instead of a crash;
// the next attempt fetches again.
let Screen = lazyScreen()
function lazyScreen() {
  return lazy<ComponentType<Props>>(() =>
    load()
      .then((m) => ({ default: m.SharedCookbook }))
      .catch(() => {
        Screen = lazyScreen()
        return { default: Waiting }
      }),
  )
}

/** Starts loading the screen's code (a cookbook card on screen is a tap away from it). */
export function preloadSharedCookbook() {
  void load().catch(() => {})
}

export function SharedCookbookRoute(props: Props) {
  const [S] = useState(() => Screen)
  return (
    <Suspense fallback={<Waiting />}>
      <S {...props} />
    </Suspense>
  )
}

/** While the code loads (a moment, the first time): a way back, at least. */
function Waiting() {
  return (
    <div style={{ position: 'absolute', inset: 0, padding: 'calc(var(--safe-top) + 8px) 12px 0' }}>
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}
