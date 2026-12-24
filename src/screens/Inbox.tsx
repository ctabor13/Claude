// Inbox: chats ("Messages") and recipes and cookbooks friends sent ("Shared with you"). Opened from the Library header.
import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react'
import { ArrowLeft, AtSign, BookOpen, Check, ChefHat, ChevronRight, Gift, MessageCircle, SquarePen, UserPlus, UserX } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { nav } from '../store/nav'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { friendlyMessage, useAuth } from '../lib/cloud'
import {
  chatList, cookbookShareList, coversOf, displayName, isUnread, openChat, openCookbookShare, openProfile, planCookbookSave, recipeCount, shareList,
  sharesIn, shortName, social, unreadTotal, useSocial, type Chat, type CookbookShare, type Share,
} from '../lib/cloud/social'
import { OnDemand, Sheet } from '../components/Sheet'
import { HandleSheet, Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { PeoplePicker, PersonAvatar, PersonRow, SignInPrompt } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { ago } from '../components/social/time'
import { AddFriendSheet, FriendsList } from '../components/social/Friends'
import { saveCookbookNow, savedCopyOf, saveShareNow } from '../components/social/actions'
import { CookbookVolume } from '../components/social/CookbookCard'
import { tint } from '../components/Volume'
import { cookbookList, fileAllUnfiled } from '../lib/organize/autofile'
import { preloadProfile } from './ProfileEntry'
import { preloadSharedCookbook } from './SharedCookbookEntry'
import { InviteCards } from '../components/Household'
import { useHousehold } from '../lib/cloud/household'
import './Inbox.css'

type Tab = 'messages' | 'shared' | 'friends'

/** Tab content slides the way the segmented control moved (the exiting one reads the new direction via `custom`). */
const SLIDE = {
  enter: (d: number) => ({ opacity: 0, x: d * 18 }),
  center: { opacity: 1, x: 0 },
  exit: (d: number) => ({ opacity: 0, x: d * -18, transition: { duration: 0.12 } }),
}

const SEEN_KEY = 'mise:social:sharedSeen:'
/** Not saved, and arrived since I last looked at the list (still arriving counts too). A recipe or a cookbook. */
const isFresh = (s: Pick<Share, 'savedAt' | 'createdAt'>, seenAt: number) => !s.savedAt && (s.createdAt == null || s.createdAt > seenAt)
function sharedSeen(uid: string | undefined): number {
  try {
    return Number(localStorage.getItem(SEEN_KEY + uid)) || 0
  } catch {
    return 0
  }
}

export function Inbox({ tab: initial }: { tab?: Tab }) {
  const status = useAuth((s) => s.status)
  const user = useAuth((s) => s.user)
  const profileReady = useAuth((s) => s.profileReady)
  const signedIn = status === 'signedIn'
  const [tab, setTab] = useState<Tab>(initial ?? 'messages')
  const [sheet, setSheet] = useState<null | 'new' | 'blocked' | 'handle' | 'add'>(null)

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [24, 64], [0, 1])

  // household invitations wait at the top of Messages, and count with them
  const unread = useSocial(unreadTotal) + useHousehold((s) => s.invites.length)
  const shares = useSocial((s) => s.shares)
  const cookbooks = useSocial((s) => s.cookbooks)
  const blocked = useSocial((s) => s.blocked)
  // "New" recipes and cookbooks: arrived since I last looked at this list, and not saved yet.
  const [seenAt, setSeenAt] = useState(() => sharedSeen(user?.uid))
  const fresh = useMemo(
    () => shareList({ shares, blocked }).filter((s) => isFresh(s, seenAt)).length + cookbookShareList({ cookbooks, blocked }).filter((c) => isFresh(c, seenAt)).length,
    [shares, cookbooks, blocked, seenAt],
  )
  useEffect(() => {
    if (tab !== 'shared' || !user) return
    // marked seen on the way out, so the "New" dots stay while the list is open
    return () => {
      const now = Date.now()
      try {
        localStorage.setItem(SEEN_KEY + user.uid, String(now))
      } catch {
        /* storage blocked: they show as new again next time */
      }
      setSeenAt(now)
    }
  }, [tab, user])

  // Friends' profiles are a tap away from here.
  useEffect(() => {
    if (!signedIn) return
    preloadProfile()
    preloadSharedCookbook()
  }, [signedIn])

  const ORDER: Tab[] = ['messages', 'shared', 'friends']
  const [dir, setDir] = useState(1)
  const pick = (t: Tab) => {
    if (t === tab) return
    setDir(ORDER.indexOf(t) > ORDER.indexOf(tab) ? 1 : -1)
    buzz('selection')
    setTab(t)
    scroller.current?.scrollTo({ top: 0 })
  }

  return (
    <>
      <div className="inb-scroll scroll-y" ref={scroller}>
        <header className="inb-head">
          <motion.h1 className="display inb-title" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.settle, delay: 0.04 }}>
            Inbox
          </motion.h1>
          {signedIn && (
            <div className="seg inb-seg" role="tablist" aria-label="Inbox">
              {(
                [
                  ['messages', 'Messages', unread],
                  ['shared', 'Shared', fresh],
                  ['friends', 'Friends', 0],
                ] as const
              ).map(([k, label, n]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => pick(k)}>
                  {tab === k && <motion.span layoutId="inb-seg" className="seg-pill" transition={spring.pill} />}
                  <span>
                    {label}
                    {n > 0 && <span className="so-badge inb-seg-badge">{n > 99 ? '99+' : n}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </header>

        {status === 'loading' ? (
          <div className="inb-wait">
            <Spinner size={22} />
            <span>Connecting…</span>
          </div>
        ) : !signedIn ? (
          <SignInPrompt />
        ) : (
          <>
            {profileReady && user && !user.handle && (
              <button type="button" className="inb-handle press" onClick={() => setSheet('handle')}>
                <span className="inb-handle-icon">
                  <AtSign size={20} />
                </span>
                <span className="inb-handle-text">
                  <b>Pick a handle so friends can find you</b>
                  <span>They send you recipes and messages by it</span>
                </span>
                <ChevronRight size={18} className="faint" />
              </button>
            )}
            <AnimatePresence mode="wait" initial={false} custom={dir}>
              <motion.div key={tab} custom={dir} variants={SLIDE} initial="enter" animate="center" exit="exit" transition={spring.settle}>
                {tab === 'messages' ? (
                  <Messages me={user!.uid} onNew={() => setSheet('new')} onBlocked={() => setSheet('blocked')} />
                ) : tab === 'shared' ? (
                  <SharedWithYou seenAt={seenAt} />
                ) : (
                  <FriendsList onAdd={() => setSheet('add')} />
                )}
              </motion.div>
            </AnimatePresence>
          </>
        )}
      </div>

      <div className="inb-bar">
        <motion.div className="inb-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn inb-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="inb-bar-title" style={{ opacity: barBg }}>
          Inbox
        </motion.h2>
        {signedIn && tab === 'friends' ? (
          <button type="button" className="icon-btn inb-btn" aria-label="Add a friend" onClick={() => setSheet('add')}>
            <UserPlus size={21} />
          </button>
        ) : signedIn ? (
          <button type="button" className="icon-btn inb-btn" aria-label="New message" onClick={() => setSheet('new')}>
            <SquarePen size={21} />
          </button>
        ) : (
          <span style={{ width: 44 }} />
        )}
      </div>

      <OnDemand open={sheet === 'new'}>
        <Sheet open={sheet === 'new'} onClose={() => setSheet(null)} title="New message">
          <PeoplePicker
            onPick={(uid) => {
              setSheet(null)
              setTimeout(() => openChat(uid), 180)
            }}
          />
        </Sheet>
      </OnDemand>
      <OnDemand open={sheet === 'blocked'}>
        <BlockedSheet open={sheet === 'blocked'} onClose={() => setSheet(null)} />
      </OnDemand>
      <OnDemand open={sheet === 'add'}>
        <AddFriendSheet open={sheet === 'add'} onClose={() => setSheet(null)} />
      </OnDemand>
      <OnDemand open={sheet === 'handle'}>
        <HandleSheet open={sheet === 'handle'} onClose={() => setSheet(null)} />
      </OnDemand>
    </>
  )
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

function Messages({ me, onNew, onBlocked }: { me: string; onNew: () => void; onBlocked: () => void }) {
  const ready = useSocial((s) => s.ready)
  const chats = useSocial((s) => s.chats)
  const blocked = useSocial((s) => s.blocked)
  const counts = useSocial((s) => s.counts)
  const list = useMemo(() => chatList({ chats, blocked }), [chats, blocked])
  const nBlocked = Object.keys(blocked).length
  // The opening cascade plays once; rows that arrive later just fade in.
  const [first] = useState(() => new Set(list.map((c) => c.id)))

  if (!ready) return <Skeleton />
  return (
    <>
      <InviteCards />
      {list.length === 0 ? (
        <div className="empty">
          <div className="art">
            <MessageCircle size={36} />
          </div>
          <h3>No messages yet</h3>
          <p>Start a chat by someone’s @handle, or send a friend a recipe from its page.</p>
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <SquarePen size={18} /> New message
          </button>
        </div>
      ) : (
        <div className="inb-list">
          {list.map((c, i) => (
            <ChatRow key={c.id} chat={c} me={me} count={counts[c.id] ?? 1} enter={first.has(c.id) ? 'stagger' : 'fade'} i={i} />
          ))}
        </div>
      )}
      {nBlocked > 0 && (
        <button type="button" className="inb-blocked press" onClick={onBlocked}>
          <UserX size={18} />
          <span>Blocked people</span>
          <span className="faint">{nBlocked}</span>
          <ChevronRight size={17} className="faint" />
        </button>
      )}
    </>
  )
}

function ChatRow({ chat, me, count, enter, i }: { chat: Chat; me: string; count: number; enter: 'stagger' | 'fade'; i: number }) {
  const p = usePerson(chat.other)
  const unread = isUnread(chat, me)
  return (
    <button
      type="button"
      className={`inb-chat press ${unread ? 'unread' : ''} ${enter === 'stagger' && i < 10 ? 'enter-stagger' : 'enter-fade'}`}
      style={{ '--i': i } as CSSProperties}
      onClick={() => {
        buzz('light')
        openChat(chat.other)
      }}
    >
      <PersonAvatar uid={chat.other} size={52} />
      <span className="inb-chat-text">
        <span className="inb-chat-top">
          <b>{p === undefined ? ' ' : displayName(p)}</b>
          <time>{ago(chat.lastAt)}</time>
        </span>
        <span className="inb-chat-bottom">
          <span className="inb-preview">
            {chat.lastKind === 'recipe' && <ChefHat size={14} className="inb-preview-icon" />}
            {chat.lastKind === 'cookbook' && <BookOpen size={14} className="inb-preview-icon" />}
            {chat.lastFrom === me ? 'You: ' : ''}
            {chat.lastText}
          </span>
          {unread && <span className="so-badge">{count > 99 ? '99+' : count}</span>}
        </span>
      </span>
    </button>
  )
}

function Skeleton() {
  return (
    <div className="inb-list" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="inb-chat inb-skel" style={{ '--i': i } as CSSProperties}>
          <span className="inb-skel-dot" />
          <span className="inb-chat-text">
            <span className="inb-skel-line" style={{ width: '42%' }} />
            <span className="inb-skel-line" style={{ width: '74%' }} />
          </span>
        </div>
      ))}
    </div>
  )
}

function BlockedSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const blocked = useSocial((s) => s.blocked)
  const uids = Object.keys(blocked)
  useEffect(() => {
    if (open && uids.length === 0) onClose()
  }, [open, uids.length, onClose])
  return (
    <Sheet open={open} onClose={onClose} title="Blocked people">
      <p className="inb-sheet-note">They can’t message you or send you recipes, and their chats are hidden. They aren’t told.</p>
      <div className="so-list">
        {uids.map((u) => (
          <PersonRow
            key={u}
            uid={u}
            right={
              <button
                type="button"
                className="btn btn-soft inb-unblock"
                onClick={async () => {
                  buzz('light')
                  try {
                    await social.unblock(u)
                    toast({ text: `Unblocked ${shortName(useSocial.getState().people[u])}`, icon: 'check' })
                  } catch (err) {
                    toast({ text: friendlyMessage(err) ?? 'Couldn’t unblock. Try again.', icon: 'info' })
                  }
                }}
              >
                Unblock
              </button>
            }
          />
        ))}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// Shared with you
// ---------------------------------------------------------------------------

type SharedItem = { kind: 'recipe'; share: Share; at: number } | { kind: 'cookbook'; cb: CookbookShare; at: number }

function SharedWithYou({ seenAt }: { seenAt: number }) {
  const ready = useSocial((s) => s.ready)
  const shares = useSocial((s) => s.shares)
  const cookbooks = useSocial((s) => s.cookbooks)
  const blocked = useSocial((s) => s.blocked)
  // Recipes sent on their own, one by one; a cookbook's recipes show once, as their cookbook.
  const list = useMemo(() => shareList({ shares, blocked }), [shares, blocked])
  const books = useMemo(() => cookbookShareList({ cookbooks, blocked }), [cookbooks, blocked])
  const items = useMemo(
    () =>
      [
        // (still arriving: newest)
        ...list.map((share): SharedItem => ({ kind: 'recipe', share, at: share.createdAt ?? Infinity })),
        ...books.map((cb): SharedItem => ({ kind: 'cookbook', cb, at: cb.createdAt ?? Infinity })),
      ].sort((a, b) => (a.at === b.at ? 0 : b.at > a.at ? 1 : -1)),
    [list, books],
  )
  const [first] = useState(() => new Set([...list.map((s) => s.id), ...books.map((c) => c.id)]))
  // Save all: every recipe here not in my box yet, one after another.
  const recipes = useData((s) => s.recipes)
  const unsaved = useMemo(() => list.filter((s) => !savedCopyOf(recipes, s)), [list, recipes])
  const [saving, setSaving] = useState<number | null>(null)
  const saveAll = async () => {
    if (saving !== null || !unsaved.length) return
    buzz('medium')
    const todo = [...unsaved]
    const ids: string[] = []
    for (let i = 0; i < todo.length; i++) {
      setSaving(i)
      try {
        ids.push(await social.saveShare(todo[i]))
      } catch {
        /* counted below */
      }
    }
    setSaving(null)
    const ok = ids.length
    // Each goes into its best-guess cookbook, like every recipe.
    const books = fileAllUnfiled(ids)
    buzz(ok ? 'success' : 'error')
    toast(
      ok
        ? { text: `Saved ${ok} ${ok === 1 ? 'recipe' : 'recipes'}${books.length ? ` to ${cookbookList(books)}` : ' to your box'}`, icon: 'check' }
        : { text: 'Couldn’t save them. Try again.', icon: 'info' },
      4500,
    )
  }
  if (!ready) return <Skeleton />
  if (items.length === 0) {
    return (
      <div className="empty">
        <div className="art">
          <Gift size={36} />
        </div>
        <h3>Nothing shared with you yet</h3>
        <p>When a friend sends you a recipe or a cookbook, it lands here, ready to save to your box.</p>
      </div>
    )
  }
  return (
    <div className="inb-shares">
      {unsaved.length > 1 && (
        <div className="inb-saveall-row">
          <span className="faint">{unsaved.length} not in your recipes yet</span>
          <button type="button" className="btn btn-soft inb-saveall" disabled={saving !== null} onClick={() => void saveAll()}>
            {saving !== null ? <Spinner size={15} /> : <Check size={16} strokeWidth={2.8} />}
            {saving !== null ? `Saving ${saving + 1} of ${unsaved.length}` : 'Save all'}
          </button>
        </div>
      )}
      {items.map((it, i) =>
        it.kind === 'recipe' ? (
          <ShareCard key={it.share.id} share={it.share} isNew={isFresh(it.share, seenAt)} enter={first.has(it.share.id) ? 'stagger' : 'fade'} i={i} />
        ) : (
          <CookbookCard key={it.cb.id} cb={it.cb} isNew={isFresh(it.cb, seenAt)} enter={first.has(it.cb.id) ? 'stagger' : 'fade'} i={i} />
        ),
      )}
    </div>
  )
}

/** A cookbook a friend sent: its volume, who and when, their note, and Save (the whole cookbook, in one tap). */
function CookbookCard({ cb, isNew, enter, i }: { cb: CookbookShare; isNew: boolean; enter: 'stagger' | 'fade'; i: number }) {
  const p = usePerson(cb.from)
  const all = useSocial((s) => s.shares)
  const shares = useMemo(() => sharesIn(cb, Object.values(all)), [cb, all])
  const recipes = useData((s) => s.recipes)
  const collections = useData((s) => s.collections)
  const plan = useMemo(() => planCookbookSave(cb, shares, recipes, collections), [cb, shares, recipes, collections])
  const arriving = shares.length < cb.count
  const done = !!plan.into && !plan.save.length && !plan.file.length && !arriving
  const [busy, setBusy] = useState<string | null>(null)
  const save = async () => {
    if (busy) return
    if (done) {
      buzz('light')
      nav.push({ name: 'collection', id: plan.into! })
      return
    }
    if (arriving || !shares.length) {
      openCookbookShare(cb.id)
      return
    }
    setBusy(`0/${plan.save.length}`)
    await saveCookbookNow(cb, shares, { onEach: (_s, _id, k, n) => setBusy(`${k + 1}/${n}`) })
    setBusy(null)
  }
  return (
    <div className={`inb-share inb-cookbook ${enter === 'stagger' && i < 10 ? 'enter-stagger' : 'enter-fade'}`} style={{ '--i': i, ...tint(cb.color ?? '#9d7fff') } as CSSProperties}>
      <button
        type="button"
        className="inb-share-hit press"
        onClick={() => {
          buzz('light')
          openCookbookShare(cb.id)
        }}
      >
        <span className="inb-cookbook-vol">
          <CookbookVolume book={cb} covers={coversOf(shares)} count={cb.count} />
          {isNew && <span className="inb-new">New</span>}
        </span>
        <span className="inb-share-text">
          <span
            className="inb-share-from"
            onClick={(e) => {
              e.stopPropagation()
              buzz('light')
              openProfile(cb.from)
            }}
          >
            <PersonAvatar uid={cb.from} size={20} />
            {shortName(p, '…')} · {ago(cb.createdAt)}
          </span>
          <b className="display">{cb.name}</b>
          <span className="inb-cookbook-count">
            <BookOpen size={13} /> Cookbook · {recipeCount(cb.count)}
          </span>
          {cb.note && <span className="inb-share-note">“{cb.note}”</span>}
        </span>
      </button>
      <button
        type="button"
        className={`inb-save ${done ? 'done' : ''}`}
        onClick={() => void save()}
        disabled={!!busy}
        aria-label={done ? `Open ${cb.name}` : `Save the cookbook ${cb.name}`}
      >
        {busy ? <Spinner size={16} /> : done ? <Check size={16} strokeWidth={2.8} /> : null}
        {busy ? `Saving ${busy}` : done ? 'Saved' : 'Save'}
      </button>
    </div>
  )
}

function ShareCard({ share, isNew, enter, i }: { share: Share; isNew: boolean; enter: 'stagger' | 'fade'; i: number }) {
  const p = usePerson(share.from)
  const copy = useData((s) => savedCopyOf(s.recipes, share))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (busy) return
    if (copy) {
      buzz('light')
      nav.openRecipe(copy)
      return
    }
    setBusy(true)
    await saveShareNow(share)
    setBusy(false)
  }
  return (
    <div className={`inb-share ${enter === 'stagger' && i < 10 ? 'enter-stagger' : 'enter-fade'}`} style={{ '--i': i } as CSSProperties}>
      <button
        type="button"
        className="inb-share-hit press"
        onClick={() => {
          buzz('light')
          nav.push({ name: 'shared', id: share.id })
        }}
      >
        <span className="inb-share-img">
          <RecipeImage image={share.thumb ?? share.image ?? share.recipe.image} color={share.imageColor ?? undefined} />
          {isNew && <span className="inb-new">New</span>}
        </span>
        <span className="inb-share-text">
          {/* the sender opens their profile (the rest of the card opens the recipe) */}
          <span
            className="inb-share-from"
            onClick={(e) => {
              e.stopPropagation()
              buzz('light')
              openProfile(share.from)
            }}
          >
            <PersonAvatar uid={share.from} size={20} />
            {shortName(p, '…')} · {ago(share.createdAt)}
          </span>
          <b className="display">{share.title}</b>
          {share.note && <span className="inb-share-note">“{share.note}”</span>}
        </span>
      </button>
      <button type="button" className={`inb-save ${copy ? 'done' : ''}`} onClick={save} disabled={busy} aria-label={copy ? 'Open your copy' : `Save ${share.title} to my recipes`}>
        {busy ? <Spinner size={16} /> : copy ? <Check size={16} strokeWidth={2.8} /> : null}
        {busy ? 'Saving' : copy ? 'Saved' : 'Save'}
      </button>
    </div>
  )
}
