# Igloo Eats: architecture and conventions

Igloo Eats is a mobile-first recipe app: a React 19 + Vite + TypeScript single-page app that ships three ways:
a PWA (installable on Android from the browser), an Android APK (Capacitor wrapper, built by GitHub Actions),
and a preview build that runs inside a sandboxed iframe. It works fully offline; all data lives on the device.
Signing in (optional, Firebase) syncs that data across devices; see "Accounts and cloud sync".

The app was first called Mise. Its internal ids keep that name, because changing them would orphan data or
break updates: the Android package id `app.mise.recipes` (a new id would install as a different app), the
on-device storage keys (`mise` IndexedDB store, `mise:` localStorage prefix), the backup format's `"app": "mise"`
(both `mise` and `igloo-eats` restore), and a `Mise.apk` copy on each release for builds from before the rename.

## Layout

```
src/
  types.ts              data model (Recipe, Ingredient, Collection, PlanEntry, GroceryItem, Settings)
  main.tsx, App.tsx     entry, tab root + animated screen stack
  styles/tokens.css     design tokens (colours, type, radius, shadows, motion); light + dark
  styles/global.css     base styles and shared classes (see "Shared CSS classes")
  store/data.ts         zustand store: all app data + actions, persisted (useData)
  store/nav.ts          navigation: tab, pushed screen stack, add sheet (useNav, nav)
  store/toast.ts        toast(): bottom toast with optional Undo action
  store/timers.ts       kitchen timers (useTimers), alarm sound + vibration
  lib/parse/            parsing engine: ingredients, units, scaling, conversion, timers, aisles, text + HTML import
  lib/platform.ts       native/web bridge: haptics, keep-awake, share, back button, fetchText, shared intents
  lib/back.ts           one back stack for screens, sheets, dialogs (Android back + browser back)
  lib/haptics.ts        buzz(kind): haptic feedback honouring the setting
  lib/images.ts         image refs -> URLs (useImageUrl), storeImage() for user photos
  lib/persist.ts        IndexedDB -> localStorage -> memory fallback
  lib/accounts/         the accounts on this device (registry), each one's recipes under its own key (slots)
  lib/photoPins.ts      photos other accounts on the device still use (deleteImage keeps them)
  lib/cloud/            accounts (Firebase Auth), profiles + @handles, local-first sync to Firestore (lazy-loaded)
  lib/cloud/social/     sharing recipes, comment threads, one-to-one messages, blocking, friend profiles (Firestore lazy)
  lib/cloud/household/  a household: one shared meal plan and shopping list for up to six people (see "Households")
  lib/dates.ts          local "YYYY-MM-DD" keys, week helpers, Intl formatting
  lib/format.ts         minutesLabel, shortMinutes, totalMinutes, hostname, plural
  lib/search.ts         searchRecipes, sortRecipes
  lib/organize/         Organize for me: cookbook suggestions, every recipe kept in a cookbook (see "Organize for me")
  lib/nutrition/        calories, macros and cost per serving from the ingredients; "I ate this" (see "Nutrition and cost")
  components/           shared UI (Sheet, StackScreen, RecipeCard, RecipeImage, HeartButton, Stars, TabBar, Volume, ...)
  components/social/    share sheets (a recipe, a cookbook), comment thread, people (avatars, @handle lookup, picker), time
  screens/              one file (+ .css) per screen
  screens/archive/      the archive behind the Cookbooks shelf (lazy chunk; see "The archive")
  data/                 bundled sample recipes (seed.ts) + illustrated covers (covers.ts, assets/covers/*.svg)
```

## Navigation

- Four tabs (`recipes`, `cookbooks`, `plan`, `groceries`) stay mounted once visited. Each tab's root element is
  `<div className="tab-scroll scroll-y" data-tab-scroll="<tab>">` so tapping the active tab scrolls it to top.
- Pushed screens: `nav.push({ name: 'recipe' | 'cook' | 'edit' | 'collection' | 'settings' | 'inbox' | 'chat' | 'shared' | 'cookbookShare' | 'profile' | 'showcase' | 'householdRecipe', ... })`, `nav.pop()`.
  Routes are typed in `store/nav.ts`. `App.tsx` wraps each in `<StackScreen>` which animates it in, adds swipe-right-to-go-back,
  and registers it with the back stack. Recipe detail opened from a card uses a shared-element morph:
  the card image has `layoutId={\`img-${origin}-${id}\`}`, `data-origin={layoutId}` and `transition={spring.morph}`, and the
  detail hero uses the same id. Cards and hero are both 4:5 so the morph never distorts. A new origin (anything that opens a
  recipe with `nav.openRecipe(id, origin)`) needs all three attributes, or the flight home falls back to a fade.
- Bottom sheets: `<Sheet open onClose title action size="auto|full">`. They portal into `#overlays`, spring up,
  drag down to dismiss (from the handle, or from the content while it is scrolled to the top), and close on Android back
  automatically. A screen with several sheets wraps each in `<OnDemand open={...}>` so it is only built once opened.
- Anything else dismissible (a dialog, a full-screen overlay) should call `useBackHandler(open, close)` from `lib/back.ts`.

## Data

`useData` (zustand). Read with selectors: `useData((s) => s.recipes[id])`. Call actions with
`useData.getState().addRecipe(...)` or from a selector. Every action persists automatically (debounced).
Destructive actions return an undo function; pair them with `toast({ text, icon: 'trash', action: { label: 'Undo', run: undo } })`.
Prefer an Undo toast to a confirm dialog whenever an undo is possible. For additions to the shopping list (which merge into
existing lines), wrap the change: `const undo = useData.getState().trackGroceries(() => addRecipesToGroceries(ids))`; the undo
takes back only that change and keeps ticks made since.

## Doing several things at once

- **Select mode** (`store/selection.ts`): one store per kind (`useSelection` for recipes, `usePlanSelection`,
  `useGrocerySelection`), each with a scope saying where the selection lives (`'library'`, `'col:<id>'`, `'plan'`, `'list'`).
  A long-press starts it (`useHold` in `lib/useHold.ts`; call `consume()` in the click handler). `SelectBar`
  (`components/SelectionBar.tsx`) is the shell: count, All/None, X, and the actions; it hides the tab bar on a phone
  (`html.selecting`), ends on back/Escape and on a tab change, and on a keyboard Ctrl/Cmd+A selects all and Delete runs the
  danger action. `SelectionBar` is the recipe bar (Cookbook or Move, Plan, List, Share, Delete or Remove).
- **Batch sheets** (`components/BatchSheets.tsx`): add to or move between cookbooks, plan one per free day
  (`planDays` / `planRecipes`), and `BatchShareSheet` (several recipes to friends, or as one text). Text for other apps comes
  from `lib/shareText.ts` (recipes, a cookbook, the plan) through `shareOut()` in `lib/shareOut.ts`.
- **Things fly to where they went** (`lib/fly.ts`): `flyToTab(elements, tab)` sends copies of recipe photos along an arc to a
  tab (or, with a screen pushed, into the toast), which catches them with `.catch`; `flyToEach(elements, target)` sends each to
  its own element (a day in the plan strip, a shared cookbook's volume); `flyCopy(element, targets)` flies a copy of the
  element itself (a cookbook's volume into each friend's avatar). Call them in the same handler as the action, before the
  list re-renders. `recipeImages(ids, origin)` finds cards' photos by their `data-origin`. Nothing flies with reduced motion.
- **Keys**: Escape is back everywhere (`main.tsx`), `/` searches the library.

## Organize for me (lib/organize/, components/Organize*.tsx)

Every recipe lives in a cookbook. "Organize for me" suggests cookbooks for many recipes at once and files them in
one change; recipes that arrive later are filed into their best guess as they come.

```
lib/organize/text.ts, signals.ts  main  normal form; what a recipe is (course, time, proteins, meatless, sweet, cuisine)
lib/organize/concepts.ts          main  the synonym map: a cookbook name -> concepts that score a recipe 0..1 or VETO
lib/organize/learn.ts             main  learning from what's filed: TF-IDF vectors, cookbook profiles, nearest neighbours
lib/organize/score.ts             main  fitsFor (name + learned, combined), bestGuess for one recipe
lib/organize/store.ts             main  useOrganize (review open, scope, the Change picker, landAt), unfiledIds
lib/organize/autofile.ts          main  guessFor (pre-select), fileIfUnfiled / autoFile / fileNew / fileAllUnfiled
components/OrganizeDoors.tsx      main  OrganizeHost (App), OrganizeBanner, OrganizeButton, TickCount
lib/organize/offline.ts           lazy  suggestions for many recipes: sure picks, best guesses, new cookbooks
lib/organize/run.ts, claude.ts    lazy  Claude in batches of 60 (structured output, effort low), merged with the device's
lib/organize/finish.ts            lazy  the photos fly into their cookbooks' Index rows or volumes
components/OrganizeSheet.tsx      lazy  the review: a full-height sheet, or a panel docked on the right when wide
lib/organize/fixtures.ts                realistic recipes and shelves for the tests (and the browser seed)
```

- *Doors:* "Organize for me" beside Index / Arrange on the Cookbooks tab; the banner "23 recipes aren't in a cookbook
  yet. Sort them for me" on the Cookbooks tab, the Recipes tab and All recipes, while any recipe is in none (a recipe
  whose cookbooks are all gone counts as in none); "Sort into cookbooks for me" at the top of the select-mode cookbook
  sheet. `openOrganize({ ids?, from })`.
