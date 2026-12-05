# Igloo Eats: architecture and conventions

Igloo Eats is a mobile-first recipe app: a React 19 + Vite + TypeScript single-page app that ships three ways:
a PWA (installable on Android from the browser), an Android APK (Capacitor wrapper, built by GitHub Actions),
and a preview build that runs inside a sandboxed iframe. It works fully offline; all data lives on the device.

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
  lib/dates.ts          local "YYYY-MM-DD" keys, week helpers, Intl formatting
  lib/format.ts         minutesLabel, shortMinutes, totalMinutes, hostname, plural
  lib/search.ts         searchRecipes, sortRecipes
  components/           shared UI (Sheet, StackScreen, RecipeCard, RecipeImage, HeartButton, Stars, TabBar, ...)
  screens/              one file (+ .css) per screen
  data/                 bundled sample recipes (seed.ts) + illustrated covers (covers.ts, assets/covers/*.svg)
```

## Navigation

- Four tabs (`recipes`, `cookbooks`, `plan`, `groceries`) stay mounted once visited. Each tab's root element is
  `<div className="tab-scroll scroll-y" data-tab-scroll="<tab>">` so tapping the active tab scrolls it to top.
- Pushed screens: `nav.push({ name: 'recipe' | 'cook' | 'edit' | 'collection' | 'settings', ... })`, `nav.pop()`.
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
