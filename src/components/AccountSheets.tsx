// Account UI: the sign-in sheet (Google, email + password, create account, forgot password; also for adding another
// account to this device, or signing in again), the @handle prompt, the first-sync question (merge this phone into the
// account, or take the account's data), and avatars. The accounts on this device: components/Accounts.tsx.
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft, AtSign, Check, CircleCheck, Cloud, Eye, EyeOff, GitMerge, LoaderCircle, Lock, Mail, MailCheck, ShieldCheck,
  Smartphone, TriangleAlert, UserRound, Users,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Sheet } from './Sheet'
import { buzz } from '../lib/haptics'
import { onIdle, spring } from '../lib/motion'
import { plural } from '../lib/format'
import { toast } from '../store/toast'
import { loadSession, useAuth } from '../lib/cloud/auth'
import { useSync } from '../lib/cloud/syncStatus'
import { friendlyMessage } from '../lib/cloud/errors'
import { handleProblem, isValidHandle, normalizeHandle, suggestHandle } from '../lib/cloud/handles'
import { accountName, useAccounts, type SignInIntent } from '../lib/cloud/accounts'
import './AccountSheets.css'

type Mode = 'signin' | 'signup' | 'reset'

const TITLES: Record<Mode, string> = { signin: 'Sign in', signup: 'Create your account', reset: 'Reset your password' }
const SIGNIN_TITLES: Record<SignInIntent['kind'], string> = { signin: 'Sign in', add: 'Add an account', again: 'Sign in again' }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

/**
 * Signing in. Every sign-in adds the account to this device: `intent` says whether it is the first ('signin'), another
 * one beside those already here ('add'), or one whose session here ended ('again', its email filled in).
 */
export function SignInSheet({ open, onClose, intent }: { open: boolean; onClose: () => void; intent?: SignInIntent | null }) {
  const [mode, setMode] = useState<Mode>('signin')
  // Each opening starts on "Sign in"; the intent stays put while the sheet slides away.
  const [wasOpen, setWasOpen] = useState(open)
  const [kept, setKept] = useState<SignInIntent | null>(intent ?? null)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setMode('signin')
  }
  if (open && intent && intent !== kept) setKept(intent)
  const shown = open ? (intent ?? null) : kept
  useEffect(() => {
    if (!open) return
    // Warm up Firebase while the sheet settles, so the first tap doesn't wait for it.
    return onIdle(() => void loadSession().catch(() => {}), 600)
  }, [open])
  return (
    <Sheet open={open} onClose={onClose} title={mode === 'signin' ? SIGNIN_TITLES[shown?.kind ?? 'signin'] : TITLES[mode]}>
      <SignInBody mode={mode} setMode={setMode} onDone={onClose} intent={shown} />
    </Sheet>
  )
}