- *Scoring:* a name is read into concepts (`readName`). Within a kind (two cuisines) the best counts, across kinds
  ("Healthy weeknight") the weakest; a VETO (chicken in "Vegetarian") rules a cookbook out. A name with no known concept
  is matched word for word, and when its words appear in no recipe it is opaque: only what's filed in it can teach.
  Learned evidence counts for less where the name is understood and says little for the recipe. `SURE` = 0.5
  pre-selects as sure; below that the best fit is a best guess (marked); recipes no cookbook fits, or of a kind the
  shelf has no cookbook for ("Drinks"), are offered a new cookbook named after the dish (at most 3 per review).
  Accuracy is measured in `accuracy.test.ts`.
- *Claude:* with the user's key, `claude-opus-5-5` at low effort gets compact summaries (title, a short description,
  tags, cuisine, course, minutes, the first 8 ingredients, the cookbooks it's in) and the cookbooks with up to five
  titles each; it returns up to two cookbooks per recipe with a confidence, and up to three new cookbooks. Everything
  is validated against the real ids; recipes it misses, failed batches and a refused key fall back to the device.
- *The review:* by default every recipe in no cookbook; "Also suggest for recipes already in cookbooks" adds the rest
  (they only ever gain cookbooks, and only sure ones). Groups by first suggestion with All / None, chips to toggle,
  "+" for any other cookbook, new cookbooks with a Create switch, a "Best guesses" filter. Every recipe must leave with
  a cookbook: otherwise the button says how many still need one and offers "Put them in my best guesses".
- *Filing:* `useData.fileRecipes(plan, create)` creates the new cookbooks and adds every recipe in one commit (bumping
  `updatedAt` so sync carries it); its one undo restores every changed recipe's cookbooks and removes the new
  cookbooks unless something else went in since. The photos fly to the shelf (`finish.ts`, `data-organize-target`),
  the counts tick up as they land (`TickCount`, `landAt`), and a toast offers Undo. Reduced motion: no flight, no tick.
- *Arrivals:* the Import review and the editor pre-select `guessFor` the recipe (marked "Best guess"); a save with no
  cookbook, a link sent to the phone, a friend's share or showcase recipe saved, Discover's Save and bulk file imports
  are filed with `autoFile` / `fileNew` / `fileAllUnfiled` ("Filed in Weeknight", Change opens the cookbook picker
  with Open recipe). A cookbook a friend sent is saved into a cookbook of its own name (made if need be), so every recipe
  in it is filed; one of its recipes saved on its own goes into that cookbook when there is one, else its best guess.
  The cookbook picker itself files a recipe back into its best guess if closed with none ticked.

## Feel

- Every tap that changes something gets `buzz()` (`selection` for toggles/pickers, `light` for opens, `medium` for big actions,
  `success` when something is saved/added, `warning` for deletes).
- Motion vocabulary lives in `lib/motion.ts`: spring presets by job (`spring.screen`, `.morph`, `.sheet`, `.settle`, `.press`,
  `.pop`, `.pill`), `fade.in/out`, `rubber()` for overscroll, `velocityTracker()` for hand-rolled gestures, `onIdle()`.
  Reach for a preset before inventing a spring.
- Only transform and opacity move. Gestures write motion values (never React state per frame) and hand their velocity to the
  spring that finishes them. Things that move by JS get a compositor layer (`will-change`) only while they move.
- Stack screens (`components/StackScreen.tsx`): one `translate3d` from motion values. The screen under a sliding screen
  parallaxes via `layerShift(depth)` and is dimmed by a scrim tied to the same progress. Swipe back starts anywhere except
  `.scroll-x`, `.swipe`, `[data-no-swipe]` and range inputs (`NO_SWIPE`); a horizontal carousel inside a screen must carry
  `scroll-x` (or `data-no-swipe`) to keep its own pans. Commit = flick right (>420px/s) or past 36% of the width.
- Glass and blur: `backdrop-filter` on a moving layer is re-blurred every frame. Sheets, toasts and the timer dock frost
  only once still; sliding layers drop their bars' blur (`.root-layer[data-shifted]`, `.stack-screen[data-moving]` in
  components.css). Add a new blurred bar to those selector lists.
- Lists: cards and rows press with CSS (`.press` state layer + `:active` scale), not `whileTap`, and enter with CSS
  (`.enter-stagger` with `--i`, `.enter-fade`). `useCardEnter()` gives `'stagger'` on a list's first render and `'fade'` after
  (filters, searches), so the opening cascade never replays. Long lists keep per-row motion components to a minimum
  (`SwipeRow` builds its action backgrounds on first drag; checks, hearts and stars are CSS keyframes armed by a tap, so
  nothing pops on mount). Use `layout` / `layoutId` for the few things that move between places (tab pill, segmented pills).
- Expensive renders that a running animation would stutter on go through `startTransition` (cook-mode page index, opening a
  volume from the shelf, prewarming tabs).
- Respect `prefers-reduced-motion`: `<MotionConfig reducedMotion="user">` for Motion components, `useReducedMotion()` for
  hand-driven ones (stack screens and sheets fade instead of sliding; gestures still follow the finger), and global CSS
  shortens CSS animations and drops their delays.
- Touch targets at least 44px. Inputs 16px font (prevents zoom). Never show raw errors to users.

## The archive (screens/archive/)

Behind the Cookbooks shelf, in the dark theme: a cathedral hall of holographic books that reshelve themselves. It is
its own chunk, imported after the screen renders, and fades in once painted (`?archive=off` leaves it out).
- `engine.ts` projects simple 3D geometry and paints it once per screen size into a few canvas layers, each blurred by
  depth (depth of field), in idle slices. After that the layers are still textures.
- `hall.ts` builds the hall; `holo.ts` draws its books as light; `mount.ts` mounts it under the screen.
- Parallax: CSS scroll-driven animations on two named timelines, the page (`--arc-page`) and the shelf (`--arc-shelf`),
  so scrolling costs no script (a passive-listener fallback elsewhere).
- `organize.ts` flies books between shelves: each a small sprite with its blur baked in, flown by one Web Animation
  (transform and opacity) sampled from a 3D path; a timer picks the next flight. Paused while the tab is hidden or
  covered.
- The volumes in front float and stand in levitation beams (`.arc-vol-float`, `.arc-beam` in Cookbooks.css), pulled
  forward out of the archive when the tab opens.
- Settings > Appearance > Moving archive (`settings.movingArchive`, missing means on): off keeps the depth and the
  parallax but nothing moves on its own. Reduced motion keeps only the depth.

## Shared CSS classes (styles/global.css, components/components.css)

