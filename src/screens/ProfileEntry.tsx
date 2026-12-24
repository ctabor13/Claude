// The doors into profiles, kept small because they ship in the main bundle: the lazy routes for App's stack. The
// screens themselves (screens/Profile.tsx, ShowcaseRecipe.tsx, the send picker) load on first use, and only someone
// signed in ever opens one.
import { ArrowLeft } from 'lucide-react'
import { lazy, Suspense, useState, type ComponentType } from 'react'
import { nav } from '../store/nav'

const load = () => import('./Profile')

type ProfileProps = { uid: string }
type ShowcaseProps = { uid: string; id: string; origin?: string }
type HouseholdRecipeProps = { hid: string; id: string; origin?: string }

// If the code can't be fetched (a web build offline, or replaced by a new release), a way back instead of a crash;
// the next attempt fetches again.
let Profile = lazyProfile()
let Showcase = lazyShowcase()
let HouseholdRecipe = lazyHouseholdRecipe()
function lazyProfile() {
  return lazy<ComponentType<ProfileProps>>(() =>
    load()
      .then((m) => ({ default: m.ProfileScreen }))
      .catch(() => {
        Profile = lazyProfile()
        return { default: Waiting }
      }),
  )
}
function lazyShowcase() {
  return lazy<ComponentType<ShowcaseProps>>(() =>
    load()
      .then((m) => ({ default: m.ShowcaseRecipe }))
      .catch(() => {
        Showcase = lazyShowcase()
        return { default: Waiting }
      }),
  )
}

function lazyHouseholdRecipe() {
  return lazy<ComponentType<HouseholdRecipeProps>>(() =>
    load()
      .then((m) => ({ default: m.HouseholdRecipeScreen }))
      .catch(() => {
        HouseholdRecipe = lazyHouseholdRecipe()
        return { default: Waiting }
      }),
  )
}

/** Starts loading the profile screens' code (from the inbox and chats, where profiles are a tap away). */
export function preloadProfile() {
  void load().catch(() => {})
}

export function ProfileRoute(props: ProfileProps) {
  const [Screen] = useState(() => Profile)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

export function ShowcaseRoute(props: ShowcaseProps) {
  const [Screen] = useState(() => Showcase)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

/** Another household member's recipe that the shared plan uses (lib/cloud/household), read-only. */
export function HouseholdRecipeRoute(props: HouseholdRecipeProps) {
  const [Screen] = useState(() => HouseholdRecipe)
  return (
    <Suspense fallback={<Waiting />}>
      <Screen {...props} />
    </Suspense>
  )
}

/** While the code loads (a moment, the first time): a way back, at least. */
function Waiting() {
  return (
    <div style={{ position: 'absolute', inset: 0, padding: 'calc(var(--safe-top) + 8px) 12px 0' }}>
      <button type="button" className="icon-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
    </div>
  )
}
