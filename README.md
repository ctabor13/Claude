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
- **Calories and cost.** Every recipe works out its calories, protein, carbs, fat, fiber, sugar and sodium per serving
  from its ingredients, offline, plus a rough cost per serving at typical US prices (both marked as estimates). Tap
  the card for every ingredient's share; fix a match, type values in, set what you pay (remembered for next time), or
  let Claude estimate what isn't known. The plan shows each day's total, "I ate this" logs servings for a calorie
  tracker to pick up, and *Settings > Nutrition* sets the daily goal or hides calories or cost. Nutrition values come
  from USDA FoodData Central (SR Legacy, public domain).
- **Shop fast.** Tap or swipe to tick items off; swipe to delete; checked items slide to the bottom.
- **Feels native.** Shared-element animations from card to recipe, swipe-back anywhere, springy sheets, haptic feedback,
  a dark violet glass look (with a light theme too), works offline. Everything stays on your phone, and Settings can back
  it all up to a file (photos included) and restore or merge it later.
- **Sync, if you want it.** Sign in (Google or email) and your recipes, photos, cookbooks, meal plan, shopping list and
  settings stay in step on every device. Signing in is optional: the app works the same signed out and offline.
- **One kitchen, several cooks.** A shared device (a kitchen display, a family tablet) keeps everyone's account side by
  side: tap the avatar in the corner to switch, with no signing in again, and each person's recipes stay their own.
  *Settings > Accounts on this device* adds and removes accounts and can ask "Who's cooking?" when the app opens. Anyone
  holding the device can switch into the accounts saved on it, so only add accounts there that the household shares.
- **One plan and one list for the household.** Up to six people (*Settings > Household*, or "Plan together" on the
  Plan and List screens) share one meal plan and one live shopping list: a tick at the store shows on the other phone
  in a second or two, each meal and line shows who added it, and a meal planned from someone else's recipe opens
  read-only with *Save to my recipes*. Everyone's recipes, cookbooks, favourites and notes stay their own. Joining asks
  whether to combine your plan and list with the household's or use the household's (a copy of yours is kept first);
  leaving keeps a copy as your own.
- **Share with friends.** Signed in, add friends by their @handle and send them a recipe (photo and all; your private
  notes stay yours), or a whole cookbook as one thing: one card in your chat, one cookbook in their inbox, saved in one
  tap as a cookbook of their own (with Undo). They save it in one tap, you both comment on it in one shared thread, and
  you can message each other, with unread badges and blocking. The inbox (messages, recipes shared with you, friends) is the chat bubble next
  to Settings on the Recipes screen.
