// People in the social features: avatars, rows, finding someone by @handle, picking people to send to, and the
// gentle prompt shown when nobody is signed in.
import { AnimatePresence, motion } from 'motion/react'
import { AtSign, MessageCircle, Search, UserRound, UserX } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Avatar, Spinner } from '../AccountSheets'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { nav } from '../../store/nav'
import { friendlyMessage, handleProblem, isValidHandle, normalizeHandle, useAuth } from '../../lib/cloud'
import { displayName, need, recentPeople, social, useSocial, type Profile } from '../../lib/cloud/social'
import './social.css'

/** A person's profile, loaded on first use. undefined while loading, null if there's no such person. */
export function usePerson(uid: string | null | undefined): Profile | null | undefined {
  const p = useSocial((s) => (uid ? s.people[uid] : undefined))
  useEffect(() => {
    if (uid) void need([uid])
  }, [uid])
  return p
}

// Avatars without a photo get a hue of their own (from the holographic palette), so people tell each other apart.
const HUES = [0, -48, 52, 150, -105, 96]
function hueOf(uid: string): number {
  let h = 0
  for (let i = 0; i < uid.length; i++) h = (h * 31 + uid.charCodeAt(i)) | 0
  return HUES[Math.abs(h) % HUES.length]
}

export function PersonAvatar({ uid, size = 44, person }: { uid: string; size?: number; person?: Profile | null }) {
  const loaded = usePerson(person === undefined ? uid : null)
  const p = person === undefined ? loaded : person
  const hue = p?.photoURL ? 0 : hueOf(uid)
  return (
    <span className="so-avatar" style={hue ? { filter: `hue-rotate(${hue}deg)` } : undefined}>
      <Avatar name={p ? displayName(p, '') : ''} photo={p?.photoURL} size={size} />
    </span>
  )
}

/** Overlapping little avatars: who can see something. */
export function AvatarStack({ uids, size = 26, max = 4 }: { uids: string[]; size?: number; max?: number }) {
  return (
    <span className="so-stack" aria-hidden>
      {uids.slice(0, max).map((u, i) => (
        <span key={u} className="so-stack-item" style={{ zIndex: max - i }}>
          <PersonAvatar uid={u} size={size} />
        </span>
      ))}
    </span>
  )
}

/** Name and @handle of someone, with their avatar, and whatever goes on the right. */
export function PersonRow({ uid, person, sub, right, onClick, selected, className = '' }: {
  uid: string
  person?: Profile | null
  sub?: ReactNode
  right?: ReactNode
  onClick?: () => void
  selected?: boolean
  className?: string
}) {
  const loaded = usePerson(person === undefined ? uid : null)
  const p = person === undefined ? loaded : person
  const body = (
    <>
      <PersonAvatar uid={uid} person={p ?? null} size={44} />
      <span className="so-row-text">
        <b>{p === undefined ? ' ' : displayName(p)}</b>
        <span>{sub ?? (p?.handle ? '@' + p.handle : p === null ? 'Not found' : ' ')}</span>
      </span>
      {right}
    </>
  )
  if (!onClick) return <div className={`so-row ${className}`}>{body}</div>
  return (
    <button type="button" className={`so-row so-tap press ${selected ? 'sel' : ''} ${className}`} onClick={onClick} aria-pressed={selected}>
      {body}
    </button>
  )
}

