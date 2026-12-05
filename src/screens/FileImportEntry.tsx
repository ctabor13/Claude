// App's stack route for "Import anything", kept small because it ships in the main bundle. The screen
// (screens/FileImport.tsx) and its readers load on first use; openFileImport() lives in lib/fileImport.
import { ArrowLeft, CloudOff } from 'lucide-react'
import { lazy, Suspense, useState, type ComponentType } from 'react'
import { nav } from '../store/nav'
import { loadFileImportScreen } from '../lib/fileImport'

type Props = { inbox: string }

/** If the code can't be fetched (a web build offline, or replaced by a new release), it says so and the next
 *  attempt fetches again, instead of the error taking the whole app down. */
let Screen = makeLazy()
function makeLazy() {
  return lazy<ComponentType<Props>>(() =>
    loadFileImportScreen().catch(() => {
      Screen = makeLazy()
      return { default: Unavailable }
    }),
  )
}

export function FileImportRoute(props: Props) {
  const [S] = useState(() => Screen)
  return (
    <Suspense fallback={<Back />}>
      <S {...props} />
    </Suspense>
  )
}

function Back() {
  return (
    <div style={{ position: 'absolute', inset: 0, padding: 'calc(var(--safe-top) + 8px) 12px 0' }}>
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}

function Unavailable() {
  return (
    <>
      <Back />
      <div className="empty" style={{ paddingTop: 'calc(var(--safe-top) + 90px)' }}>
        <div className="art">
          <CloudOff size={34} />
        </div>
        <h3>Import didn’t load</h3>
        <p>Check your connection, then go back and try again.</p>
      </div>
    </>
  )
}