`.display` (Sora titles), `.kicker` (tiny tracked uppercase label in violet), `.muted`, `.faint`, `.nowrap`, `.scroll-y`, `.scroll-x`,
`.btn` + `.btn-primary|.btn-soft|.btn-ghost|.btn-block`, `.icon-btn` (+ `.glass` frosted, for a few buttons over photos/bars;
`.glass-lite` same look without blur, for buttons repeated in lists), `.chip` (+ `.on`, `.dot`), `.field` (icon + input row),
`.textarea`, `.label`, `.section-title` (h2 + `.link`), `.screen-pad`, `.tab-scroll`, `.empty` (+ `.art`, h3, p),
`.menu` / `.menu-item` / `.menu-icon` (+ `.danger`, `.sel` + `.menu-radio`), `.seg` / `.seg-pill` (segmented control), `.stepper`,
`.timer-chip`, `.glass-panel` (cheap glass card: sheen + hairline + top highlight, no blur), `.glass-blur` (real frosted glass:
bars, sheets, a few large panels only), `.holo-ring` (iridescent hairline rim for the one special thing on screen; host needs
`position: relative`).

Design: dark first (tokens on `:root` are the dark theme; `[data-theme='light']` overrides them). Violet-black ground with a fixed
atmosphere layer, layered violet glass, violet accent, gold for ratings/timers, mint for done. Holographic sheen only on special
things (the + gem, the active-tab glint, a featured card), never under text. Blur is expensive on Android WebViews: never put
`backdrop-filter` on list items.

Tokens (styles/tokens.css):
- Ground and surfaces: `--bg` (violet-black), `--surface` / `--surface-2` / `--surface-3` (solid, rising elevation), `--scrim`,
  `--atmosphere` (background-image stack: violet glow up top + faint haze; use as `background: var(--atmosphere), var(--bg)`).
- Ink: `--ink`, `--ink-2`, `--ink-3` (all >= 4.5:1 on bg/surface), `--line` (hairline).
- Accent: `--accent` (violet, also fine as text/icon on dark), `--accent-ink` (violet for text), `--accent-soft` (tint),
  `--on-accent` (text on `--accent` fills), `--accent-fill` (lit gradient for primary fills), `--violet`, `--violet-deep`, `--violet-glow`.
- Complements: `--gold` + `--gold-ink` (gold text) + `--gold-soft` (ratings, timers, small highlights), `--basil` + `--basil-soft`
  (done/success, a soft mint), `--heart` (favourites), `--danger`. Legacy names still work: `--paprika*` map to violet, `--saffron` to gold.
- Glass: `--glass` (translucent panel fill, use with blur), `--glass-strong` (bars/sheets), `--glass-border` (1px hairline, as
  `inset 0 0 0 1px`), `--glass-highlight` (top edge, as `inset 0 1px 0`), `--glass-sheen` (gradient laid over a surface),
  `--glow` (soft violet glow box-shadow), `--blur` (backdrop-filter value), `--holo` / `--holo-conic` (iridescent gradients).
- Type: `--font-display` (Sora), `--font-ui` (Plus Jakarta Sans), `--fs-xs..--fs-2xl`. Shape: `--r-sm..--r-xl`, `--r-pill`.
  Depth: `--shadow-1..3`. Motion: `--ease-out`, `--ease-spring`, `--t-fast`, `--t-med`.
- Layout: `--pad`, `--safe-top`, `--safe-bottom` (Capacitor `--safe-area-inset-*` first, then `env()`), `--tabbar-h` (space the
  floating tab bar takes above the safe area, gap included).

Each screen owns its own CSS file with a short, unique class prefix (e.g. `.cook-`, `.plan-`, `.gro-`, `.ed-`, `.cb-`, `.set-`).

## Accounts and cloud sync (lib/cloud/)

Optional. The local store (`useData`) stays the source of truth for the UI; sync mirrors it to Firestore and back.
Firebase is configured in one place, `lib/cloud/config.ts` (`firebaseConfig`: emulator demo config when
`VITE_FIREBASE_EMULATOR` is set, else `PASTED_CONFIG`, else derived at build time from `android/app/google-services.json`
via `import.meta.glob`). When it is null, `useAuth().status` is `'disabled'` and no Firebase code ever loads.

Bundles: only the small modules below marked *main* are in the main chunk. Everything that imports the Firebase SDK
(`firebase.ts`, `session.ts`, `sync.ts`, `profiles.ts`, `images.ts`, `social/api.ts`, `social/profileApi.ts`) is reached through `import()`, so the
SDK lands in lazy chunks, which load when someone opens the sign-in sheet or a signed-in session resumes at launch.

```
lib/cloud/
  index.ts       main   initCloud() (main.tsx), loadCloud() for features that need Firestore, re-exports
  config.ts      main   firebaseConfig | null, emulator settings
  auth.ts        main   useAuth: status 'disabled'|'loading'|'signedOut'|'signedIn', user {uid,email,displayName,photoURL,handle},
                        profileReady, signInWithGoogle/Email, signUpWithEmail, resetPassword, signOut, setHandle, checkHandle
  syncStatus.ts  main   useSync: phase 'idle'|'joining'|'choose'|'running'|'stopped', status 'synced'|'syncing'|'offline'|'error',
                        pending, error, join (the first-sync question), choose(mode), retry()
  errors.ts      main   CloudError + toCloudError/friendlyMessage: every failure becomes a sentence; never show raw codes
  handles.ts     main   handle rules (3-20 of a-z 0-9 _ .), normalizeHandle, suggestHandle
  accounts.ts    main   the accounts UI: useAccountUI (switcher, sign-in intent, remove question, "Who's cooking?", the
                        curtain), switchAccount, addAccount, signInAgain, askRemove / removeFromDevice, setWhosCooking
  hint.ts        main   the @handle prompt's note; the old "who is signed in" note (read once, into the registry)
  core.ts        lazy   pure sync logic: hashing, detectLocal, decide (LWW), encode/decode envelopes, planJoin, resolveJoin
  firebase.ts    lazy   createFirebase(config, opts); one app per account (fbFor(name)); firebase(): the one showing
  session.ts     lazy   sign-in (every sign-in adds an account), switching, removing, signing out, profile bootstrap,
                        starts/stops the SyncEngine for the person showing
  sync.ts        lazy   SyncEngine (see below)
  profiles.ts    lazy   getProfile, getProfiles, findByHandle, handleStatus, ensureProfile, updateProfileFields, claimHandle
  images.ts      lazy   photo encode (<=1000px JPEG, base64) and device photo storage adapter
```

UI: the Account and "Accounts on this device" groups at the top of Settings (`screens/Settings.tsx`),
`components/Accounts.tsx` (the avatar in the Library header, the switcher sheet, "Who's cooking?", the curtain over a
switch, the remove question; `AccountsHost` in App holds them), and `components/AccountSheets.tsx` (sign-in sheet
with Google + email/password + create account + forgot password, the @handle prompt, the first-sync question, `Avatar`).

**Accounts side by side (lib/accounts, session.ts).** Several people can use one device (a shared kitchen screen) and
switch in one tap, with no signing in again and no "how to combine" question.
- *Sessions:* each account has its own named Firebase app (`registry.app`: `'[DEFAULT]'` for the account a device had
  before, `acct-<random>` for later ones), and Firebase Auth keeps each app's session in that app's own storage. No
  password is ever stored. `firebase()` is the app of the person showing (`setActiveApp`). Every sign-in happens on a
  fresh app no saved account uses, then joins the list (`completeSignIn`). Apps stay alive until their account leaves.