/** A round tick for multi-select rows; draws itself when chosen. */
export function Tick({ on }: { on: boolean }) {
  return (
    <span className={`so-tick ${on ? 'on' : ''}`} aria-hidden>
      <svg viewBox="0 0 24 24" width="14" height="14">
        <path d="M5 12.5l4.2 4.2L19 7" pathLength={1} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}

type Lookup =
  | { state: 'idle' }
  | { state: 'invalid'; message: string }
  | { state: 'checking'; handle: string }
  | { state: 'found'; person: Profile }
  | { state: 'none'; handle: string }
  | { state: 'self' }
  | { state: 'error'; message: string }

/** Looks up an exact @handle as it's typed (after a short pause). */
export function useLookup(text: string): Lookup {
  const myHandle = useAuth((s) => s.user?.handle ?? null)
  const handle = normalizeHandle(text)
  const [result, setResult] = useState<{ handle: string; lookup: Lookup } | null>(null)
  const valid = isValidHandle(handle)
  useEffect(() => {
    if (!valid || handle === myHandle) return
    let live = true
    const t = setTimeout(() => {
      social
        .findByHandle(handle)
        .then((p) => live && setResult({ handle, lookup: p ? { state: 'found', person: p } : { state: 'none', handle } }))
        .catch((err: unknown) => live && setResult({ handle, lookup: { state: 'error', message: friendlyMessage(err) ?? 'Couldn’t look that up.' } }))
    }, 320)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [handle, valid, myHandle])
  if (!handle) return { state: 'idle' }
  if (!valid) return { state: 'invalid', message: handleProblem(handle) ?? 'That isn’t a handle' }
  if (handle === myHandle) return { state: 'self' }
  if (result?.handle === handle) return result.lookup
  return { state: 'checking', handle }
}

/**
 * Find people by @handle, plus the people you talk with. Multi-select (`selected` + `onToggle`) for sending a recipe,
 * or one tap (`onPick`) to start a chat.
 */
export function PeoplePicker({ selected, onToggle, onPick, autoFocus }: {
  selected?: string[]
  onToggle?: (uid: string) => void
  onPick?: (uid: string) => void
  autoFocus?: boolean
}) {
  const [text, setText] = useState('')
  const look = useLookup(text)
  const blocked = useSocial((s) => s.blocked)
  const chats = useSocial((s) => s.chats)
  const shares = useSocial((s) => s.shares)
  const recent = useMemo(() => recentPeople({ chats, shares, blocked }).slice(0, 12), [chats, shares, blocked])
  // People found by handle stay listed once picked, even after the search is cleared.
  const [found, setFound] = useState<string[]>([])
  const listed = useMemo(() => [...found.filter((u) => !recent.includes(u)), ...recent], [found, recent])
  const sel = new Set(selected ?? [])

  const choose = (uid: string) => {
    buzz('selection')
    if (onPick) return onPick(uid)
    onToggle?.(uid)
  }
  const pickFound = (p: Profile) => {
    if (!found.includes(p.uid)) setFound((f) => [p.uid, ...f])
    if (onPick) return choose(p.uid)
    if (!sel.has(p.uid)) choose(p.uid)
    setText('')
  }

  return (
    <div className="so-picker">
      <label className="field so-find">
        <AtSign size={19} strokeWidth={2.4} />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Find a friend by @handle"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          aria-label="Friend’s handle"
          autoFocus={autoFocus}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && look.state === 'found') pickFound(look.person)
          }}
        />
        {look.state === 'checking' && <Spinner size={17} />}
      </label>

      <AnimatePresence initial={false} mode="popLayout">
        {look.state !== 'idle' && (
          <motion.div
            key={look.state === 'found' ? 'found-' + look.person.uid : look.state}
            className="so-lookup"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={spring.settle}
          >
            {look.state === 'found' ? (
              <PersonRow
                uid={look.person.uid}
                person={look.person}
                onClick={() => pickFound(look.person)}
                selected={sel.has(look.person.uid)}
                right={onPick ? <MessageCircle size={20} className="so-row-icon" /> : <Tick on={sel.has(look.person.uid)} />}
              />
            ) : (
              <p className={`so-hint ${look.state === 'error' || look.state === 'none' ? 'warn' : ''}`}>
                {look.state === 'checking' && <><Search size={15} /> Looking for @{look.handle}…</>}
                {look.state === 'invalid' && <>{look.message}</>}
                {look.state === 'none' && <><UserX size={15} /> No one has the handle @{look.handle}</>}
                {look.state === 'self' && <><UserRound size={15} /> That’s you</>}
                {look.state === 'error' && <>{look.message}</>}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {listed.length > 0 ? (
        <>
          <p className="so-label">{found.length ? 'People' : 'Recent'}</p>
          <div className="so-list">
            {listed.map((u) => (
              <PersonRow
                key={u}
                uid={u}
                onClick={() => choose(u)}
                selected={sel.has(u)}
                right={onPick ? <MessageCircle size={20} className="so-row-icon" /> : <Tick on={sel.has(u)} />}
              />
            ))}
          </div>
        </>
      ) : (
        look.state === 'idle' && (
          <p className="so-empty-hint">
            Type a friend’s @handle. They’ll find it in <b>Settings</b>, under their name.
          </p>
        )
      )}
    </div>
  )
}

/** Shown instead of the social features when nobody is signed in. */
export function SignInPrompt({ onGo, children }: { onGo?: () => void; children?: ReactNode }) {
  return (
    <div className="empty so-signin">
      <div className="art">
        <MessageCircle size={36} />
      </div>
      <h3>Sign in to share recipes and chat</h3>
      <p>Send recipes to friends, comment on them together, and keep your chats with your recipes.</p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          buzz('light')
          onGo?.()
          nav.push({ name: 'settings' })
        }}
      >
        Open Settings
      </button>
      {children}
    </div>
  )
}

