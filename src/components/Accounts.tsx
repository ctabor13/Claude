// The accounts on this device (lib/cloud/accounts): the switcher sheet, "Who's cooking?", the curtain that covers a
// switch ("Switched to Karen"), the "Remove from this device" question, and the avatar button in the Library header.
// AccountsHost (mounted once in App) holds the overlays, so any screen can open them.
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronRight, Smartphone, Trash2, UserPlus, Users } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import { OnDemand, Sheet, overlayRoot } from './Sheet'
import { Avatar, SignInSheet } from './AccountSheets'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import { plural } from '../lib/format'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { useAuth } from '../lib/cloud/auth'
import {
  accountName, addAccount, closePicker, closeSignIn, closeSwitcher, firstName, openSwitcher, removeFromDevice, switchAccount,
  unsyncedChanges, useAccountUI, useAccounts, type SavedAccount,
} from '../lib/cloud/accounts'
import './Accounts.css'

/** The overlays for accounts: mounted once, in App. Nothing at all in a build without accounts. */
export function AccountsHost() {
  const status = useAuth((s) => s.status)
  const switcher = useAccountUI((s) => s.switcher)
  const signIn = useAccountUI((s) => s.signIn)
  const remove = useAccountUI((s) => s.remove)
  if (status === 'disabled') return null
  return (
    <>
      <OnDemand open={switcher}>
        <SwitcherSheet open={switcher} onClose={closeSwitcher} />
      </OnDemand>
      <OnDemand open={!!signIn}>
        <SignInSheet open={!!signIn} intent={signIn} onClose={closeSignIn} />
      </OnDemand>
      <OnDemand open={!!remove}>
        <RemoveSheet uid={remove} onClose={() => useAccountUI.setState({ remove: null })} />
      </OnDemand>
      <WhosCooking />
      <SwitchCurtain />
    </>
  )
}

// ---------------------------------------------------------------------------
// The avatar in the header: who's cooking now; a tap opens the switcher
// ---------------------------------------------------------------------------

export function AccountButton({ className = '' }: { className?: string }) {
  const status = useAuth((s) => s.status)
  const user = useAuth((s) => s.user)
  const accounts = useAccounts((r) => r.accounts)
  const active = useAccounts((r) => r.accounts.find((a) => a.uid === r.active) ?? null)
  if (status === 'disabled' || !accounts.length) return null
  const who = user ?? active
  const label = who ? `${accountName(who)}. Switch account` : 'Not signed in. Switch account'
  return (
    <button
      type="button"
      className={`icon-btn sw-me ${className}`}
      aria-label={label}
      onClick={() => {
        buzz('light')
        openSwitcher()
      }}
    >
      {who ? (
        <Avatar name={who.displayName || who.email} photo={who.photoURL} size={32} />
      ) : (
        <span className="sw-me-device">
          <Smartphone size={17} />
        </span>
      )}
      {accounts.length > 1 && <span className="sw-me-count" aria-hidden>{accounts.length}</span>}
    </button>
  )
}

// ---------------------------------------------------------------------------
// The switcher sheet
// ---------------------------------------------------------------------------

function SwitcherSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const accounts = useAccounts((r) => r.accounts)
  const active = useAccounts((r) => r.active)
  return (
    <Sheet open={open} onClose={onClose} title="Switch account">
      <div className="sw-pane">
        <div className="sw-list" role="list">
          {active === null && (
            <div className="sw-row on" role="listitem" aria-current="true">
              <span className="sw-device">
                <Smartphone size={20} />
              </span>
              <span className="sw-row-text">
                <b>Not signed in</b>
                <span>This device’s own recipes</span>
              </span>
              <span className="sw-check" aria-hidden>
                <Check size={15} strokeWidth={3} />
              </span>
            </div>
          )}
          {accounts.map((a) => (
            <AccountRow key={a.uid} a={a} current={a.uid === active} onPick={() => void switchAccount(a.uid)} />
          ))}
        </div>
        <button
          type="button"
          className="sw-add press"
          onClick={() => {
            buzz('light')
            addAccount()
          }}
        >
          <span className="sw-add-icon">
            <UserPlus size={19} />
          </span>
          Add another account
        </button>
        <p className="sw-trust">
          <Users size={15} />
          <span>Anyone using this device can switch to these accounts.</span>
        </p>
        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={() => {
            onClose()
            if (!useNav.getState().stack.some((x) => x.route.name === 'settings')) nav.push({ name: 'settings' })
          }}
        >
          Manage accounts
        </button>
      </div>
    </Sheet>
  )
}

