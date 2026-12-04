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
import { hideSplash, isNative, onBackButton, onSharedContent, registerServiceWorker } from './lib/platform'
import { primeAudio } from './store/timers'
import './lib/aiImport'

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

// Links and text shared into the app from other apps open the import flow.
onSharedContent((p) => {
  const text = [p.title, p.text, p.url].filter(Boolean).join('\n')
  if (text) useNav.getState().openImport(text)
})

window.addEventListener('pointerdown', primeAudio, { once: true })

void useData
  .getState()
  .hydrate()
  .finally(() => hideSplash())

registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
