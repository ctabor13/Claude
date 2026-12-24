// Households in the UI (lib/cloud/household): the chip on the Plan and List screens, the little "who added it" dots, an
// invitation's banner, and the sheets: start a household, invite people, accept (combine or take the household's),
// look after it (members, invitations, rename, remove someone), leave. HouseholdHost (App) holds the sheets.
import { AnimatePresence, motion } from 'motion/react'
import {
  CalendarDays, Check, ChevronRight, CloudOff, GitMerge, House, Lock, LogOut, Mail, PencilLine, Plus, RefreshCw, ShoppingBasket, UserMinus, UserPlus, Users, X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { plural } from '../lib/format'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import { friendlyMessage, useAuth } from '../lib/cloud'
import { displayName, shortName, useSocial } from '../lib/cloud/social'
import {
  HOUSEHOLD, closeHouseholdSheet, household, listCounts, membersLine, nextOwner, openHouseholdSheet, openInvite, suggestName, useHousehold, useHouseholdUI,
  useSharing, type Invite,
} from '../lib/cloud/household'
import { OnDemand, Sheet } from './Sheet'
import { Spinner } from './AccountSheets'
import { AvatarStack, PeoplePicker, PersonAvatar, PersonRow } from './social/People'
import { usePerson } from './social/usePeople'
import './Household.css'

// ---------------------------------------------------------------------------
// On the Plan and List screens
// ---------------------------------------------------------------------------

/**
 * The household chip: who shares this plan and list, and how it's syncing; opens the household. Not in one: "Plan
 * together" (or the invitation waiting), for someone signed in.
 */
export function HouseholdChip({ where }: { where: 'plan' | 'list' }) {
  const status = useAuth((s) => s.status)
  const h = useHousehold((s) => s.household)
  const sync = useHousehold((s) => s.sync)
  const invites = useHousehold((s) => s.invites)
  const sharing = useSharing()
  if (status !== 'signedIn' && !(status === 'loading' && h)) return null
  if (h) {
    const uids = h.members.map((m) => m.uid)
    const state = !sharing ? 'syncing' : sync?.status === 'offline' ? 'offline' : sync?.status === 'error' ? 'error' : sync && sync.phase === 'running' && sync.status === 'synced' ? 'live' : 'syncing'
    return (
      <motion.button
        type="button"
        className="hh-chip on"
        whileTap={{ scale: 0.95 }}
        transition={spring.press}
        aria-label={`${h.name}: shared with ${plural(uids.length, 'person', 'people')}. ${state === 'live' ? 'Up to date' : state === 'offline' ? 'Offline' : 'Syncing'}`}
        onClick={() => {
          buzz('light')
          openHouseholdSheet({ kind: 'manage' })
        }}
      >
        <AvatarStack uids={uids} size={20} max={4} />
        <span className="hh-chip-name">{h.name}</span>
        <span className={`hh-live ${state}`} aria-hidden>
          {state === 'offline' ? <CloudOff size={12} strokeWidth={2.6} /> : <i />}
        </span>
      </motion.button>
    )
  }
  if (invites.length) {
    return (
      <motion.button type="button" className="hh-chip invite" whileTap={{ scale: 0.95 }} transition={spring.press} onClick={() => openInvite(invites[0].id)}>
        <Mail size={14} strokeWidth={2.6} />
        <span className="hh-chip-name">Invitation</span>
        <span className="so-badge hh-chip-badge">{invites.length}</span>
      </motion.button>
    )
  }
  return (
    <motion.button
      type="button"
      className="hh-chip"
      whileTap={{ scale: 0.95 }}
      transition={spring.press}
      onClick={() => {
        buzz('light')
        openHouseholdSheet({ kind: 'create' })
      }}
    >
      <Users size={14} strokeWidth={2.6} />
      <span className="hh-chip-name">{where === 'plan' ? 'Plan together' : 'Shop together'}</span>
    </motion.button>
  )
}

/** Who added a meal or a line, on a shared plan or list: their photo or initial, small. */
export function AddedBy({ uid, size = 18, className = '' }: { uid: string | null | undefined; size?: number; className?: string }) {
  const me = useHousehold((s) => s.uid)
  const many = useHousehold((s) => (s.household?.members.length ?? 0) > 1)
  const p = usePerson(uid && many ? uid : null)
  const known = useHousehold((s) => s.household?.members.find((m) => m.uid === uid))
  if (!uid || !many) return null
  const name = p?.displayName ?? known?.name ?? p?.handle ?? known?.handle ?? ''
  const label = uid === me ? 'Added by you' : `Added by ${name.split(/\s+/)[0] || 'someone'}`
  return (
    <span className={`hh-by ${className}`} title={label} aria-label={label} role="img">
      <PersonAvatar uid={uid} size={size} person={p ?? (known ? { uid, displayName: known.name, handle: known.handle, photoURL: known.photo, createdAt: null } : null)} />
    </span>
  )
}

/** An invitation waiting, on the Plan and List screens (not in a household yet). */
export function InviteBanner() {
  const invites = useHousehold((s) => s.invites)
  const inOne = useHousehold((s) => !!s.household)
  const inv = invites[0]
  const from = usePerson(inv?.from)
  return (
    <AnimatePresence initial={false}>
      {inv && !inOne && (
        <motion.div
          key={inv.id}
          className="hh-banner-wrap"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ height: { duration: 0.3, ease: [0.22, 1, 0.36, 1] }, opacity: { duration: 0.2 } }}
        >
          <button type="button" className="hh-banner press holo-ring" onClick={() => openInvite(inv.id)}>
            <PersonAvatar uid={inv.from} size={40} />
            <span className="hh-banner-text">
              <b>
                {shortName(from, 'Someone')} invited you to {inv.name}
              </b>
              <span>Share one meal plan and one shopping list</span>
            </span>
            <ChevronRight size={18} className="faint" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Invitations, at the top of the inbox's messages. */
export function InviteCards() {
  const invites = useHousehold((s) => s.invites)
  if (!invites.length) return null
  return (
    <div className="hh-cards">
      {invites.map((inv) => (
        <InviteCard key={inv.id} inv={inv} />
      ))}
    </div>
  )
}

function InviteCard({ inv }: { inv: Invite }) {
  const from = usePerson(inv.from)
  return (
    <button type="button" className="hh-card press" onClick={() => openInvite(inv.id)}>
      <span className="hh-card-art">
        <House size={20} strokeWidth={2.2} />
      </span>
      <span className="hh-card-text">
        <b>
          {shortName(from, 'Someone')} invited you to {inv.name}
        </b>
        <span>One meal plan and one shopping list, together. Tap to answer.</span>
      </span>
      <ChevronRight size={18} className="faint" />
    </button>
  )
}

// ---------------------------------------------------------------------------
// The sheets
// ---------------------------------------------------------------------------

export function HouseholdHost() {
  const sheet = useHouseholdUI((s) => s.sheet)
  const close = closeHouseholdSheet
  return (
    <>
      <OnDemand open={sheet?.kind === 'create'}>
        <Sheet open={sheet?.kind === 'create'} onClose={close} title="Plan and shop together">
          <CreatePane />
        </Sheet>
      </OnDemand>
      <OnDemand open={sheet?.kind === 'invite'}>
        <InviteSheet open={sheet?.kind === 'invite'} />
      </OnDemand>
      <OnDemand open={sheet?.kind === 'manage'}>
        <ManageSheet open={sheet?.kind === 'manage'} />
      </OnDemand>
      <OnDemand open={sheet?.kind === 'accept'}>
        <AcceptSheet open={sheet?.kind === 'accept'} id={sheet?.kind === 'accept' ? sheet.invite : null} />
      </OnDemand>
      <OnDemand open={sheet?.kind === 'leave'}>
        <LeaveSheet open={sheet?.kind === 'leave'} />
      </OnDemand>
    </>
  )
}

function Point({ icon, title, sub }: { icon: ReactNode; title: string; sub: string }) {
  return (
    <div className="hh-point">
      <span className="hh-point-icon">{icon}</span>
      <span>
        <b>{title}</b>
        <span>{sub}</span>
      </span>
    </div>
  )
}

/** What a household shares and what it doesn't. */
function Points() {
  return (
    <div className="hh-points">
      <Point icon={<CalendarDays size={18} />} title="One meal plan" sub="What anyone plans shows up for everyone, with who planned it." />
      <Point icon={<ShoppingBasket size={18} />} title="One live shopping list" sub="A tick at the store shows on the other phone in a second or two." />
      <Point icon={<Lock size={18} />} title="Your recipes stay yours" sub="Cookbooks, favourites and notes stay private. Planned meals open read-only for the others." />
    </div>
  )
}

function Hero({ uids, plus }: { uids: string[]; plus?: boolean }) {
  const reduce = useReduceMotion()
  return (
    <div className="hh-hero" aria-hidden>
      <motion.span className="hh-hero-house" initial={reduce ? false : { scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.pop}>
        <House size={26} strokeWidth={2.2} />
      </motion.span>
      <span className="hh-hero-people">
        {uids.slice(0, 5).map((u, i) => (
          <motion.span
            key={u}
            className="hh-hero-person"
            initial={reduce ? false : { y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ ...spring.settle, delay: 0.06 + i * 0.05 }}
          >
            <PersonAvatar uid={u} size={46} />
          </motion.span>
        ))}
        {plus && (
          <motion.span className="hh-hero-person hh-hero-plus" initial={reduce ? false : { y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring.settle, delay: 0.16 }}>
            <Plus size={20} strokeWidth={2.6} />
          </motion.span>
        )}
      </span>
    </div>
  )
}

function CreatePane() {
  const user = useAuth((s) => s.user)
  const status = useAuth((s) => s.status)
  const busy = useHousehold((s) => s.busy)
  const [name, setName] = useState(() => suggestName(user?.displayName))
  if (status !== 'signedIn' || !user) {
    return (
      <div className="acct-pane">
        <p className="acct-lead">Sign in first (Settings, at the top). A household shares one meal plan and one shopping list between your accounts.</p>
      </div>
    )
  }
  const create = async () => {
    if (busy) return
    buzz('medium')
    try {
      await household.create(name)
      buzz('success')
      toast({ text: `${name.trim() || 'Your household'} is ready. Invite someone to share it.`, icon: 'check' })
      openHouseholdSheet({ kind: 'invite' })
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t start the household. Try again.', icon: 'info' })
    }
  }
  return (
    <div className="acct-pane hh-pane">
      <Hero uids={[user.uid]} plus />
      <p className="acct-lead center">One meal plan and one shopping list for everyone at home, live on every phone and the kitchen screen.</p>
      <Points />
      <div className="hh-field">
        <label className="label" htmlFor="hh-name">
          Name
        </label>
        <label className="field">
          <House size={19} />
          <input id="hh-name" value={name} maxLength={HOUSEHOLD.name} onChange={(e) => setName(e.target.value)} placeholder="Our kitchen" enterKeyHint="done" />
        </label>
      </div>
      <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} disabled={!!busy || !name.trim()} onClick={() => void create()}>
        {busy === 'create' ? <Spinner size={18} /> : <Users size={18} />} Start a household
      </motion.button>
      <p className="acct-fine center">Your plan and list become the household’s. Up to {HOUSEHOLD.members} people.</p>
    </div>
  )
}

function InviteSheet({ open }: { open: boolean }) {
  const h = useHousehold((s) => s.household)
  const sent = useHousehold((s) => s.sent)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const pending = sent.filter((x) => x.hid === h?.hid)
  const seats = h ? HOUSEHOLD.members - h.members.length : 0
  const members = new Set(h?.members.map((m) => m.uid) ?? [])
  const chosen = picked.filter((u) => !members.has(u))
  const send = async () => {
    if (!chosen.length || busy) return
    buzz('medium')
    setBusy(true)
    try {
      const res = await household.invite(chosen)
      const people = useSocial.getState().people
      if (res.sent.length) {
        buzz('success')
        toast({ text: `Invited ${membersLine(res.sent.map((u) => shortName(people[u])))}`, icon: 'check' })
      }
      if (res.failed.length) toast({ text: res.failed[0].message || 'Couldn’t send that invitation.', icon: 'info' }, 5000)
      setPicked([])
      closeHouseholdSheet()
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t send the invitations. Try again.', icon: 'info' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      open={open}
      onClose={closeHouseholdSheet}
      title={h ? `Invite to ${h.name}` : 'Invite'}
      size="full"
      action={
        <button type="button" className="btn btn-primary hh-send" disabled={!chosen.length || busy || chosen.length > seats} onClick={() => void send()}>
          {busy ? <Spinner size={16} /> : <UserPlus size={16} />} {chosen.length > 1 ? `Invite ${chosen.length}` : 'Invite'}
        </button>
      }
    >
      <p className="faint hh-sub">
        {seats > 0 ? `Pick friends, or find someone by @handle. ${plural(seats, 'place')} left.` : `The household is full (${HOUSEHOLD.members} people).`}
        {pending.length ? ` Waiting on ${plural(pending.length, 'invitation')}.` : ''}
      </p>
      <PeoplePicker selected={picked} onToggle={(u) => setPicked((p) => (p.includes(u) ? p.filter((x) => x !== u) : [...p, u]))} />
    </Sheet>
  )
}

function ManageSheet({ open }: { open: boolean }) {
  const h = useHousehold((s) => s.household)
  const me = useHousehold((s) => s.uid)
  const sync = useHousehold((s) => s.sync)
  const sent = useHousehold((s) => s.sent)
  const wide = useWide()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(h?.name ?? '')
  const [removing, setRemoving] = useState<string | null>(null)
  if (!h || !me) return null
  const owner = h.owner === me
  const pending = sent.filter((x) => x.hid === h.hid)
  const seats = HOUSEHOLD.members - h.members.length
  const saveName = async () => {
    setEditing(false)
    if (!name.trim() || name.trim() === h.name) return
    try {
      await household.rename(name)
      buzz('success')
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t rename it.', icon: 'info' })
    }
  }
  const remove = async (uid: string) => {
    setRemoving(null)
    try {
      await household.removeMember(uid)
      buzz('success')
      toast({ text: `${shortName(useSocial.getState().people[uid])} is no longer in ${h.name}`, icon: 'check' })
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t do that. Try again.', icon: 'info' })
    }
  }
  const status =
    sync?.status === 'offline'
      ? { icon: <CloudOff size={14} />, text: 'Offline. Changes go out when you’re back.', tone: 'offline' }
      : sync?.status === 'error'
        ? { icon: <RefreshCw size={14} />, text: 'Couldn’t sync just now. Trying again.', tone: 'error' }
        : sync?.phase === 'running' && sync.status === 'synced'
          ? { icon: <i className="hh-dot-live" />, text: 'Live on every phone', tone: 'live' }
          : { icon: <Spinner size={13} />, text: 'Syncing…', tone: 'syncing' }

  const people = (
    <div className="hh-section">
      <p className="so-label">{plural(h.members.length, 'person', 'people')}</p>
      <div className="so-list">
        {h.members.map((m) => (
          <div key={m.uid} className="hh-member">
            <PersonRow
              uid={m.uid}
              sub={m.uid === me ? (m.uid === h.owner ? 'You · look after it' : 'You') : m.uid === h.owner ? 'Looks after it' : m.handle ? '@' + m.handle : ' '}
              right={
                owner && m.uid !== me ? (
                  <button type="button" className="icon-btn hh-remove" aria-label={`Take ${m.name ?? 'them'} out of the household`} onClick={() => setRemoving(m.uid)}>
                    <UserMinus size={18} />
                  </button>
                ) : null
              }
            />
            <AnimatePresence initial={false}>
              {removing === m.uid && (
                <motion.div className="hh-confirm" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                  <span>They keep a copy of the plan and list. Take them out?</span>
                  <button type="button" className="btn btn-ghost" onClick={() => setRemoving(null)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-soft hh-danger" onClick={() => void remove(m.uid)}>
                    Take out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ))}
        {pending.map((inv) => (
          <PendingRow key={inv.id} inv={inv} />
        ))}
      </div>
    </div>
  )
  const actions = (
    <div className="hh-section">
      {seats > 0 && (
        <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} onClick={() => openHouseholdSheet({ kind: 'invite' })}>
          <UserPlus size={18} /> Invite someone
        </motion.button>
      )}
      <Points />
      <button type="button" className="btn btn-ghost btn-block hh-leave" onClick={() => openHouseholdSheet({ kind: 'leave' })}>
        <LogOut size={17} /> Leave {h.name}
      </button>
    </div>
  )
  return (
    <Sheet open={open} onClose={closeHouseholdSheet} title={editing ? 'Rename' : h.name} size={wide ? 'auto' : 'full'} className={wide ? 'hh-wide' : undefined}>
      <div className="hh-pane">
        <div className="hh-head">
          <AvatarStack uids={h.members.map((m) => m.uid)} size={34} max={6} />
          <span className={`hh-status ${status.tone}`}>
            {status.icon} {status.text}
          </span>
          {editing ? (
            <form
              className="field hh-rename"
              onSubmit={(e) => {
                e.preventDefault()
                void saveName()
              }}
            >
              <input autoFocus value={name} maxLength={HOUSEHOLD.name} onChange={(e) => setName(e.target.value)} onBlur={() => void saveName()} aria-label="Household name" />
              <button type="submit" className="icon-btn" aria-label="Save name">
                <Check size={18} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="hh-rename-btn"
              onClick={() => {
                setName(h.name)
                setEditing(true)
              }}
            >
              <PencilLine size={15} /> Rename
            </button>
          )}
        </div>
        {wide ? (
          <div className="hh-cols">
            {people}
            {actions}
          </div>
        ) : (
          <>
            {people}
            {actions}
          </>
        )}
      </div>
    </Sheet>
  )
}

function PendingRow({ inv }: { inv: Invite }) {
  const [busy, setBusy] = useState(false)
  return (
    <PersonRow
      uid={inv.to}
      className="hh-pending"
      sub="Invited · waiting for an answer"
      right={
        <button
          type="button"
          className="icon-btn hh-remove"
          aria-label="Take the invitation back"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void household.cancelInvite(inv).catch(() => toast({ text: 'Couldn’t take it back. Try again.', icon: 'info' })).finally(() => setBusy(false))
          }}
        >
          {busy ? <Spinner size={16} /> : <X size={18} />}
        </button>
      }
    />
  )
}

function Choice({ icon, title, sub, onClick, primary, disabled }: { icon: ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      className={`acct-choice ${primary ? 'primary' : ''}`}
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

function AcceptSheet({ open, id }: { open: boolean; id: string | null }) {
  const inv = useHousehold((s) => s.invites.find((x) => x.id === id) ?? null)
  const cur = useHousehold((s) => s.household)
  const busy = useHousehold((s) => s.busy)
  const from = usePerson(inv?.from)
  const plan = useData((s) => s.plan)
  const groceries = useData((s) => s.groceries)
  const counts = useMemo(() => listCounts({ plan, groceries }), [plan, groceries])
  const [mode, setMode] = useState<null | 'merge' | 'account' | 'decline'>(null)
  // who's in it already (the people invited can read it)
  const [inIt, setInIt] = useState<{ hid: string; uids: string[] } | null>(null)
  const hid = inv?.hid ?? null
  useEffect(() => {
    if (!hid) return
    let live = true
    void household.peek(hid).then((h) => {
      if (live && h) setInIt({ hid, uids: h.members })
    })
    return () => {
      live = false
    }
  }, [hid])
  const members = inIt && inIt.hid === hid ? inIt.uids : inv ? [inv.from] : []
  const has = counts.meals + counts.items > 0
  const name = shortName(from, 'Someone')

  const join = async (m: 'merge' | 'account') => {
    if (!inv || busy) return
    setMode(m)
    try {
      await household.accept(inv, m)
      buzz('success')
      toast({ text: m === 'merge' ? `Joined ${inv.name}. Your plans and lists are one now.` : `Joined ${inv.name}`, icon: 'check' }, 5000)
      closeHouseholdSheet()
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t join. Try again.', icon: 'info' })
    } finally {
      setMode(null)
    }
  }
  const decline = async () => {
    if (!inv) return
    setMode('decline')
    try {
      await household.declineInvite(inv)
      toast({ text: `Declined. ${name} won’t be told.`, icon: 'check' })
      closeHouseholdSheet()
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t decline it. Try again.', icon: 'info' })
    } finally {
      setMode(null)
    }
  }
  const parts = [counts.meals && plural(counts.meals, 'planned meal'), counts.items && plural(counts.items, 'thing') + ' on your list'].filter(Boolean)

  return (
    <Sheet open={open} onClose={closeHouseholdSheet} title={inv ? `Join ${inv.name}?` : 'Invitation'}>
      {!inv ? (
        <div className="acct-pane">
          <p className="acct-lead">This invitation isn’t waiting any more. It may have been taken back, or answered on another device.</p>
          <button type="button" className="btn btn-soft btn-block" onClick={closeHouseholdSheet}>
            Close
          </button>
        </div>
      ) : (
        <div className="acct-pane hh-pane">
          <Hero uids={members} plus />
          <p className="acct-lead center">
            <b className="acct-strong">{from ? displayName(from) : 'Someone'}</b> invited you to share one meal plan and one shopping list
            {members.length > 1 ? ` with ${plural(members.length, 'person', 'people')}` : ''}. Your recipes, cookbooks and notes stay your own.
          </p>
          {cur && (
            <p className="hh-note">
              You’ll leave {cur.name} first, and keep its plan and list as your own.
            </p>
          )}
          {has ? (
            <>
              <p className="acct-lead">You have {parts.join(' and ')}. How should they join?</p>
              <Choice
                primary
                icon={mode === 'merge' ? <Spinner size={20} /> : <GitMerge size={20} />}
                title="Combine our plans and lists"
                sub="Your meals and list join theirs. The same thing on both lists becomes one line, amounts added up."
                disabled={!!busy || !!mode}
                onClick={() => void join('merge')}
              />
              <Choice
                icon={mode === 'account' ? <Spinner size={20} /> : <House size={20} />}
                title="Use the household’s"
                sub="You switch to the household’s plan and list. A copy of yours stays in Settings > Your data > Earlier copies."
                disabled={!!busy || !!mode}
                onClick={() => void join('account')}
              />
            </>
          ) : (
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} disabled={!!busy || !!mode} onClick={() => void join('account')}>
              {mode === 'account' ? <Spinner size={18} /> : <Users size={18} />} Join {inv.name}
            </motion.button>
          )}
          <button type="button" className="btn btn-ghost btn-block" disabled={!!mode} onClick={() => void decline()}>
            {mode === 'decline' ? <Spinner size={16} /> : null} Decline
          </button>
          <p className="acct-fine center">An earlier copy of your plan and list is kept first, so nothing is lost either way.</p>
        </div>
      )}
    </Sheet>
  )
}

function LeaveSheet({ open }: { open: boolean }) {
  const h = useHousehold((s) => s.household)
  const me = useHousehold((s) => s.uid)
  const busy = useHousehold((s) => s.busy)
  const people = useSocial((s) => s.people)
  if (!h || !me) return null
  const others = h.members.filter((m) => m.uid !== me)
  const names = others.map((m) => shortName(people[m.uid] ?? (m.name ? { displayName: m.name } : null)))
  const next = h.owner === me ? nextOwner(h.members.map((m) => m.uid), me) : null
  const leave = async () => {
    try {
      await household.leave()
      buzz('success')
      toast({ text: `You left ${h.name}. The plan and list are your own copy now.`, icon: 'check' }, 5000)
      closeHouseholdSheet()
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t leave. Try again.', icon: 'info' })
    }
  }
  return (
    <Sheet open={open} onClose={() => openHouseholdSheet({ kind: 'manage' })} title={`Leave ${h.name}?`}>
      <div className="acct-pane">
        <p className="acct-lead">
          You keep a copy of the plan and list as they are now, as your own.
          {others.length ? ` ${membersLine(names)} keep${others.length === 1 ? 's' : ''} the household’s.` : ' You’re the last one in it, so it closes.'}
          {next ? ` ${shortName(people[next])} looks after it from now on.` : ''}
        </p>
        <p className="acct-fine">Meals planned from someone else’s recipes stay on your plan by name.</p>
        <motion.button type="button" className="btn btn-soft btn-block hh-danger" whileTap={{ scale: 0.97 }} disabled={!!busy} onClick={() => void leave()}>
          {busy === 'leave' ? <Spinner size={18} /> : <LogOut size={18} />} Leave household
        </motion.button>
        <button type="button" className="btn btn-ghost btn-block" onClick={() => openHouseholdSheet({ kind: 'manage' })}>
          Stay
        </button>
      </div>
    </Sheet>
  )
}
