// App's stack route for the Scan a recipe screen (photo import), kept small because it ships in the main bundle.
// The screen (ScanImport.tsx) and the scanner / text recognition code load on first use; openPhotoImport() in
// lib/photoImport.ts is the way in.
import { ArrowLeft, CloudOff } from 'lucide-react'
import { lazy, Suspense, useState, type ComponentType } from 'react'
import { nav } from '../store/nav'
// Also registers the listener for a scan that finishes after Android restarted the app (see photoImport.ts).
import '../lib/photoImport'
import './ScanEntry.css'

type Props = { pages?: Blob[] }

/** If the code can't be fetched (a web build offline), it says so and the next attempt fetches again. */
let ScanImport = makeLazy()
function makeLazy() {
  return lazy<ComponentType<Props>>(() =>
    import('./ScanImport').catch(() => {
      ScanImport = makeLazy()
      return { default: Unavailable }
    }),
  )
}

export function ScanRoute(props: Props) {
  const [Screen] = useState(() => ScanImport)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

function Waiting() {
  return (
    <div className="scn-wait">
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}

function Unavailable() {
  return (
    <div className="scn-wait">
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
      <div className="empty scn-unavailable">
        <div className="art">
          <CloudOff size={34} />
        </div>
        <h3>Scanning didn’t load</h3>
        <p>Check your connection, then go back and try again.</p>
      </div>
    </div>
  )
}
