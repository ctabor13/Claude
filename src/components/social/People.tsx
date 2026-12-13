// People in the social features: avatars, rows, finding someone by @handle, picking people to send to, and the
// gentle prompt shown when nobody is signed in.
import { AnimatePresence, motion } from 'motion/react'
import { AtSign, MessageCircle, Search, UserRound, UserX } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Avatar, Spinner } from '../AccountSheets'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { nav } from '../../store/nav'
import { displayName, friendList, recentPeople, useSocial, type Profile } from '../../lib/cloud/social'
import { useLookup, usePerson, type Lookup } from './usePeople'
import './social.css'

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

/** The @handle search field, with a spinner while it looks. */
export function HandleField({ text, onChange, look, onEnter, autoFocus, placeholder = 'Find a friend by @handle' }: {
  text: string
  onChange: (t: string) => void
  look: Lookup
  onEnter?: () => void
  autoFocus?: boolean
  placeholder?: string
}) {
  return (
    <label className="field so-find">
      <AtSign size={19} strokeWidth={2.4} />
      <input
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        aria-label="Friend’s handle"
        autoFocus={autoFocus}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onEnter?.()
        }}
      />
      {look.state === 'checking' && <Spinner size={17} />}
    </label>
  )
}

/** What a handle search found: the person (rendered by the caller), or a line saying why not. */
export function LookupResult({ look, found }: { look: Lookup; found: (p: Profile) => ReactNode }) {
  return (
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
            found(look.person)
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
  )
}

/**
 * Find people by @handle, plus my friends (first) and the people I talk with. Multi-select (`selected` + `onToggle`)
 * for sending a recipe, or one tap (`onPick`) to start a chat. Blocked people never appear.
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
  const cookbooks = useSocial((s) => s.cookbooks)
  const friendsMap = useSocial((s) => s.friends)
  const people = useSocial((s) => s.people)
  const friends = useMemo(() => friendList({ friends: friendsMap, blocked, people }).map((f) => f.uid), [friendsMap, blocked, people])
  const recent = useMemo(
    () => recentPeople({ chats, shares, cookbooks, blocked }).filter((u) => !friendsMap[u]).slice(0, 12),
    [chats, shares, cookbooks, blocked, friendsMap],
  )
  // People found by handle stay listed once picked, even after the search is cleared.
  const [found, setFound] = useState<string[]>([])
  const others = useMemo(() => [...found.filter((u) => !recent.includes(u) && !friendsMap[u] && !blocked[u]), ...recent], [found, recent, friendsMap, blocked])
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
  const mark = (u: string) => (onPick ? <MessageCircle size={20} className="so-row-icon" /> : <Tick on={sel.has(u)} />)
  const group = (label: string, uids: string[]) =>
    uids.length > 0 && (
      <>
        <p className="so-label">{label}</p>
        <div className="so-list">
          {uids.map((u) => (
            <PersonRow key={u} uid={u} onClick={() => choose(u)} selected={sel.has(u)} right={mark(u)} />
          ))}
        </div>
      </>
    )

  return (
    <div className="so-picker">
      <HandleField text={text} onChange={setText} look={look} autoFocus={autoFocus} onEnter={() => look.state === 'found' && pickFound(look.person)} />
      <LookupResult
        look={look}
        found={(p) =>
          blocked[p.uid] ? (
            <p className="so-hint warn">
              <UserX size={15} /> You blocked @{p.handle}. Unblock them in your inbox first.
            </p>
          ) : (
            <PersonRow uid={p.uid} person={p} onClick={() => pickFound(p)} selected={sel.has(p.uid)} right={mark(p.uid)} />
          )
        }
      />
      {group('Friends', friends)}
      {group(recent.length ? 'Recent' : 'People', others)}
      {friends.length + others.length === 0 && look.state === 'idle' && (
        <p className="so-empty-hint">
          Type a friend’s @handle. They’ll find it in <b>Settings</b>, under their name.
        </p>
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

