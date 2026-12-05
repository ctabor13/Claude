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
import { aiImportAvailable, firstUrl, pendingImageColors } from './lib/importRecipe'
import { storeImage } from './lib/images'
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

// Links and text shared into the app from other apps open the import flow. Shared images (screenshots of
// recipe posts, photos of cookbook pages) are read with AI when a key is saved, else they start a recipe as its cover.
onSharedContent((p) => {
  // Send to Walmart: a Walmart product shared back from the Walmart app or browser is a product pick, not a recipe.
  if (isWalmartShare(p)) return void receiveWalmartShare(p)
  const text = [p.title, p.text, p.url].filter(Boolean).join('\n')
  if (p.image) void receiveImage(p.image, text)
  // A link opens full screen ("Importing", then "Add to your recipes"); a caption that is a recipe opens in the sheet.
  else if (text) openSharedText(text)
})

async function receiveImage(image: string, text: string) {
  // On a cold start the share can arrive before saved settings (the API key) have loaded.
  await whenDataReady()
  if (aiImportAvailable()) {
    useNav.getState().openImportImage(image, text)
    return
  }
  try {
    const blob = await (await fetch(image)).blob()
    const { ref, color } = await storeImage(blob)
    pendingImageColors.set(ref, color)
    const nav = useNav.getState()
    nav.setAddOpen(false)
    nav.push({ name: 'edit', draft: { ingredients: [], steps: [], image: ref, sourceUrl: firstUrl(text) ?? undefined } })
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
