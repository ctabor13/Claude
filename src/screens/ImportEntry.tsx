// The doors into importing, kept small because they ship in the main bundle: the lazy route for App's stack, and the
// helpers that start an import from a shared or pasted link, from a finished draft, or from shared text. The screens
// themselves (screens/Import.tsx: the "Importing" scan and the "Add to your recipes" review) load on first use.
import { ArrowLeft } from 'lucide-react'
import { lazy, Suspense, useState, type ComponentType, type CSSProperties } from 'react'
import type { ParsedRecipe } from '../lib/parse'
import { firstUrl, previewText } from '../lib/importRecipe'
import { closeRecipeBrowser } from '../lib/browser'
import { useNav, type Route } from '../store/nav'

export type ImportProps = Omit<Extract<Route, { name: 'import' }>, 'name'>

const load = () => import('./Import')

let ImportScreen = makeLazy()
function makeLazy() {
  return lazy<ComponentType<ImportProps>>(() =>
    load().catch(() => {
      // Couldn't fetch the code (a web build offline, or replaced by a new release): try again next time.
      ImportScreen = makeLazy()
      return { default: Unavailable }
    }),
  )
}

/** Starts loading the import screens, so a link opens on them without a blank frame. Safe to call often. */
export function preloadImport() {
  void load().catch(() => {})
}

/** App's stack route. */
export function ImportRoute(props: ImportProps) {
  const [Screen] = useState(() => ImportScreen)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

/** While the screens' code loads (a moment, the first time): a way back, at least. */
const WAIT: CSSProperties = { position: 'absolute', inset: 0, padding: 'calc(var(--safe-top) + 10px) 10px 0' }

function Waiting() {
  return (
    <div style={WAIT}>
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => useNav.getState().pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}

function Unavailable() {
  return (
    <div style={WAIT}>
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => useNav.getState().pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
      <div className="empty" style={{ marginTop: '12vh' }}>
        <h3>That didn’t load</h3>
        <p>Check your connection, then go back and try again.</p>
      </div>
    </div>
  )
}

/** Reads a link full screen (the scan, with a progress bar), then shows the recipe to add. `text` came with it. */
export function openLinkImport(url: string, opts: { text?: string } = {}) {
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  nav.push({ name: 'import', url, text: opts.text || undefined, from: 'link' })
}

/** Shows a finished draft on the Import Review screen ("Add to your recipes"). */
export function openImportReview(draft: ParsedRecipe, opts: { favicon?: string; from?: 'link' | 'browser' } = {}) {
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  nav.push({ name: 'import', draft, favicon: opts.favicon, from: opts.from })
}

/**
 * Text or a link shared into the app (Android share sheet, the PWA's share target). A link (maybe with a title or a
 * blurb) is imported full screen; a caption or note that is itself a recipe opens in the import sheet's text pane.
 */
export function openSharedText(text: string) {
  closeRecipeBrowser()
  const found = firstUrl(text)
  const rest = (found ? text.replace(found, '') : text).trim()
  const p = previewText(rest)
  if (found && !(p.ingredients >= 2 && p.steps >= 1)) {
    openLinkImport(found, { text: rest.length > 40 ? rest : undefined })
  } else {
    useNav.getState().openImport(text)
  }
}
