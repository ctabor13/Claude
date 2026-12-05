# Igloo Eats

A fast, good-looking recipe app for Android, built to combine the best of ReciMe and OrganizEat:

- **Import from anywhere.** Share a link from Chrome, Instagram, TikTok, Pinterest or YouTube to Igloo Eats, or paste text.
  Igloo Eats reads the recipe out of the page (schema.org data, captions, plain text) and turns it into a clean recipe you can review.
  For videos it reads the caption or description, and follows a "full recipe" link to the blog when there is one.
  Optional AI import (your own Anthropic API key) reads messy captions, screenshots and photos of cookbook pages.
- **A collection worth looking at.** Cookbooks live in "The Archive": glowing glass volumes on a shelf you swipe through,
  each with its colour, icon and a strip of its recipes. Plus tags, favourites, ratings, notes, search across titles,
  ingredients and tags, sorting and filters.
- **Cook with it.** A distraction-free cook mode: one step per page, swipe between steps, big type, ingredients for each step,
  tap-to-start timers that ring even when you leave the screen, and the screen stays on.
- **Scale and convert.** Change servings and every amount updates; switch between original, US and metric units.
- **Plan the week.** A weekly meal planner, then one tap builds a shopping list that merges ingredients across recipes
  and sorts them by supermarket aisle.
- **Shop fast.** Tap or swipe to tick items off; swipe to delete; checked items slide to the bottom.
- **Feels native.** Shared-element animations from card to recipe, swipe-back anywhere, springy sheets, haptic feedback,
  a dark violet glass look (with a light theme too), works offline. Everything stays on your phone, and Settings can back
  it all up to a file (photos included) and restore or merge it later.

## Install on Android

**Option A: APK (a real app).** Every push builds an APK with GitHub Actions. On your phone, open
https://github.com/ctabor13/Claude/releases/download/latest-apk/IglooEats.apk and open the downloaded file
(Android will ask you to allow installs from your browser the first time). New builds install over the old one
and keep your recipes, because every build is signed with the same key.

**Updates.** Builds from 1.0.24 on update themselves: when a new build is out it says so, and
*Settings > Check for updates* downloads it inside the app and hands it to Android's installer (allow
"Install unknown apps" for Igloo Eats once). Your recipes stay.

**Option B: install from the browser (PWA).** Host the `dist/` folder on any static host (GitHub Pages, Netlify, Cloudflare Pages),
open it in Chrome on Android, then choose *Add to Home screen* / *Install app*. The installed app shows up in Android's share sheet.

## AI import (optional)

In Settings > Import, paste an Anthropic API key (create one in the Anthropic Console) and tap *Check key*.
The add sheet then offers *Read it with AI* (photos and screenshots) and *Tidy up with AI* (pasted text), and images
shared to Igloo Eats from other apps are read the same way. The key stays on the phone and is never put in backups.
Each import is one request to Claude on your account.

## Develop

```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (parser, import, backup, store, AI import)
npm run build      # production build into dist/
npx cap sync android && cd android && ./gradlew assembleDebug   # APK (needs the Android SDK)
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the code is organised.