export function AccountRow({ a, current, onPick }: { a: SavedAccount; current: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="listitem"
      className={`sw-row press ${current ? 'on' : ''}`}
      aria-current={current ? 'true' : undefined}
      onClick={() => {
        buzz('selection')
        onPick()
      }}
    >
      <Avatar name={a.displayName || a.email} photo={a.photoURL} size={46} />
      <span className="sw-row-text">
        <b>{accountName(a)}</b>
        <span className={a.expired ? 'warn' : ''}>{a.expired ? 'Signed out here. Tap to sign in again' : (a.email ?? (a.handle ? '@' + a.handle : ''))}</span>
      </span>
      {current ? (
        <span className="sw-check" aria-label="Showing now">
          <Check size={15} strokeWidth={3} />
        </span>
      ) : (
        <ChevronRight size={18} className="sw-chev" aria-hidden />
      )}
    </button>
  )
}

// ---------------------------------------------------------------------------
// "Who's cooking?": big avatar tiles when the app opens (Settings > Accounts on this device)
// ---------------------------------------------------------------------------

function WhosCooking() {
  const open = useAccountUI((s) => s.picker)
  const ready = useData((s) => s.ready)
  const accounts = useAccounts((r) => r.accounts)
  const active = useAccounts((r) => r.active)
  const reduce = useReduceMotion()
  const wide = useWide()
  const shown = open && ready && accounts.length > 1
  useBackHandler(shown, closePicker)
  return createPortal(
    <AnimatePresence>
      {shown && (
        <motion.div
          key="picker"
          className="sw-picker"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sw-picker-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0.12 : 0.28 }}
        >
          <div className="sw-picker-inner">
            <motion.h1
              id="sw-picker-title"
              className="display sw-picker-title"
              initial={reduce ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring.settle}
            >
              Who’s cooking?
            </motion.h1>
            <div className="sw-tiles">
              {accounts.map((a, i) => (
                <motion.button
                  key={a.uid}
                  type="button"
                  className={`sw-tile ${a.uid === active ? 'on' : ''}`}
                  initial={reduce ? false : { opacity: 0, y: 22, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...spring.settle, delay: reduce ? 0 : 0.06 + i * 0.06 }}
                  whileTap={reduce ? undefined : { scale: 0.95 }}
                  onClick={() => {
                    buzz('medium')
                    if (a.uid === active && !a.expired) closePicker()
                    else void switchAccount(a.uid)
                  }}
                >
                  <span className="sw-tile-face">
                    <span className="sw-halo" aria-hidden />
                    <Avatar name={a.displayName || a.email} photo={a.photoURL} size={wide ? 148 : 104} />
                  </span>
                  <b>{firstName(a)}</b>
                  {a.expired && <span className="sw-tile-note">Sign in again</span>}
                </motion.button>
              ))}
            </div>
            <motion.button
              type="button"
              className="sw-picker-add"
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: reduce ? 0 : 0.3 }}
              onClick={() => {
                buzz('light')
                addAccount()
              }}
            >
              <UserPlus size={17} /> Add someone
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    overlayRoot(),
  )
}

// ---------------------------------------------------------------------------
// The curtain: a brief cross-fade with the new person's avatar while their recipes come in
// ---------------------------------------------------------------------------