function SignInBody({ mode, setMode, onDone, intent }: { mode: Mode; setMode: (m: Mode) => void; onDone: () => void; intent: SignInIntent | null }) {
  const kind = intent?.kind ?? 'signin'
  const again = useAccounts((r) => (intent?.uid ? (r.accounts.find((a) => a.uid === intent.uid) ?? null) : null))
  const [name, setName] = useState('')
  const [email, setEmail] = useState(intent?.email ?? '')
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState<null | 'google' | 'email'>(null)
  const [error, setError] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const switchTo = (m: Mode) => {
    buzz('selection')
    setError(null)
    setSentTo(null)
    setMode(m)
  }

  const fail = (err: unknown) => {
    const msg = friendlyMessage(err)
    if (!msg) return
    buzz('error')
    setError(msg)
  }

  const google = async () => {
    if (busy) return
    buzz('light')
    setError(null)
    setBusy('google')
    try {
      await useAuth.getState().signInWithGoogle()
      buzz('success')
      signedInToast(kind)
      onDone()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(null)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const addr = email.trim()
    if (!EMAIL_RE.test(addr)) return fail({ code: 'auth/invalid-email' })
    if (mode !== 'reset' && !password) return fail({ code: 'auth/missing-password' })
    if (mode === 'signup' && password.length < 6) return fail({ code: 'auth/weak-password' })
    buzz('light')
    setError(null)
    setBusy('email')
    try {
      const auth = useAuth.getState()
      if (mode === 'reset') {
        await auth.resetPassword(addr)
        buzz('success')
        setSentTo(addr)
        return
      }
      if (mode === 'signup') await auth.signUpWithEmail(addr, password, name)
      else await auth.signInWithEmail(addr, password)
      buzz('success')
      if (mode === 'signup' && kind === 'signin') toast({ text: 'Account created. Your recipes will sync.', icon: 'check' })
      else signedInToast(kind)
      onDone()
    } catch (err) {
      fail(err)
    } finally {
      setBusy(null)
    }
  }

  if (mode === 'reset' && sentTo) {
    return (
      <div className="acct-pane">
        <motion.div className="acct-sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
          <motion.span className="acct-sent-icon" initial={{ scale: 0.4, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={spring.pop}>
            <MailCheck size={26} />
          </motion.span>
          <b>Check your email</b>
          <p>
            If there’s an account for <span className="acct-strong">{sentTo}</span>, a link to choose a new password is on its way. It can take a
            minute, and sometimes lands in spam.
          </p>
        </motion.div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => switchTo('signin')}>
          <ArrowLeft size={18} /> Back to sign in
        </button>
      </div>
    )
  }

  return (
    <div className="acct-pane">
      {mode === 'reset' ? (
        <p className="acct-lead">Enter the email you signed up with and we’ll send you a link to choose a new password.</p>
      ) : (
        <>
          <p className="acct-lead">
            {kind === 'again' && mode === 'signin'
              ? `${again ? accountName(again) : 'This account'} was signed out on this device. Sign in again to pick up where you left off; the recipes here are kept.`
              : kind === 'add'
                ? 'Add another account to this device. After this, switching between accounts takes one tap, with no signing in again.'
                : mode === 'signup'
                  ? 'One account keeps your recipes, cookbooks, meal plan and shopping list in step on every device.'
                  : 'Sync your recipes, cookbooks, meal plan and shopping list across your devices.'}
          </p>
          {kind === 'add' && (
            <p className="acct-trust">
              <Users size={16} />
              <span>Anyone using this device can switch to these accounts. Remove an account in Settings to sign it out here.</span>
            </p>
          )}
          <motion.button type="button" className="acct-google" whileTap={{ scale: 0.97 }} transition={spring.press} onClick={() => void google()} disabled={!!busy}>
            {busy === 'google' ? <Spinner /> : <GoogleMark />}
            Continue with Google
          </motion.button>
          <div className="acct-or" role="separator">
            <span>or with email</span>
          </div>
        </>
      )}

      <form className="acct-form" onSubmit={(e) => void submit(e)} noValidate>
        <AnimatePresence initial={false}>
          {mode === 'signup' && (
            <motion.div key="name" className="acct-collapse" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.settle}>
              <label className="field acct-field">
                <UserRound size={18} />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" autoComplete="name" enterKeyHint="next" aria-label="Your name" />
              </label>
            </motion.div>
          )}
        </AnimatePresence>
        <label className="field acct-field">
          <Mail size={18} />
          <input
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setError(null)
            }}
            type="email"
            inputMode="email"
            placeholder="Email"
            autoComplete="email"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint={mode === 'reset' ? 'send' : 'next'}
            aria-label="Email"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && mode !== 'reset') {
                e.preventDefault()
                passwordRef.current?.focus()
              }
            }}
          />
        </label>
        {mode !== 'reset' && (
          <label className="field acct-field">
            <Lock size={18} />
            <input
              ref={passwordRef}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setError(null)
              }}
              type={shown ? 'text' : 'password'}
              placeholder={mode === 'signup' ? 'Password (6+ characters)' : 'Password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              aria-label="Password"
            />
            <button type="button" className="icon-btn acct-eye" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Hide password' : 'Show password'}>
              {shown ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </label>
        )}

        <AnimatePresence initial={false}>
          {error && (
            <motion.p key={error} className="acct-error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.settle}>
              <TriangleAlert size={16} />
              <span>{error}</span>
            </motion.p>
          )}
        </AnimatePresence>

        <button type="submit" className="btn btn-primary btn-block acct-submit" disabled={!!busy}>
          {busy === 'email' && <Spinner />}
          {mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
        </button>
      </form>

      {mode === 'signin' && (
        <button type="button" className="acct-link acct-forgot" onClick={() => switchTo('reset')}>
          Forgot your password?
        </button>
      )}
      <p className="acct-switch">
        {mode === 'signin' ? (
          <>
            New to Igloo Eats?{' '}
            <button type="button" className="acct-link" onClick={() => switchTo('signup')}>
              Create an account
            </button>
          </>
        ) : (
          <>
            {mode === 'signup' ? 'Already have an account?' : 'Remembered it?'}{' '}
            <button type="button" className="acct-link" onClick={() => switchTo('signin')}>
              Sign in
            </button>
          </>
        )}
      </p>
      <p className="acct-fine">
        <ShieldCheck size={15} />
        <span>Your recipes stay on this phone too, and keep working offline. Your Anthropic key never leaves it.</span>
      </p>
    </div>
  )
}