- *Registry* (`lib/accounts/registry.ts`, localStorage `mise:accounts`, `useAccounts`): the saved accounts (uid, app,
  name, email, photo, handle, addedAt, usedAt, `expired` when the session here ended), `active` (whose recipes are
  showing; null: this device's own, nobody signed in) and `whosCooking`. Pure operations are unit-tested.
- *Recipes per person* (`lib/accounts/slots.ts`, `useData.slot`): each account's data is saved under `data:<uid>`;
  `data` is this device's own (signed-out) recipes. `useData` saves under the key of whoever's showing (`slotSaver`);
  `swapSlot(key, data)` lands the last change under the old key, then shows the new data. The sync bookkeeping is per
  account already (`cloud:sync:<uid>`, now version 2: kept beside `data:<uid>`).
- *Switching* (`session.activate`): the curtain covers the screen and screens on top close; useAuth goes to `loading`
  (social, links, push and the showcase follow it, so they stop); the outgoing person's push registration is removed
  (stale ones are retried with that account's own session: `push stalePush`); their engine closes (bookkeeping saved)
  and their recipes are saved; the registry's `active` changes and the incoming recipes show at once; then the
  incoming session is watched (`onAuthStateChanged`), and their sync resumes from its own bookkeeping. Modules that keep a
  Firestore handle (social, links, showcase, the account keys in `lib/cloud/keys`) take a fresh one when
  `accountEpoch()` changes. The device's keys
  (`aiKey`, `corsProxy`) are carried over on every switch, set or cleared: a household shares them.
- *Never across accounts:* an engine only starts on its own account's slot, stops the moment another slot shows
  (`LocalSide.live`, checked before it reads, sends or deletes anything), and a start that was overtaken gives up
  (`engineGen`). The showcase and the links queue check the slot too. `accounts.cloud.test.ts` switches back and forth
  and checks there is not a single cross-write.
- *Adding* a second account starts it with its own recipes from the cloud (an empty slot, its bookkeeping cleared):
  nothing merged, nothing asked. Only the first account on a device takes the device's own recipes (and may ask how they
  join the account). *Sign out* signs the person showing out; their recipes stay as the device's own (an earlier copy
  of what the device had first), and the other accounts stay. *Remove from this device* signs an account out here and
  deletes its recipes, bookkeeping, showcase key and earlier copies (`dropSnapshots`); removing the one showing switches
  to the most recently used other account first, else to the device's own recipes.
- *Photos* are shared by id across slots: each slot not showing pins the photos it uses (`lib/photoPins`, read at
  launch by `loadPins`), and `deleteImage` keeps a pinned photo. *Earlier copies* carry an `owner` and are listed and
  pruned per person.
- *Moving a device signed in before* (`slots.migrateLegacy`, first launch of this build): the old "who is signed in"
  note becomes the first saved account (app `'[DEFAULT]'`, so its session carries on); its recipes move from `data` to
  `data:<uid>` (an earlier copy first, read back before anything is removed), its bookkeeping is marked version 2 (a
  build from before would join the account afresh rather than resume against other recipes), then `data` goes.
- *"Who's cooking?"* (Settings, off by default): with two or more accounts saved, a picker of big avatar tiles at
  launch and after 30 minutes away. Anyone holding the device can switch into any saved account: the UI says so where
  accounts are added.
- *Notifications:* only the person showing has a registration for this device (`users/{uid}/devices/{id}`).

**Sign-in.** Email + password is the Firebase JS SDK everywhere. Google: on Android, `@capacitor-firebase/authentication`
signs in natively (Google refuses OAuth in WebViews) with `skipNativeAuth: true` (capacitor.config.ts) and returns an ID
token; the JS SDK signs in with `signInWithCredential`. On the web, `signInWithPopup` with `prompt: 'select_account'` (adding a second Google account must not
quietly pick the first again); on Android, adding an account signs the native plugin out first so the chooser shows. An APK built without
`google-services.json` has no native plugin (it fails to load and Capacitor skips it), and Google sign-in says so.

**Data model (Firestore).**

```
users/{uid}                    { displayName, handle, photoURL, createdAt }     profile: any signed-in user reads, owner writes
handles/{handle}               { uid }                                           claimed in a transaction with users/{uid}.handle
users/{uid}/recipes/{id}       { data: Recipe, updatedAt, deleted, syncedAt }    private (owner only), one doc per entity
users/{uid}/collections/{id}   { data: Collection, ... }
users/{uid}/plan/{id}          { data: PlanEntry, ... }
users/{uid}/groceries/{id}     { data: GroceryItem, ... }
users/{uid}/meta/settings      { data: Settings minus aiKey, ... }               the Anthropic key never leaves the device
users/{uid}/meta/household     { data: { copied: hid }, ... }                    the household whose plan and list it kept on leaving
users/{uid}/images/{imgId}     { data: base64 JPEG, type, w, h, updatedAt, syncedAt }   photos ("img:<imgId>"), no Cloud Storage
```

`updatedAt` is the client time of the change (last writer wins); `deleted: true` is a tombstone (no `data`); `syncedAt`
is the server's commit time (`serverTimestamp()`, enforced by the rules) and is the cursor for incremental pulls.

**SyncEngine (sync.ts).**
- *Push:* it subscribes to `useData`; after a quiet moment (or every few seconds of steady edits) `detectLocal` hashes every
  entity (cached by object identity) against the last agreed version and marks changes pending, dated now. Pending
  changes go out in batched writes once every listener is in step with the server and the device is online. Pending
  entries are persisted (`cloud:sync:<uid>` in persist), so an offline change survives a restart.
- *Pull:* one `onSnapshot` per kind, `where('syncedAt', '>', cursor)`, so a launch reads only what changed. A remote version
  is judged with `decide()` (newer `updatedAt` wins; ties go to the server) and applied with `useData.applyRemote()`; its
  entry is updated first, so the store change is not echoed back. Our own writes coming back are recognised ('ack').
- *Photos:* photos used by recipes are uploaded before the recipes that use them; a pulled recipe waits (up to 20 s) for
  its photo so it appears with it. A photo a local change stopped using is deleted from the account after 20 s (Undo
  window).
- *Joining:* the first time a device syncs with an account it reads the account once. `planJoin` asks only when this
  phone has data the account lacks (never pushing the untouched sample recipes silently); the answer is `merge`
  (`mergeData` semantics) or `account`. Signing out keeps the device's data and forgets the sync bookkeeping, so signing
  in again goes through the join (silently when nothing is new).
- `SyncDeps` (db, uid, local store, kv, photos, clock, online) are injected, which is how the emulator tests run several
  "devices" in one process.
- *Scope* (`SyncDeps.scope`, `SyncScope`): what one engine keeps in step and where. The default is an account's
  everything under `users/{uid}`. An account in a household syncs only recipes, cookbooks and settings (its plan and
  list entries are left as they were, untouched); a second engine with the household's scope (`household/scope.ts`:
  `households/{hid}`, plan and groceries, no settings or photos, batches of 10, the first sync decided by the person's
  answer when they joined) keeps the shared plan and list in step, with the same envelopes, last writer wins and
  tombstones.

**Security rules** live in `firestore.rules` (with `firebase.json` for the emulators). `users/{uid}/**` is owner-only
with validated envelopes; profiles are readable by signed-in users; handles are create-only by their claimer (and only
together with the profile pointing at them), deletable by their owner; everything else is denied.

**Building on it.** (Sharing, comments and messages are built this way: see the next section.)
- Get Firestore with `const { db, auth, profiles } = await loadCloud()` (lazy; rejects when accounts are off). Read
  `useAuth` for who is signed in, and gate the UI on `status === 'signedIn'`.
- People: `profiles.findByHandle(db, '@ana')`, `profiles.getProfile(db, uid)`, `profiles.getProfiles(db, uids)`; show them
  with `<Avatar name photo />`.
- Put shared things in new top-level collections (e.g. `shares/{id}`, `threads/{id}/messages/{id}`) with their own
  match blocks in the "Shared features" section of `firestore.rules`; keep `users/{uid}/**` owner-only. Add rules tests
  next to `src/lib/cloud/rules.cloud.test.ts`.
- To copy a shared recipe into someone's box, add it to their local store (`useData.getState().addRecipe`); sync does
  the rest. Its photo travels as a separate image document.
- Map errors through `friendlyMessage()`.

**Tests.** `core.test.ts` (pure logic) runs in `npm test`. `lib/accounts/registry.test.ts` and `slots.test.ts` (the
registry, moving a device signed in before, swapping recipes, photo pins) too. `npm run test:cloud` runs `*.cloud.test.ts`
(`accounts.cloud.test.ts`: two people on one device, adding, switching back and forth, removing, signing out; sync engine with
two to four devices, profiles + handles, security rules) against the Auth + Firestore emulators via
`firebase emulators:exec`; those files skip themselves when no emulator is running.

## Households (lib/cloud/household/, components/Household.tsx)

A household is up to six people (Chris and Karen) with one meal plan and one live shopping list between them, while
recipes, cookbooks, favourites and notes stay each person's own. Only for someone signed in.