function SwitchCurtain() {
  const c = useAccountUI((s) => s.curtain)
  const reduce = useReduceMotion()
  const wide = useWide()
  const name = c?.to ? firstName(c.to) : null
  const text = c?.stage === 'done' ? (name ? `Switched to ${name}` : 'Not signed in') : name ? `Switching to ${name}` : 'One moment'
  return createPortal(
    <AnimatePresence>
      {c && (
        <motion.div
          key="curtain"
          className="sw-curtain"
          role="status"
          aria-live="polite"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: reduce ? 0.08 : 0.24 } }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.16 : 0.42 } }}
        >
          <motion.div
            className="sw-curtain-card"
            initial={reduce ? false : { scale: 0.82, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={reduce ? undefined : { scale: 1.06, opacity: 0, transition: { duration: 0.32 } }}
            transition={spring.pop}
          >
            <span className="sw-curtain-face">
              <span className="sw-halo" aria-hidden />
              {c.to ? (
                <Avatar name={c.to.displayName || c.to.email} photo={c.to.photoURL} size={wide ? 132 : 108} />
              ) : (
                <span className="sw-device big">
                  <Smartphone size={40} />
                </span>
              )}
              <AnimatePresence>
                {c.stage === 'done' && (
                  <motion.span
                    key="tick"
                    className="sw-curtain-tick"
                    initial={reduce ? { opacity: 0 } : { scale: 0, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={spring.pop}
                  >
                    <Check size={18} strokeWidth={3.2} />
                  </motion.span>
                )}
              </AnimatePresence>
            </span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={text}
                className="display sw-curtain-text"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: 0.16 }}
              >
                {text}
              </motion.p>
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    overlayRoot(),
  )
}

// ---------------------------------------------------------------------------
// "Remove from this device"
// ---------------------------------------------------------------------------

function RemoveSheet({ uid, onClose }: { uid: string | null; onClose: () => void }) {
  // The account stays in view while the sheet slides away.
  const [kept, setKept] = useState(uid)
  if (uid && uid !== kept) setKept(uid)
  const acct = useAccounts((r) => r.accounts.find((a) => a.uid === kept) ?? null)
  const mine = useAccounts((r) => r.active === kept)
  const [unsynced, setUnsynced] = useState(0)
  useEffect(() => {
    if (!uid) return
    let live = true
    void unsyncedChanges(uid).then((n) => live && setUnsynced(n))
    return () => {
      live = false
    }
  }, [uid])
  const name = accountName(acct)
  return (
    <Sheet open={!!uid} onClose={onClose} title={mine ? 'Remove your account from this device?' : `Remove ${name} from this device?`}>
      <div className="sw-pane">
        {acct && (
          <div className="sw-row static">
            <Avatar name={acct.displayName || acct.email} photo={acct.photoURL} size={46} />
            <span className="sw-row-text">
              <b>{name}</b>
              <span>{acct.email}</span>
            </span>
          </div>
        )}
        <p className="sw-body">
          {mine
            ? 'You’re signed out here, and your recipes, cookbooks, meal plan and list are deleted from this device. They stay in your account and on your other devices.'
            : `${name} is signed out here, and ${name}’s recipes, cookbooks, meal plan and list are deleted from this device. They stay in the account and on its other devices.`}
        </p>
        {unsynced > 0 && (
          <p className="sw-warn" role="alert">
            {plural(unsynced, 'change')} made on this device {unsynced === 1 ? 'hasn’t' : 'haven’t'} reached the account yet and
            would be lost. Switch to it while online first to send {unsynced === 1 ? 'it' : 'them'}.
          </p>
        )}
        <motion.button
          type="button"
          className="btn btn-block sw-danger"
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            buzz('warning')
            if (kept) void removeFromDevice(kept)
          }}
        >
          <Trash2 size={18} /> Remove from this device
        </motion.button>
        <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  )
}
