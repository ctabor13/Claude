// Friends: a private, one-way list (like saved contacts). Add someone by @handle; they aren't asked or told. Friends
// come first when sending a recipe or starting a chat. Blocked people are hidden.
import { Check, MessageCircle, UserMinus, UserPlus, Users } from 'lucide-react'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Sheet } from '../Sheet'
import { Spinner } from '../AccountSheets'
import { buzz } from '../../lib/haptics'
import { displayName, friendList, openChat, openProfile, shortName, useSocial, type Friend, type Profile } from '../../lib/cloud/social'
import { HandleField, LookupResult, PersonRow } from './People'
import { useLookup, usePerson } from './usePeople'
import { addFriendNow, removeFriendNow } from './actions'
import './social.css'

/** The Friends tab of the inbox. */
export function FriendsList({ onAdd }: { onAdd: () => void }) {
  const ready = useSocial((s) => s.ready)
  const friends = useSocial((s) => s.friends)
  const blocked = useSocial((s) => s.blocked)
  const people = useSocial((s) => s.people)
  const list = useMemo(() => friendList({ friends, blocked, people }), [friends, blocked, people])
  const [first] = useState(() => new Set(list.map((f) => f.uid)))
  return (
    <>
      <button type="button" className="so-addrow press" onClick={onAdd}>
        <span className="so-addrow-icon">
          <UserPlus size={20} />
        </span>
        <span className="so-row-text">
          <b>Add a friend</b>
          <span>Find them by their @handle</span>
        </span>
      </button>
      {ready && list.length === 0 ? (
        <div className="empty so-friends-empty">
          <div className="art">
            <Users size={34} />
          </div>
          <h3>No friends yet</h3>
          <p>Add friends by their @handle. They come first when you send a recipe or start a chat, and they aren’t notified.</p>
        </div>
      ) : (
        <div className="so-friends">
          {list.map((f, i) => (
            <FriendRow key={f.uid} f={f} enter={first.has(f.uid) && i < 10 ? 'enter-stagger' : 'enter-fade'} i={i} />
          ))}
        </div>
      )}
    </>
  )
}

function FriendRow({ f, enter, i }: { f: Friend; enter: string; i: number }) {
  const live = usePerson(f.uid)
  // their profile as it is now; what was saved with the friend until it loads (or if it's gone)
  const p: Profile = live ?? { uid: f.uid, handle: f.handle, displayName: f.displayName, photoURL: null, createdAt: null }
  const name = displayName(p)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!confirm) return
    const t = setTimeout(() => setConfirm(false), 3000)
    return () => clearTimeout(t)
  }, [confirm])
  return (
    <div className={`so-friend ${enter}`} style={{ '--i': i } as CSSProperties}>
      <PersonRow uid={f.uid} person={p} className="so-friend-person" onClick={() => openProfile(f.uid)} />
      <button
        type="button"
        className="icon-btn so-friend-act"
        aria-label={`Message ${name}`}
        onClick={() => {
          buzz('light')
          openChat(f.uid)
        }}
      >
        <MessageCircle size={20} />
      </button>
      <button
        type="button"
        className={`so-cdel so-friend-remove ${confirm ? 'on' : ''}`}
        aria-label={confirm ? `Tap again to remove ${name}` : `Remove ${name}`}
        onClick={() => {
          if (!confirm) {
            buzz('selection')
            setConfirm(true)
            return
          }
          setConfirm(false)
          void removeFriendNow(f, shortName(p))
        }}
      >
        <UserMinus size={17} />
        {confirm && <span>Remove</span>}
      </button>
    </div>
  )
}

/** Find someone by @handle and add them. */
export function AddFriendSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Add a friend">
      <AddFriendBody />
    </Sheet>
  )
}

function AddFriendBody() {
  const [text, setText] = useState('')
  const look = useLookup(text)
  const friends = useSocial((s) => s.friends)
  const blocked = useSocial((s) => s.blocked)
  const [busy, setBusy] = useState<string | null>(null)
  const add = async (p: Profile) => {
    if (busy || friends[p.uid]) return
    setBusy(p.uid)
    await addFriendNow(p)
    setBusy(null)
  }
  return (
    <div className="so-picker so-addfriend">
      <HandleField text={text} onChange={setText} look={look} autoFocus placeholder="Their @handle" onEnter={() => look.state === 'found' && void add(look.person)} />
      <LookupResult
        look={look}
        found={(p) =>
          blocked[p.uid] ? (
            <p className="so-hint warn">You blocked @{p.handle}. Unblock them in your inbox first.</p>
          ) : (
            <PersonRow
              uid={p.uid}
              person={p}
              right={
                friends[p.uid] ? (
                  <span className="so-added">
                    <Check size={15} strokeWidth={2.8} /> Friends
                  </span>
                ) : (
                  <button type="button" className="btn btn-primary so-add-btn" onClick={() => void add(p)} disabled={busy === p.uid}>
                    {busy === p.uid ? <Spinner size={16} /> : <UserPlus size={16} />} Add
                  </button>
                )
              }
            />
          )
        }
      />
      <p className="so-fine so-addfriend-note">
        Friends are a list just for you: nobody is asked or told. They come first when you send a recipe or start a chat, and they can
        see the favourites and ratings you show on your profile.
      </p>
    </div>
  )
}