```
lib/cloud/household/
  model.ts     main  types, HOUSEHOLD limits (mirrored by the rules), sharedPlanEntry / sharedGrocery (only what the rules
                     take), combineLists ("Combine our plans and lists": every meal once, lines merged by aggregateGroceries),
                     recipeFromShared, planPublish, noteActivity (what I added, for the batched notification), keepOnLeaving
  local.ts     main  what this device remembers: mise:household:<uid> (localStorage: the household, its members, and how the
                     first sync goes right after joining), hh:<hid> (the household's lists), cloud:hh:<hid> (its sync
                     bookkeeping), withHouseholdLists (a slot opening in a household gets the household's lists)
  index.ts     main  useHousehold (the household of the person showing, invitations, the other members' recipes, sync status),
                     useHouseholdUI (the sheets), household.* (create, invite, accept, decline, leave, removeMember, rename),
                     initHousehold (App): live membership, invitations, recipes; the publisher of my planned recipes; the
                     activity batcher; useSharing, usePlanRecipes, openPlanned
  api.ts       lazy  Firestore: watchMine / watchInvitesTo / watchInvitesFrom / watchRecipes, create, invite, acceptInvite (one
                     batch with the invitation), leaveHousehold (a transaction: the last one out deletes it, an owner hands it
                     on), removeMember, isMember (from the server), copiedFrom / markCopied, publishRecipes, writeActivity
  scope.ts     lazy  householdScope: the household engine's SyncScope
components/Household.tsx   HouseholdChip (Plan, List), AddedBy (who added a meal or a line), InviteBanner, InviteCards (inbox),
                           HouseholdHost (App): create, invite, manage, accept (the join choice), leave
screens/ShowcaseRecipe.tsx HouseholdRecipeScreen: another member's planned recipe, read-only, Save to my recipes
```

**Data model (Firestore).** Top-level, in the "Households" section of `firestore.rules`.

```
households/{hid}                 { name, owner, members[1..6] (in the order they joined), createdAt, updatedAt }
households/{hid}/plan/{id}       { data: PlanEntry, updatedAt, deleted, syncedAt }      sync engine envelopes
households/{hid}/groceries/{id}  { data: GroceryItem, updatedAt, deleted, syncedAt }
households/{hid}/recipes/{rid}   { from, title, image, imageColor, thumb, updatedAt, recipe }   a recipe someone planned
households/{hid}/activity/{id}   { by, at, items, meals[<= 3], mealCount }   a batch for the others' notifications
householdInvites/{hid_toUid}     { hid, name, from, to, createdAt }          one invitation; using it up is the only way in
```

`PlanEntry.by` and `GroceryItem.by` say who added a meal or a line (set by the store while the lists are shared:
`setPlanAuthor`).

- *Rules.* Members read and write the household and its lists; the people invited can read the household doc (to see
  it before deciding). Membership only changes through invitations: created with only its creator in it; joining adds
  exactly me, at the end, and deletes the invitation to me in the same write (`exists` before, `!existsAfter`); leaving
  removes exactly me (an owner hands it to someone still in it); the owner takes one other member out at a time; the
  last one out deletes it. Six people at most. Every field of a meal and a list line is checked (keys, types, sizes);
  `sharedPlanEntry` / `sharedGrocery` trim the app's own to fit, so a write is never refused for its shape.
- *On the device.* While the account showing is in a household, `useData.shared` is `'hh:<hid>'`: the store saves the
  plan and list there as well as in the slot, and every member's slot opens with them (`withHouseholdLists`), so on a
  shared kitchen screen switching between Chris and Karen shows the very same arrays, at once (`session.activate`).
  The household engine runs for the person showing (its LocalSide is live only while their slot and the household's
  lists show); its bookkeeping is the household's, so the next member picks up where the last left off, pending
  offline changes included.
- *Joining* (`session.applyHousehold('enter')`): an earlier copy of the plan and list first (`takeSnapshot('household')`,
  which keeps them; Earlier copies can bring them back). The person's own engine stops and restarts without the plan
  and list; on a device that has the household already the lists are combined (or replaced) right there, else the
  household engine's first sync does it (`join: 'merge' | 'account'`). The question is asked once, in the accept
  sheet ("Combine our plans and lists" / "Use the household's"); the person's other devices simply take the household's.
- *Leaving* (`'leave'`): the device that leaves keeps the household's plan and list as the person's own (meals of
  others' recipes stay, on my saved copy of it, else as a note with its name), pushes them to the account and notes
  `users/{uid}/meta/household.copied`; the person's other devices, hearing of it, take the account's copy instead
  (`'pull'`: that account's plan and list bookkeeping is forgotten and read again). Taken out by the owner, the first
  device to hear keeps the copy. Membership is followed live (`watchMine`, server snapshots only) and every change is
  checked with the server first (`isMember`), so a snapshot taken a moment before a change made here is never acted on.
- *Others' recipes.* My recipes that the shared plan uses are published to `households/{hid}/recipes` (a snapshot as
  shares carry them, ~360px thumbnail), a few seconds after the plan or the recipe changes; the others read them live
  (kept on the device for offline). The plan shows them (`usePlanRecipes`), "Shop for this week" adds their ingredients
  (`setOtherRecipes`), and a tap opens them read-only with Save to my recipes (`openPlanned`).
- *Notifications.* My phone counts what I add (new lines, meals planned from today on) and, after 45 s without more
  (at most 3 minutes, or when the app goes to the background), writes one activity document; a Cloud Function tells
  the others ("Karen added 5 items to the list", "Chris planned Tacos for Tuesday") on the `household` channel (Settings
  > Notifications > Household) and deletes it. An invitation notifies the person invited as a message. A deleted
  household is tidied up by a function (its subcollections and invitations).
- *Offline.* Plan and list edits are offline-first like everything else (the household engine keeps pending changes
  across restarts). Creating, joining and leaving need the server, and say so when it can't be reached.
- *UI.* Plan and List: the household chip under the title (avatars, name, a live dot; "Plan together" / "Shop together"
  when not in one; "Invitation" when one waits), an invitation banner, avatars on meals and lines (with two or more
  people), empty states that say who sees what. Settings: a Household group. Inbox: invitations at the top of Messages,
  counted in the badge. Wide screens: the household sheet in two columns.

**Tests.** `household/model.test.ts` (npm test). `household.rules.cloud.test.ts` (every allow and deny: creating,
reading, invitations, joining only by invitation, six at most, leaving and handing on, the owner taking someone out,
the shapes and limits of meals, lines, recipes and activity), `household.cloud.test.ts` (two phones: joining combines,
a tick in under 2.5 s, both editing, offline edits by last writer wins with tombstones, an offline change across a
restart, leaving keeps a copy) and `household.session.cloud.test.ts` (the kitchen device with the real session) run in
`npm run test:cloud`.

## Sharing, comments, messages and profiles (lib/cloud/social/)

Built on accounts: only for someone signed in (`useAuth().status === 'signedIn'`). Signed out, the inbox and the share
sheet show "Sign in to share recipes and chat" with a button to Settings. In a build without accounts
(`status === 'disabled'`) there is no inbox button and Share goes straight to the system share sheet, as before.

```
lib/cloud/social/
  model.ts      main  types, ids, LIMITS, recipeSnapshot (what travels), draftFromShare (what is saved), isUnread, names;
                      the showcase: SHOWCASE caps, pickShowcase, planShowcase, showcaseDoc, draftFromShowcase, copyOf;
                      cookbooks: COOKBOOK_BATCH + planBatches, cookbookMeta, sharesIn, isLoose, planCookbookSave
  index.ts      main  useSocial store + initSocial() (App) + social.* actions, openChat / openProfile; loads ./api
                      with loadCloud() on first use; starts the showcase publisher with each signed-in session
  showcase.ts   main  profiles: the publisher (startShowcase, useShowcase status, publishSoon), useProfiles +
                      loadProfile (someone's showcase and the recipes I sent them), saveFromShowcase; loads ./profileApi
  api.ts        lazy  Firestore: live lists, batched writes, photos (encodePhoto + a ~300px thumbnail), counts
  profileApi.ts lazy  Firestore: read a showcase, publish mine (batched), shares I sent someone, card thumbnails
components/social/   People (avatars, rows, HandleField, LookupResult, PeoplePicker, SignInPrompt), usePeople (usePerson,
                     useLookup), Friends (list + add sheet), SendSheet, Comments, actions (save a recipe or a cookbook,
                     add/remove friend), time, SendRecipesSheet (pick several of mine for one person), SnapshotSections
                     (read-only ingredients + method), MiniStars, CookbookShareSheet (a cookbook to friends, or as text),
                     CookbookCard (a sent cookbook as a volume: chat, inbox, profile)
components/Volume    the cookbook volume (VolumeFace, BookIcon, Book, FAVORITES, ALL), on the shelf and wherever a cookbook
                     travels
screens/             Inbox (Messages | Shared | Friends), Chat, SharedRecipe (a received recipe; reuses RecipeDetail.css),
                     Profile + ShowcaseRecipe (lazy, through ProfileEntry: their own chunk), SharedCookbook (a cookbook
                     someone sent, or I sent; lazy, through SharedCookbookEntry)
```

**Data model (Firestore).** All top-level, all in the "Shared features" section of `firestore.rules`; nothing of anyone
else's ever goes under `users/{uid}/**`.

```
shares/{id}                      { from, to, recipeId, threadId, title, recipe, image, imageColor, thumb, hasPhoto, note,
                                   createdAt, savedAt, cookbook?, pos? }   one recipe sent to one person; read by sender +
                                   recipient. A cookbook's recipes carry its cookbookShares id and their place in it
shares/{id}/photo/main           { data (base64 JPEG <= ~675 KB), type, w, h }
cookbookShares/{id}              { from, to, name, color, icon, count, note, createdAt, savedAt }   one cookbook sent to one
                                   person: read by both, written by the sender; the recipient only sets savedAt
threads/{ownerUid_recipeId}      { owner, recipeId, title, members[], updatedAt }   one comment thread per shared recipe
threads/{id}/comments/{id}       { from, text, at }
chats/{uidA_uidB}                { members[2] (sorted), lastAt, lastFrom, lastText, lastKind, lastRead{uid: time} }
chats/{id}/messages/{id}         { from, kind: 'text' | 'recipe' | 'cookbook', text, at, share?: { id, title, image, thumb },
                                   cookbook?: { id, name, color, icon, count, covers[<= 3] } }
blocks/{uid}/users/{otherUid}    { at }                     private to uid; the rules read it to refuse blocked senders
users/{uid}/friends/{friendUid}  { handle, displayName, addedAt }   uid's friends list: owner only, one way, not synced data
profiles/{uid}/showcase/{recipeId}  { title, image, imageColor, thumb, favorite, rating, updatedAt, recipe }
                                 uid's favourites and rated recipes: read by uid and by the friends uid added (not blocked)
```

- *Sending a recipe* (`api.sendRecipeTo`) is one batch per recipient: thread (merge + `arrayUnion`: created the first
  time, the recipient added after that), share (a snapshot: no notes, rating, cookbooks, cooking log, origin; never the
  AI key, which isn't on recipes), its photo document (the recipe's "img:" photo, encoded with the sync's
  `encodePhoto`, once for all recipients), the chat's last-message fields, and a recipe-card message.
- *Sending a cookbook* (`social.sendCookbook`, from `CookbookShareSheet`: a volume's long-press menu on the shelf or in
  the Index, the cookbook page's header, and Share in select mode inside a cookbook, which sends the picked recipes as
  that cookbook; Favourites and All recipes go under their names) sends it as one thing. Its recipes travel as ordinary
  shares (thread, share, photo each, so photos, limits and comment threads work as for one recipe), tagged `cookbook` +
  `pos`, in batches of `COOKBOOK_BATCH.recipes` (4: each recipe costs the rules up to four look-ups, and a batch may make
  20) and well under a request's 10 MB, in the cookbook's order, each photo encoded once for every recipient. The last
  batch per person writes the cookbook document, the chat's last-message fields and one `cookbook` card (with up to three
  small covers), so the recipient sees it appear whole, and the card alone notifies them: the recipes write no messages.
  At most `LIMITS.cookbookRecipes` (200) go. A person a batch fails for gets nothing more, and what went is taken back.
  The volume flies from the sheet into each friend's avatar by the button (`flyCopy`); a ring fills as it goes.
