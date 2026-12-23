// Accounts + cloud sync: the main-bundle entry point. Everything Firebase is behind dynamic imports.
//
//   initCloud()   call once at startup (main.tsx)
//   useAuth       status ('disabled' | 'loading' | 'signedOut' | 'signedIn'), user, and the sign-in actions
//   useSync       sync phase/status for the UI, plus choose() for the first-sign-in question
//
// Code that needs Firestore directly (sharing, comments, messages) should `await loadCloud()` and use
// `firebase().db` plus the helpers in ./profiles, all of which load with it.
import { onIdle } from '../motion'
import { useData } from '../../store/data'
import { nav, useNav } from '../../store/nav'
import { toast } from '../../store/toast'
import { loadSession, useAuth } from './auth'
import { cloudEnabled } from './config'
import { activeAccount, cloudUserOf, initAccounts } from '../accounts/registry'
import { initWhosCooking } from './accounts'
import { useSync } from './syncStatus'

export { useAuth, type AuthStatus, type CloudUser } from './auth'
export { useSync } from './syncStatus'
export { cloudEnabled } from './config'
export { CloudError, friendlyMessage } from './errors'
export { handleProblem, isValidHandle, normalizeHandle, suggestHandle } from './handles'
export { handleAsked, markHandleAsked } from './hint'
export {
  addAccount, askRemove, closePicker, closeSignIn, closeSwitcher, openSwitcher, removeFromDevice, setWhosCooking, signInAgain,
  switchAccount, unsyncedChanges, useAccountUI, useAccounts, accountName, firstName, type SavedAccount, type SignInIntent,
} from './accounts'

/** Starts accounts. Without a Firebase config this only marks them disabled; nothing else loads. */
export function initCloud(): void {
  if (!cloudEnabled) {
    useAuth.setState({ status: 'disabled' })
    return
  }
  nudgeWhenSyncNeedsAnswer()
  // The accounts on this device (a device signed in before gets its one account here), and "Who's cooking?".
  const reg = initAccounts()
  initWhosCooking()
  const acct = activeAccount(reg)
  if (!acct || acct.expired) {
    // Nobody signed in here (or that session ended): Firebase loads only when someone signs in or switches.
    useAuth.setState({ status: 'signedOut' })
    return
  }
  // Show the account at once; resume the session (and sync) once the app has started and settled.
  useAuth.setState({ status: 'loading', user: cloudUserOf(acct) })
  const resume = () =>
    onIdle(() => {
      void loadSession().catch(() => {
        if (useAuth.getState().status === 'loading') useAuth.setState({ status: 'signedOut', user: null })
      })
    }, 1500)
  if (useData.getState().ready) resume()
  else {
    const stop = useData.subscribe((s) => {
      if (!s.ready) return
      stop()
      resume()
    })
  }
}

/**
 * The first-sync question is asked in Settings. If it comes up anywhere else (a session resumed at launch on a
 * device that hasn't joined the account yet), a toast points there.
 */
function nudgeWhenSyncNeedsAnswer() {
  useSync.subscribe((s, prev) => {
    if (s.phase !== 'choose' || prev.phase === 'choose') return
    if (useNav.getState().stack.some((x) => x.route.name === 'settings')) return
    toast(
      { text: 'Choose how this phone’s recipes sync', icon: 'info', action: { label: 'Choose', run: () => nav.push({ name: 'settings' }) } },
      8000,
    )
  })
}

/** Loads Firebase (Auth, Firestore, profiles) for features built on accounts. Rejects when accounts are off. */
export async function loadCloud() {
  await loadSession()
  const [{ firebase }, profiles] = await Promise.all([import('./firebase'), import('./profiles')])
  return { ...firebase(), profiles }
}