- **Friend profiles.** Tap a friend (in your friends list, a chat's header, a comment or a shared recipe) to see the
  recipes that have gone between you, and their favourites and ratings, stars and all; save any of them in one tap, or
  pick a handful of your own recipes and send them all at once without leaving the page. Your favourites and ratings show
  only to friends you've added, and *Settings > Your profile* turns either off (and shows how friends see you).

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

## Setting up accounts (Firebase)

Accounts and sync use Firebase (Authentication + Cloud Firestore) on the free **Spark** plan: photos are stored as
Firestore documents, so Cloud Storage (which needs the paid Blaze plan) isn't used. Until the steps below are done,
*Settings > Account* says "Accounts aren't set up in this build yet" and no Firebase code is loaded.

1. **Create the project.** Open https://console.firebase.google.com, click *Create a project*, name it
   (e.g. "Igloo Eats"), turn Google Analytics off (not used), and create it. Stay on the Spark plan.
2. **Add the Android app.** On the project overview click the Android icon (*Add app > Android*):
   - Android package name: `app.mise.recipes` (exactly this: it is the app's id from before the rename)
   - App nickname: `Igloo Eats`
   - Debug signing certificate SHA-1: `60:D7:7E:55:20:F9:BF:7A:35:F2:5A:01:E8:49:24:A6:BB:E3:72:0F`
     (the key in `android/app/mise-debug.keystore` that signs every APK GitHub Actions builds)

   Click *Register app*. You can click through the download and SDK steps: the file is downloaded in step 6, and the
   SDK is already wired up.
3. **Turn on sign-in.** *Build > Authentication > Get started > Sign-in method*:
   - *Email/Password*: enable the first switch only (leave *Email link* off), *Save*.
   - *Google*: enable, choose a project support email, *Save*. This also creates the web OAuth client that native
     Google sign-in needs, so do it **before** step 6.
   - Only if you use Google sign-in in the browser (PWA) build: *Authentication > Settings > Authorized domains >
     Add domain*, and add the domain you host it on (e.g. `yourname.github.io`).
4. **Create the database.** *Build > Firestore Database > Create database*: choose the Standard edition if asked,
   pick a location near you (it can't be changed later), choose **Start in production mode**, and create it.
5. **Deploy the security rules** from `firestore.rules` (they keep each person's data private). Either open
   *Firestore Database > Rules*, replace everything with the contents of `firestore.rules` and click *Publish*,
   or from the repo root:
   ```bash
   npx firebase-tools@15 login
   npx firebase-tools@15 deploy --only firestore:rules --project <your-project-id>
   ```
6. **Download `google-services.json`.** *Project settings* (the gear) *> General > Your apps > Igloo Eats (Android)*
   *> google-services.json*. If you turn on Google sign-in or add a SHA-1 later, download it again.
7. **Put it in the app.** Save it as `android/app/google-services.json` and commit it. It contains identifiers, not
   secrets (the security rules protect the data), and `android/.gitignore` deliberately doesn't ignore it. That one
   file configures both halves:
   - **Android:** `android/app/build.gradle` applies the google-services Gradle plugin whenever the file exists, which
     enables native Google sign-in. Without it the APK still builds, and Google sign-in says it isn't available.
   - **The app (JS):** `src/lib/cloud/config.ts` reads the same file at build time and derives the Firebase web config:

     | `firebaseConfig` | from `google-services.json` |
     | --- | --- |
     | `apiKey` | `client[].api_key[0].current_key` (the client whose `package_name` is `app.mise.recipes`) |
     | `projectId` | `project_info.project_id` |
     | `authDomain` | `<project_id>.firebaseapp.com` |
     | `messagingSenderId` | `project_info.project_number` |
     | `storageBucket` | `project_info.storage_bucket` |
     | `appId` | `client[].client_info.mobilesdk_app_id` |

   Push, and the next APK (and `npm run build`) has accounts on. If you'd rather use a separate Web app's config
   (*Project settings > Your apps > Add app > Web*), paste its `firebaseConfig` object into `PASTED_CONFIG` in
   `src/lib/cloud/config.ts`; it wins over `google-services.json`. You need that only if you restrict the Android API
   key to Android apps in the Google Cloud console, because the app's JavaScript uses the same key.
8. **Check.** Install the new APK, open *Settings*: the Account group says *Sign in to sync your recipes*.

If you ever publish through Google Play, also add the SHA-1 of Play's app signing key (Play Console > App signing) in
*Project settings > Your apps*, then download `google-services.json` again.

### Sharing, comments, messages and profiles

These use the same Firebase project and the same `firestore.rules` file (its "Shared features" section). They need
nothing new in the console except the rules:

1. **Publish the updated rules** (whenever `firestore.rules` changes, including now: friend profiles added the
   `profiles/{uid}/showcase` rules). In the Firebase console open *Build > Firestore Database > Rules*, select
   everything in the editor and delete it, paste the **whole** of `firestore.rules` from this repo, and click
   *Publish* (it takes effect within a minute). Or, from the repo root:
   `npx firebase-tools@15 deploy --only firestore:rules --project <your-project-id>`.
   Until then, sending recipes and messages fails with "Your account isn't allowed to do that." (the old rules deny
   the new collections), and profiles show the recipes between you but say that favourites and ratings aren't
   available yet; *Settings > Your profile* says friends can't see yours yet. Nothing breaks, and everything appears
   on its own once the rules are published (the app tries again on its next launch). Once the Firebase workflow
   has its key (see "Notifications" below), a push that changes `firestore.rules` publishes them by itself. Sharing
   whole cookbooks needs the rules that added `cookbookShares`: until they're published, a cookbook can't be sent (the
   app says it couldn't send it) and nothing half-sent is left behind.
2. That's all: no indexes to create (every query is single-field or plain equality), no Cloud Storage, and it stays on
   the free Spark plan. Households use the same rules file (its "Households" section) and, for their notifications and
   tidying up, the functions below; until both are published, starting a household says it couldn't, and nothing changes.
   A household is a few small documents per meal and list line; a tick is one write, and every member's phone reads it.

People find each other by their exact @handle (*Settings > Account* sets it; the inbox asks people who have none).
Friends are a private list of your own (*Inbox > Friends > Add a friend*): nobody is asked or told, and friends come
first when you send a recipe or start a chat. Adding someone also lets them see the favourites and ratings you show on
your profile (your 60 most recent of each; your notes, cookbooks and plans never leave your account). A profile shows
someone's favourites only once they have added you; until then it shows the recipes you've sent each other.
New messages show as a badge on the inbox button and a toast while the app is open, and as Android notifications
while it isn't (see "Notifications" below).

**What it costs.** Nothing on Spark for personal use. Sync only reads what changed since a device last looked; each
photo is one document of about 100-400 KB (downscaled to 1000 px), so 1 GiB holds a few thousand photos. A message is
2 writes; sending a recipe is 5 writes per person (its photo travels as one document per person); sending a cookbook is
3 writes per recipe per person (thread, share, photo) plus 3 (the cookbook, the chat and its card); opening the app reads
your chats, comment threads and the recipes and cookbooks sent to you (Spark allows 50 000 reads and 20 000 writes a day). Your
profile is one small document per favourite or rated recipe (thumbnail included), written only when one changes;
opening a friend's profile reads up to 120 of theirs.

### Notifications

Android notifications when a friend messages you, sends you a recipe or a cookbook (one notification for the whole
cookbook), comments on a recipe you share or invites you into their household, and (batched, so a whole shop is one
notification) when someone in your household adds to the list or plans a meal. The phone
registers itself (`users/{uid}/devices/{id}`, src/lib/cloud/push); small Cloud Functions in `functions/` notice the
new message, comment, invitation or household activity in Firestore and send it through Firebase Cloud Messaging (and
tidy up a household once its last member leaves). *Settings > Notifications* turns each
kind on or off for that phone; tapping a notification opens the chat, the recipe or the cookbook.

Cloud Functions need the project on the **Blaze** (pay as you go) plan. For one family's use it stays inside the free
quota (2 million function calls a month; messaging is free), so it should cost nothing; set a budget alert anyway
(*Google Cloud console > Billing > Budgets & alerts*, for example $1).

Deploying is done by GitHub (`.github/workflows/firebase.yml`, which also publishes `firestore.rules` from then on, so
the rules no longer need pasting by hand). It needs a key, once:

1. **Make a key.** In the Firebase console open *Project settings* (the gear) *> Service accounts* and click
   *Generate new private key*. A `.json` file downloads. Note the account's email shown on that page
   (`firebase-adminsdk-...@<project>.iam.gserviceaccount.com`).
2. **Let it deploy.** Open https://console.cloud.google.com/iam-admin/iam (pick the project), find that email, click
   the pencil, *Add another role*, choose **Owner**, *Save*. (Deploying functions the first time also sets up Google's
   own service agents, which takes Owner. You can delete the key later in the same Service accounts page.)
3. **Give it to GitHub.** In the repository open *Settings > Secrets and variables > Actions > New repository
   secret*. Name: `FIREBASE_SERVICE_ACCOUNT`. Secret: the whole contents of the `.json` file. *Add secret*.
4. Run *Actions > Firebase > Run workflow* (or push a change to `functions/` or `firestore.rules`). The first deploy
   takes a few minutes and may retry once while Google finishes setting up.

Without the secret the workflow only tests the functions and notes that the deploy was skipped. Locally:
`cd functions && npm test`, and the emulators run them too (`npx firebase-tools@15 emulators:start --only
auth,firestore,functions --project demo-igloo`), logging what they would send instead of sending it.

## Develop

```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (parser, import, backup, store, AI import, sync core)
npm run test:cloud # sync engine, profiles and security rules against the Firebase emulators (needs Java 11+)
npm run build      # production build into dist/
npx cap sync android && cd android && ./gradlew assembleDebug   # APK (needs the Android SDK)
```

Accounts against local emulators (no Firebase project needed; nothing leaves your machine):

```bash
npx firebase-tools@15 emulators:start --project demo-igloo --only auth,firestore   # ports in firebase.json
VITE_FIREBASE_EMULATOR=1 npm run dev
```

`npm run test:cloud` starts the same emulators itself (`firebase emulators:exec`). It uses `$FIREBASE_BIN` or a
`firebase` on your PATH if there is one, else `npx firebase-tools@15`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the code is organised.
