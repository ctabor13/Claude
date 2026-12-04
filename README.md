# Mise

A fast, good-looking recipe app for Android, built to combine the best of ReciMe and OrganizEat:

- **Import from anywhere.** Share a link from Chrome, Instagram, TikTok, Pinterest or YouTube to Mise, or paste text.
  Mise reads the recipe out of the page (schema.org data, captions, plain text) and turns it into a clean recipe you can review.
  Optional AI import reads messy captions and photos of cookbook pages.
- **Organise it your way.** Cookbooks with colours and icons, tags, favourites, ratings, notes, search across titles,
  ingredients and tags, sorting and filters.
- **Cook with it.** A distraction-free cook mode: one step per page, swipe between steps, big type, ingredients for each step,
  tap-to-start timers that ring even when you leave the screen, and the screen stays on.
- **Scale and convert.** Change servings and every amount updates; switch between original, US and metric units.
- **Plan the week.** A weekly meal planner, then one tap builds a shopping list that merges ingredients across recipes
  and sorts them by supermarket aisle.
- **Shop fast.** Tap or swipe to tick items off; swipe to delete; checked items slide to the bottom.
- **Feels native.** Shared-element animations from card to recipe, swipe-back anywhere, springy sheets, haptic feedback,
  light and dark themes, works offline. Everything stays on your phone.

## Install on Android

**Option A: APK (a real app).** Every push builds an APK with GitHub Actions. Open the repository's
**Releases** page on your phone, download `Mise.apk` from "Mise (latest build)", and open it
(Android will ask you to allow installs from your browser the first time).

**Option B: install from the browser (PWA).** Host the `dist/` folder on any static host (GitHub Pages, Netlify, Cloudflare Pages),
open it in Chrome on Android, then choose *Add to Home screen* / *Install app*. The installed app shows up in Android's share sheet.

## Develop

```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (parser, import, backup)
npm run build      # production build into dist/
npx cap sync android && cd android && ./gradlew assembleDebug   # APK (needs the Android SDK)
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the code is organised.
