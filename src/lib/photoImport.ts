// The door into photo import: the "Scan a recipe" screen (screens/ScanImport.tsx), where someone scans or picks every
// page of one recipe (a cookbook spread, a long recipe card, ingredients on one page and the method on the next), puts
// them in order, picks a recipe photo and has them read into one recipe.
//
// API (small, safe for the main bundle; the screen and the scanner/OCR code load on first use):
//   openPhotoImport(initial?)  opens the screen (closing the add sheet if open), with `initial` images already in as
//                              pages 1..n (a shared image, photos picked elsewhere). Up to MAX_IMAGE_PAGES (10) are kept.
//   preloadPhotoImport()       starts loading the screen's code (e.g. while the add sheet is open), so it opens at once.
//
// When the draft is ready the screen closes itself and calls presentImportedRecipe(draft) (lib/importHandoff.ts).
import { useNav } from '../store/nav'
import { isNative } from './platform'

/** Opens the Scan a recipe screen (closing the add sheet if it is open), optionally with pages already in it. */
export function openPhotoImport(initial?: Blob[]) {
  const pages = initial?.filter((b) => b instanceof Blob && b.size > 0)
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  nav.push({ name: 'scan', pages: pages?.length ? pages : undefined })
}

/** Starts loading the screen's code. Safe to call often. */
export function preloadPhotoImport() {
  void import('../screens/ScanImport').catch(() => {})
}

// Android may close the app while Google's scanner is open (low memory). The scan then arrives after the app restarts,
// as the App plugin's appRestoredResult: open the screen with those pages.
if (isNative) {
  void import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('appRestoredResult', (event) => {
        if (event.pluginId !== 'DocumentScanner' || event.methodName !== 'scanDocument' || !event.success) return
        const uris = (event.data as { scannedImages?: unknown } | undefined)?.scannedImages
        if (!Array.isArray(uris) || !uris.length) return
        void import('./scanner')
          .then(({ pagesFromUris }) => pagesFromUris(uris.filter((u): u is string => typeof u === 'string')))
          .then((pages) => pages.length && openPhotoImport(pages))
          .catch(() => {})
      }),
    )
    .catch(() => {})
}
