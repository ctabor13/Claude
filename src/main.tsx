import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/sora'
import '@fontsource-variable/plus-jakarta-sans'
import './styles/global.css'
import './components/components.css'
import App from './App'
import { useData } from './store/data'
import { useNav } from './store/nav'
import { handleBack, initBackHistory } from './lib/back'
import { initKeyboardWatch } from './lib/keyboard'
import { initUpdates, openUpdateSheet } from './lib/updates'
import { hideSplash, isNative, onBackButton, onSharedContent, registerServiceWorker } from './lib/platform'
import './lib/aiImport'
import { openPhotoImport } from './lib/photoImport'
import { openFileImport } from './lib/fileImport'
import { toast } from './store/toast'
import { initCloud } from './lib/cloud'
import { isWalmartShare, receiveWalmartShare } from './lib/walmart'
import { openSharedText } from './screens/ImportEntry'

initKeyboardWatch()

// Back: Android hardware/gesture back in the native app, browser history on the web.
initBackHistory(!isNative)
onBackButton(() => {
  if (handleBack()) return true
  const nav = useNav.getState()
  if (nav.tab !== 'recipes') {
    nav.setTab('recipes')
    return true
  }
  return false
})

// Escape (a keyboard on a big screen or a laptop) is back: it closes the top sheet or screen, or ends select mode.
// In a text box with nothing to close, it just leaves the box.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return
  if (handleBack()) {
    e.preventDefault()
    return
  }
  const t = e.target as HTMLElement | null
  if (t?.matches?.('input, textarea')) t.blur()
})

// Things shared into the app from other apps:
//   a Walmart product        -> the Walmart cart sheet (a product pick)
//   photos (one or several)  -> Scan a recipe: pages of one recipe, read with AI or on the phone
//   any other files          -> Import anything (PDF, Word, web pages, emails, app exports, zips...)
//   links and text           -> full-screen import ("Importing", then "Add to your recipes"), or the text pane
onSharedContent((p) => {
  if (isWalmartShare(p)) return void receiveWalmartShare(p)
  const text = [p.title, p.text, p.url].filter(Boolean).join('\n')
  if (p.files?.length) return void receiveFiles(p.files)
  if (p.image) return void receiveImage(p.image)
  if (text) openSharedText(text)
})

const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name)

async function receiveFiles(files: File[]) {
  // On a cold start the share can arrive before saved settings (the AI key) have loaded.
  await whenDataReady()
  if (files.every(isImageFile)) openPhotoImport(files)
  else openFileImport(files)
}

async function receiveImage(image: string) {
  await whenDataReady()
  try {
    openPhotoImport([await (await fetch(image)).blob()])
  } catch {
    toast({ text: "Couldn't open that image.", icon: 'info' })
  }
}

function whenDataReady(): Promise<void> {
  return new Promise((resolve) => {
    if (useData.getState().ready) return resolve()
    const stop = useData.subscribe((s) => {
      if (!s.ready) return
      stop()
      resolve()
    })
  })
}

void useData
  .getState()
  .hydrate()
  .finally(() => hideSplash())

registerServiceWorker()

// Accounts + cloud sync (optional). Loads nothing unless Firebase is configured and someone has signed in.
initCloud()

// Android app: look for a newer build on GitHub and offer it.
initUpdates((latest) =>
  toast({ text: `Igloo Eats ${latest.versionName} is ready`, icon: 'sparkles', action: { label: "What's new", run: openUpdateSheet } }, 9000),
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