/** After signing in: a new account's arrival is announced by the switch itself (components/Accounts SwitchCurtain). */
function signedInToast(kind: SignInIntent['kind']) {
  if (kind === 'add') return
  toast({ text: kind === 'again' ? 'Signed in again. Your recipes will sync.' : 'Signed in. Your recipes will sync.', icon: 'check' })
}

// ---------------------------------------------------------------------------
// @handle
// ---------------------------------------------------------------------------

type Availability = 'idle' | 'checking' | 'free' | 'mine' | 'taken' | 'unknown'

export function HandleSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Pick your handle">
      <HandleBody onDone={onClose} />
    </Sheet>
  )
}

function HandleBody({ onDone }: { onDone: () => void }) {
  const user = useAuth((s) => s.user)
  const [text, setText] = useState(() => user?.handle ?? suggestHandle(user?.displayName, user?.email))
  const [checked, setChecked] = useState<{ handle: string; result: Exclude<Availability, 'idle' | 'checking'> } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const handle = normalizeHandle(text)
  const problem = handleProblem(handle)
  const valid = isValidHandle(handle)
  const avail: Availability = !valid
    ? 'idle'
    : handle === user?.handle
      ? 'mine'
      : checked?.handle === handle
        ? checked.result
        : 'checking'

  // Ask whether it's free once typing pauses.
  useEffect(() => {
    if (!valid || handle === user?.handle) return
    let live = true
    const t = setTimeout(() => {
      useAuth
        .getState()
        .checkHandle(handle)
        .then((result) => live && setChecked({ handle, result }))
        .catch(() => live && setChecked({ handle, result: 'unknown' }))
    }, 350)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [handle, valid, user?.handle])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !valid || avail === 'taken') return
    if (handle === user?.handle) return onDone()
    buzz('light')
    setBusy(true)
    setError(null)
    try {
      await useAuth.getState().setHandle(handle)
      buzz('success')
      toast({ text: `You’re @${handle}`, icon: 'check' })
      onDone()
    } catch (err) {
      buzz('error')
      if ((err as { code?: string }).code === 'cloud/handle-taken') setChecked({ handle, result: 'taken' })
      setError(friendlyMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const hint = problem
    ? problem
    : avail === 'checking'
      ? 'Checking…'
      : avail === 'taken'
        ? `@${handle} is taken. Try another.`
        : avail === 'free'
          ? `@${handle} is yours to take`
          : avail === 'mine'
            ? 'That’s your handle'
            : '3 to 20 characters: lowercase letters, numbers, _ and .'
  const tone = problem || avail === 'taken' ? 'bad' : avail === 'free' || avail === 'mine' ? 'good' : ''

  return (
    <form className="acct-pane" onSubmit={(e) => void save(e)} noValidate>
      <p className="acct-lead">This is how friends will find you on Igloo Eats. You can change it later in Settings.</p>
      <label className={`field acct-field acct-handle ${tone}`}>
        <AtSign size={18} />
        <input
          value={text}
          onChange={(e) => {
            setText(normalizeHandle(e.target.value))
            setError(null)
          }}
          placeholder="yourname"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          spellCheck={false}
          maxLength={24}
          enterKeyHint="done"
          aria-label="Handle"
          aria-invalid={tone === 'bad'}
        />
        <span className="acct-handle-state" aria-hidden>
          {avail === 'checking' ? <Spinner size={17} /> : tone === 'good' ? (
            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.pop} style={{ display: 'grid' }}>
              <CircleCheck size={18} />
            </motion.span>
          ) : null}
        </span>
      </label>
      <p className={`acct-hint ${tone}`} aria-live="polite">
        {hint}
      </p>
      {error && avail !== 'taken' && (
        <p className="acct-error" role="alert">
          <TriangleAlert size={16} />
          <span>{error}</span>
        </p>
      )}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy || !valid || avail === 'taken' || avail === 'checking'}>
        {busy ? <Spinner /> : <Check size={18} />} Save handle
      </button>
      <button type="button" className="btn btn-ghost btn-block" onClick={onDone}>
        Not now
      </button>
    </form>
  )
}

// ---------------------------------------------------------------------------
// First sync on this device: merge, or take the account's data
// ---------------------------------------------------------------------------

export function JoinSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const join = useSync((s) => s.join)
  const title = join?.samplesOnly && join.accountEmpty ? 'Start with the sample recipes?' : 'Add this phone’s recipes?'
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <JoinBody onDone={onClose} />
    </Sheet>
  )
}