- *Receiving a cookbook:* the Shared list hides tagged shares (`isLoose`) and lists the cookbook once; the chat shows one
  card; a profile's "Between you" shows a volume tile. Each opens `SharedCookbook`: the volume in its colour, the
  sender's note, the recipes in a grid (each opens `SharedRecipe`, to read or save alone), and Save cookbook.
- *Saving a cookbook* (`social.saveCookbook`): an earlier copy first (`takeSnapshot('shared')`), then into my cookbook
  with the same name (`sameName`) or a new one with the sender's name, colour and icon; every recipe not saved from
  that same share before is saved into it (photos fetched a few ahead), earlier copies of them are filed into it too
  (`planCookbookSave`), and the shares and the cookbook are marked saved. One Undo removes the new copies, takes the
  earlier ones back out and removes a cookbook it made. On the page each recipe's photo flies into the volume as it is
  saved; when the last lands the volume is shelved with a tick.
- *Saving* (`social.saveShare`) stores the photo on the device (`devicePhotos.write`, the sync's photo store) and calls
  `useData.addRecipe(draftFromShare(...))`; sync then takes the copy (and its photo) to the account. The copy carries
  `Recipe.origin = { uid, recipeId, shareId, name, handle, savedAt }`: its comment thread is `origin.uid + '_' +
  origin.recipeId`, the same one the sender sees on the original. Backups keep `origin`.
- *Comments* show on RecipeDetail (and on a received recipe) for each thread of `threadIdsOf(recipe, me)` that is in my
  live list of threads: the one it came from, and my own if I shared it. Only the owner adds members (one per write),
  so passing on a copy you received starts your own thread for it.
- *Messages:* every message is a batch with the chat's `last*` fields (server time), which is where the rules check
  blocks. Unread = `lastAt` after my `lastRead` and not from me; the number per chat is an aggregation count of
  messages after my read mark (one read per 1000), taken once per new message. Reading writes `lastRead.<me>` only when
  something is unread. The chat on screen (`setActiveChat`) is read as messages arrive and gets no toast; any other
  chat that changes while the app is open gets a toast and a buzz.
- *Friends:* a private, one-way list (like saved contacts): `social.addFriend` / `removeFriend` write
  `users/{me}/friends/{uid}` directly (live listener, not the sync engine, which only knows its own kinds). Nobody is
  asked or told. Friends come first in `PeoplePicker` (sending a recipe, a new message), then recent people.
- *Profiles (showcase.ts):* favourites and ratings are private synced data, so each signed-in device publishes a
  showcase from its local store: the `SHOWCASE` caps (60 most recent favourites, 60 most recent rated; untouched sample
  recipes stay out), as `settings.showFavorites` / `showRatings` allow (both on unless off; they sync like any setting).
  The publisher runs only while sync is `running` (so a device that hasn't joined the account never publishes or clears
  it), a few seconds after recipes or those settings change (at most 30 s while changes keep coming). It keeps the key
  each entry was written with (`social:showcase:<uid>` in persist, re-read from the server once a day, since other
  devices publish too) and writes only what changed, in batches; entries that left are deleted. Device photos travel
  as a ~360px thumbnail (`thumb`, within `LIMITS.thumb`); one that isn't on this device yet is retried once per session.
  A refusal (`permission-denied`: the rules aren't published) sets `useShowcase` to `setup` and retries in 15 minutes.
  Reading someone's profile (`loadProfile`, kept a minute) reads their showcase (one query, newest first) and the
  shares I sent them (`from == me`, `to == them`); a refused showcase becomes `why: 'locked'` (they haven't added me,
  or blocked me: the same answer) or `'setup'` (I can't read my own either), never an error. Saving one of their
  recipes keeps its thumbnail as the photo and sets `origin` (`copyOf` finds it again).
- *Blocking:* `blocks/{me}/users/{them}`. Their messages, recipes and thread invitations are refused by the rules
  (one way: I can still write to them); their chat, shares, comments and friend entry are hidden from me (and from every picker); they aren't told.
- Queries are single-field (`array-contains`, `==`, or ordering within one subcollection), so no composite indexes need
  deploying; lists are sorted on the device.
- Limits (`LIMITS` in model.ts, mirrored in the rules): message 2000 characters, comment 1000, note 500, title 200,
  thumbnail 60 000 characters, 50 people per thread, photo 1 MB; a shared cookbook's name 80 characters, 200 recipes
  (`pos` 0 to 199), its chat card at most 3 covers of 16 000 characters each.

**UI.** Library header: inbox button (`MessageCircle`) with the unread badge, next to Settings. Inbox: a segmented
control (Messages with unread count, Shared (with you) with "new" count, Friends: rows that open their profile, with message and remove, and
"Add a friend" by @handle), a compose button (add friend on the Friends tab) (`PeoplePicker` by exact
@handle, plus recent people from chats and shares), a "pick a handle" banner for people without one, blocked people.
Chat: column-reverse scroller (newest at the bottom, stays pinned), bubbles grouped per sender, day headings, "Seen",
recipe cards, linkified URLs, older messages on scroll-up, add/remove friend, block/unblock; the header opens their profile.
Profile: hero (avatar with a turning holo halo, name, @handle, "Friends for 4 months"), Send recipes / Message / Friends,
numbers that jump to their section, "Between you" (two rows: from them, from you), Favourites | Rated grid; their
recipes open in `ShowcaseRecipe` (read-only, card photo morphs in, Save to my recipes); two columns when wide; my own
profile is the "how friends see me" preview (Settings > Your profile). Send recipes: `SendRecipesSheet`, then the picks
fly from the stack by the button into the avatar (a quadratic swoop per card, motion values only), the avatar bumps
as each lands and a ring fills as each is sent; reduced motion skips the flight. Several recipes go as one share each,
the note once, as a message after the cards. RecipeDetail: Share opens `SendSheet`
(friends, or "Share to other apps" for the system sheet); notes are headed "Private notes · Only you"; comments say who
can see them ("Visible to you, Ana and Ben"). A cookbook: `CookbookShareSheet` (its volume, the picker, a note, the
friends it goes to by the button); in the chat a cookbook card (its volume standing in a beam of its colour); in the
inbox's Shared list one row with Save; `SharedCookbook` (the cookbook page's band and grid on a phone; the volume, note
and button on the left and the recipes on the right when wide). A recipe that came in a cookbook links back to it
("In the cookbook Weeknight").

**Tests.** `social/model.test.ts` (npm test). `social/social.rules.cloud.test.ts` (every allow and deny of the shared
features, including people reaching into others' chats, shares, threads, friends lists and showcases, and blocked senders),
`social/cookbook.rules.cloud.test.ts` (cookbook shares, tagged recipes and cookbook cards: who creates, reads, marks saved
and deletes them, the limits, blocked senders) and `social/cookbook.cloud.test.ts` (a cookbook of nine recipes sent in
batches, arriving whole with one card, saved, refused when blocked, taken back),
`social/social.cloud.test.ts` (three people end to end through `api.ts`: friends, send with photo, save, one thread
for everyone, chat both ways with unread counts, block/unblock, removal) and `profile.cloud.test.ts` (publishing a
showcase, who can read it, unfavouriting and hiding, blocking, the shares I sent someone) run in `npm run test:cloud`.


## Find a photo (lib/photoSearch/, components/PhotoFinder*.tsx, PhotoCropper.tsx)

A recipe without a photo gets one from the web in a few taps: "Find a photo" over the empty hero (RecipeDetail), in
its More menu ("Change photo", "Adjust photo"), and under the editor's cover. Everything but the doors is lazy:

```
components/PhotoFinder.tsx      main   <PhotoFinder mode="find"|"adjust">, <FindPhotoButton>, <PhotoActions> (editor)
lib/photoFinder.ts              main   applyRecipePhoto (with Undo), canAdjust, preloadPhotoFinder
components/PhotoFinderSheet.tsx lazy   the gallery sheet: search field, "Your photos" tile, thumbnails, More
components/PhotoCropper.tsx     lazy   PhotoStage: look at one large, frame it 4:5, fly it into the hero
lib/photoSearch/                lazy   sources, ranking, search, loading and storing, crop maths (index.ts lists them)
```

- *Sources.* The recipe's own page (JSON-LD image, og:image, big content images), Bing image search (DuckDuckGo when
  Bing gives nothing usable), recipe sites through Discover's search, and Wikimedia Commons + Openverse. In the app
  every source works (native HTTP). A browser can only use the ones that allow cross-origin requests (Commons,
  Openverse, WordPress APIs that allow it) unless a CORS proxy is set; the gallery says so, and says "Photo search works
  in the Android app" when nothing answers. Parsers are tested against saved answers (`fixtures.ts`).
- *Ranking.* Junk (logos, icons, avatars, SVG/GIF), tiny pictures and odd shapes are left out, repeats (another size,
  a CDN copy) are one; the page's own photo first, then the web search in its order mixed with recipe sites, then the
  libraries. The first screenful waits for the quick sources (about 1.6 s at most); later finds go after it.
- *Stage.* One `<img>` moved by motion values (centre, zoom) plus a clip box, so it grows out of its tile, fills the
  frame and lands in the hero (`target()`) as one continuous thing. Drag, pinch, wheel, double-tap, Reset; "Use as is".
  The chosen picture is downloaded with `fetchBlob` (no tainted canvas in the app); in a browser that can't read it,
  it is used by its address, uncropped. The crop is drawn on a canvas (longest side 1600 px) and kept with
  `storeImage`, so it is an "img:" photo that syncs like any other (sync re-encodes to 1000 px). It is stored after
  the flight lands, so encoding never costs the flight frames.

## Cooking help (lib/help/, lib/videos/, components/Help*.tsx, VideoSheet, VideoPlayer, AskPanel, TermCard)

Help with the recipe you're making, in one panel with three tabs: Watch (a video of it, played in the app), Techniques
(what its terms mean) and Ask (Claude). Doors: a help button in the recipe's top bar and in cook mode's, the "Cooking
help" card on the recipe page ("Watch it made", "Ask about it", the techniques it uses), "Watch it made" in cook mode,
"Explain" under every step, and the techniques themselves, softly underlined in the step text (`StepText`).

```
components/HelpDoors.tsx   main   HelpHost (App; lazy-loads the layer on first use), CookingHelpCard, HelpButton,
                                  WatchButton, ExplainButton, TermMark
lib/help/store.ts          main   useHelp: recipe, panel open + tab, step, pending question, technique search, term card,
                                  video + player mode; openHelp, explainStep, openTerm, watchItMade, playVideo...
lib/help/terms.ts          main   TERMS (names and patterns only), findTerms, recipeTerms, watchLabel
lib/videos/key.ts          main   the browser's optional YouTube Data API key (localStorage, never synced or backed up)
components/HelpLayer.tsx   lazy   the panel (Sheet on a phone, HelpDock beside the screen when wide), TermCard,
                                  VideoPlayer; resets when the recipe's screens are gone
lib/help/glossary.ts       lazy   what each term means: what, why, the usual mistake, a YouTube search (offline)
lib/help/context.ts        lazy   recipeContext (what Claude is told), explainPrompt, suggestedQuestions
lib/help/ask.ts            lazy*  askClaude: streams with the user's Anthropic key (*imported only when a question is sent)
lib/videos/                lazy   query (source video, searches, alternatives), youtube (results page, Data API,
                                  chapters), rank (score + honest match decision), search, player (IFrame API)
```

- *Terms.* A term matches as a whole word in its forms ("fold", "folded", "folding"; never "unfold" or "temperature"),
  and only where the word is the technique ("cream the butter", not "heavy cream"; "reduce by half", not "reduce the
  heat"). A new term needs a line in `TERMS` and an entry in `GLOSSARY` (a test checks they match).
- *Finding videos.* The recipe's own YouTube video (sourceUrl/originalUrl) comes first. Otherwise YouTube is searched for
  the creator + title (known cooking channels, social @handles), the title + "recipe", then "how to make" + the dish,
  and stops as soon as something matches. The Android app reads YouTube's results page through native HTTP (every
  video item in `ytInitialData`, wherever it sits, ads skipped); a browser needs the Data API key (Settings > Import)
  or a CORS proxy, and otherwise says so with a "Search on YouTube" link. Parsers are tested against saved pages
  (`lib/videos/fixtures.ts`).
- *Ranking and honesty.* Scored by the dish's words in the title (synonyms and stems from Discover's query analysis;
  the head word counts most), with another protein, compilations, live streams and extra dish words counting against
  it; 2 to 40 minutes is the best length; the recipe's creator ranks up; views and recency only break ties. Only a
  title that names every telling word of the dish is a match; otherwise the tab says "We couldn't find a video of this
  exact recipe", shows the closest, and offers one-tap simpler searches and the recipe's main technique.
- *Player.* YouTube's embedded player on youtube-nocookie.com, driven by the IFrame Player API, inside the app's glass:
  our controls (play/pause, a seek bar with the description's chapters as ticks, back/forward 10 s, speed, Open in
  YouTube) sit around it, never over it. Nothing downloads the stream. YouTube refuses embeds that don't identify
  themselves (error 153, since July 2025): the app makes the iframe itself with
  `referrerpolicy="strict-origin-when-cross-origin"`, `origin` and `widget_referrer`, and the Android app is served from
  `https://localhost`, so a Referer goes out. Any player error or a player that doesn't load shows "This video can't play
  here" with Open in YouTube. One player element moves between full screen (phone), a draggable mini player (at least
  200px tall, YouTube's minimum) that stays while you scroll or turn cook mode's pages, and the top of the wide panel.
- *Wide screens.* The panel docks on the right (`--help-w`); `html.help-docked` makes the recipe or cook mode give it
  room instead of being covered.
- *Ask.* `claude-opus-5-5`, streamed (`client.beta.messages.stream`, `effort: low`, server-side fallbacks), with the
  whole recipe and the step you're on in the system prompt; short, practical answers with correct food-safety figures.
  A `[[watch: ...]]` line in an answer becomes a chip that finds and plays that video. Conversations last the session.
  Without a key: the step's glossary for Explain, and a way to add one.

## Nutrition and cost (lib/nutrition/, components/nutrition/)

Calories, protein, carbs, fat, fiber, sugar and sodium per serving, and a rough cost per serving, worked out from
the ingredients on the device, offline. A serving can be logged as eaten ("I ate this") for a calorie tracker to pick up.

```
lib/nutrition/key.ts        main  nameKey (the normal form of an ingredient name), Settings > Nutrition defaults
                                  (nutritionPrefs), the inputs hash, NUTRITION_VERSION
lib/nutrition/index.ts      main  isFresh, the idle-time queue (requestNutrition), useNutrition / useKcalFor, perServing,
                                  the cook's fixes (setFix, setFixes), prices (setPrice) and remembered matches (rememberFood)
lib/nutrition/log.ts        main  the eaten log (per account), bridges for calorie trackers, CSV exports
lib/nutrition/format.ts     main  kcal, grams, money, the macro split, the share-text line, "a cookie"
lib/nutrition/compute.ts    lazy  computeNutrition, workLines (each line: food, grams, values, cost), prices per gram
lib/nutrition/match.ts      lazy  which food a line is
lib/nutrition/grams.ts      lazy  how many grams it is
lib/nutrition/foods.ts      lazy  the table, indexed by name; searchFoods
lib/nutrition/foods.json    lazy  ~440 ingredients (built by scripts/nutrition/build-foods.mjs)
lib/nutrition/ai.ts         lazy  "Estimate with AI" (Claude, the user's key, structured output, effort low)
components/nutrition/NutritionDoors.tsx  main  NutritionCard (recipe page), EatSheet, PlanDayKcal, CardKcal, MacroRing
components/nutrition/NutritionSheet.tsx  lazy  the breakdown and the line editor
```

- *The food table.* `scripts/nutrition/foods.mjs` lists the ingredients recipes use (ids, the names recipes call them,
  portion weights, densities, typical US prices); `build-foods.mjs` reads their values per 100 g from USDA SR28
  (`npm pack fda-nutrient-database`: USDA's public-domain ABBREV.txt and FOOD_DES.txt, unchanged; the npm wrapper is
  MIT) and writes `foods.json`: about 108 KB, 33 KB gzipped, a lazy chunk with the matcher. A handful of entries SR28
  lacks (curry paste, gochujang, mirin, matcha, oat milk, prosciutto...) carry our own label-based estimates and say so
  (`est`). A new food needs a line in `foods.mjs`, then the build; a test checks that no name points at two foods.
  Bump `NUTRITION_VERSION` whenever the table or the matcher changes what a recipe adds up to.
- *Matching.* `nameKey` lowercases, drops accents, brackets, prep and size words, and singularises
  ("Boneless, Skinless Chicken Thighs" -> "boneless skinless chicken thigh"). The longest known name ending on the
  same head word wins ("chicken thigh"); "butter or margarine" tries each part; a counting word at the end is a unit
  ("garlic cloves", "bay leaves"); another food word in front of a shorter match ("cashew" in "cashew cream") or a
  loose name ("cheese", "~" in the source) makes it a guess for the cook to check. Rules for "pepper" (black or bell
  by the amount), "cloves" (garlic when minced), cooked forms ("cooked rice"), canned forms ("1 can corn") and juice
  or zest ("juice of 1 lemon"). The cook's remembered matches (`settings.nutrition.foods`) come first.
- *Grams.* Weights as written (bone-in weights lose the bone: `r`); cups and spoons through the food's density, or the
  author's own weight ("1 cup (125 g) flour"); counts through portion weights and size words ("3 large eggs"); cans
  and packages through the size in the note ("1 (15 oz) can, drained", `dr`), the food's own, or a typical one; "4
  (6 oz) fillets" and "about 1 1/2 lb" in the note. Lines for the pot, not the plate: salt "for the pasta water"
  counts nothing, oil "for frying" a tenth. Lines without an amount ("salt to taste") add nothing.
- *The cache.* `Recipe.nutritionCalc` keeps the per-serving result, every line's share, and the cook's fixes, with
  `hash` (ingredients, servings, fixes, and only the cook's prices and matches that touch the recipe, so a new price
  for butter leaves recipes without butter alone) and `v`. `useNutrition` queues a stale one
  for idle time (12 recipes a slice); `cacheNutrition` stores it without touching `updatedAt` (a cache, not an edit:
  untouched sample recipes stay untouched for the first sync). It syncs and backs up with the recipe; a result from a
  newer app version is never overwritten by an older one. Shares, the showcase and a household's recipes carry it
  without the costs (`recipeSnapshot`: those are the sender's own prices), so a household's plan adds up the others'
  meals too, and a friend's saved copy keeps the fixes and is worked out again with their own prices.
- *Fixes* (`nutritionCalc.fixes`, by line key): `food` (matched by hand), `own` (typed values for the line's amount,
  scaling with it), `ai` (Claude's estimate, marked as one), `skip`. Fixes are the cook's edits, so they bump
  `updatedAt`. Personal prices (`settings.nutrition.prices`, a food id or `name:<key>`) are remembered for next time.
- *Doors.* The recipe page's card under the servings stepper (calories in a macro ring, cost "about $0.40 a cookie"
  with an *estimate* label, what the stepper's servings add up to, "I ate this"); the stats strip's kcal; the
  breakdown sheet (per serving, fiber, sugar, sodium, the day's goal, cost, every line grouped as needs a look /
  counted / not counted; a line opens its editor: price, match search, typed values, leave it out, back to automatic;
  "Estimate with AI" for unmatched lines with a key); the editor asks how many a new recipe makes when its source
  didn't say; the plan's day totals (one serving of each planned recipe); a kcal chip on recipe cards (off by
  default); the end of cook mode; Settings > Nutrition (calories, cost, card chips, daily goal, the eaten log, export,
  forget my prices); share text gets a "Per serving: about ..." line.
- *I ate this* (`log.ts`): servings and a meal (guessed from the time of day), logged with a snapshot of one serving's
  numbers under `nutrition:eaten:<slot>` (per account, like the recipes), with Undo, in backups (`eaten`), and handed
  to every bridge (`addBridge({ id, name, logged, removed })`). The comment at the top of `log.ts` maps an entry onto
  Android Health Connect's NutritionRecord; `eatenCsv` and `nutritionCsv` are the plain exports. A bridge to Igloo
  CalTally plugs in there.