function JoinBody({ onDone }: { onDone: () => void }) {
  const join = useSync((s) => s.join)
  const choose = useSync((s) => s.choose)
  const [busy, setBusy] = useState<null | 'merge' | 'account'>(null)
  if (!join) return null

  const pick = async (mode: 'merge' | 'account') => {
    if (busy) return
    setBusy(mode)
    try {
      await choose(mode)
      buzz('success')
      toast({ text: mode === 'merge' ? 'Adding this phone’s recipes to your account' : 'Switched to your account’s recipes', icon: 'check' })
      onDone()
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t set up sync. Try again.', icon: 'info' })
    } finally {
      setBusy(null)
    }
  }

  const { account, phone, fresh } = join
  const samples = join.samplesOnly && join.accountEmpty
  const freshParts = [
    fresh.recipes && plural(fresh.recipes, 'recipe'),
    fresh.cookbooks && plural(fresh.cookbooks, 'cookbook'),
    fresh.plan && plural(fresh.plan, 'planned meal'),
    fresh.groceries && plural(fresh.groceries, 'list item'),
  ].filter(Boolean) as string[]
  const freshText = freshParts.length ? joinList(freshParts) : 'nothing new'

  return (
    <div className="acct-pane">
      {samples ? (
        <p className="acct-lead">Your account is empty, and this phone only has the sample recipes Igloo Eats comes with.</p>
      ) : (
        <>
          <p className="acct-lead">
            This phone has {freshText} that {fresh.recipes + fresh.cookbooks + fresh.plan + fresh.groceries === 1 ? 'isn’t' : 'aren’t'} in your account yet.
          </p>
          <div className="acct-join-stats">
            <JoinStat icon={<Cloud size={16} />} n={account.recipes} label={account.recipes === 1 ? 'recipe in your account' : 'recipes in your account'} />
            <JoinStat icon={<Smartphone size={16} />} n={phone.recipes} label={phone.recipes === 1 ? 'recipe on this phone' : 'recipes on this phone'} />
          </div>
        </>
      )}
      <Choice
        primary
        icon={busy === 'merge' ? <Spinner size={20} /> : <GitMerge size={20} />}
        title={samples ? 'Keep the samples' : 'Add them to my account'}
        sub={
          samples
            ? `Adds the ${plural(phone.recipes, 'sample recipe')} to your account, so they’re on all your devices.`
            : 'Your account gets this phone’s recipes, cookbooks, meal plan and list. Nothing is removed, and the newer copy of a recipe wins.'
        }
        disabled={!!busy}
        onClick={() => void pick('merge')}
      />
      <Choice
        danger
        icon={busy === 'account' ? <Spinner size={20} /> : <Cloud size={20} />}
        title={samples ? 'Start with an empty account' : join.accountEmpty ? 'Keep my account empty' : 'Use my account’s recipes'}
        sub={
          samples
            ? 'Removes the samples from this phone. You can bring them back any time in Settings.'
            : `This phone switches to ${join.accountEmpty ? 'your empty account' : `your account’s ${plural(account.recipes, 'recipe')}`}. What’s only on this phone (${freshText}) is removed from it.`
        }
        disabled={!!busy}
        onClick={() => void pick('account')}
      />
      <button type="button" className="btn btn-ghost btn-block" onClick={onDone} disabled={!!busy}>
        Decide later
      </button>
      <p className="acct-fine center">Sync waits until you choose. Everything on this phone stays as it is until then.</p>
    </div>
  )
}

function joinList(parts: string[]) {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function JoinStat({ icon, n, label }: { icon: ReactNode; n: number; label: string }) {
  return (
    <div className="acct-join-stat">
      <span className="acct-join-icon">{icon}</span>
      <b>{n}</b>
      <span>{label}</span>
    </div>
  )
}

function Choice({ icon, title, sub, onClick, primary, danger, disabled }: { icon: ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      className={`acct-choice ${primary ? 'primary' : ''} ${danger ? 'danger' : ''}`}
      whileTap={{ scale: 0.97 }}
      transition={spring.press}
      disabled={disabled}
      onClick={() => {
        buzz('medium')
        onClick()
      }}
    >
      <span className="acct-choice-icon">{icon}</span>
      <span className="acct-choice-text">
        <b>{title}</b>
        <span>{sub}</span>
      </span>
    </motion.button>
  )
}

// ---------------------------------------------------------------------------
// Bits
// ---------------------------------------------------------------------------

/** Profile photo, or initials on a violet glass disc. */
export function Avatar({ name, photo, size = 48 }: { name?: string | null; photo?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  const initials =
    (name ?? '')
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  return (
    <span className="acct-avatar holo-ring" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {photo && !failed ? (
        <img src={photo} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <span className="acct-initials">{initials}</span>
      )}
    </span>
  )
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <motion.span style={{ display: 'grid' }} animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.8, ease: 'linear' }}>
      <LoaderCircle size={size} />
    </motion.span>
  )
}

/** Google's "G" (their sign-in branding asks for the mark as is). */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
