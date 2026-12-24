// Someone's profile: who they are and how long they've been in your friends, the recipes that have gone between
// you, and their favourites and ratings (what they publish for the friends they added: lib/cloud/social/showcase).
// "Send recipes" picks from your own box in a sheet and flies the cards into their avatar, without leaving the page.
// Your own profile (Settings > See how friends see you) is the same page, as your friends see it.
// Wide screens: who they are and what's between you on the left, their favourites and ratings on the right.
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useScroll, useTransform } from 'motion/react'
import {
  ArrowLeft, Check, CloudOff, Eye, Heart, Lock, MessageCircle, MoreHorizontal, Plus, RefreshCw, Send, ShieldOff, SlidersHorizontal, Star,
  UserCheck, UserMinus, UserPlus, UserX,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ID, Recipe } from '../types'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import { plural } from '../lib/format'
import { friendlyMessage, useAuth } from '../lib/cloud'
import {
  copyOf, cookbookSaved, coversOf, displayName, isLoose, isUntouchedSample, listNames, loadProfile, openChat, openCookbookShare, pickShowcase,
  recipeCount, refreshSent, sharesIn, shortName, showcasePrefs, social, useProfiles, useShowcase, useSocial, type CookbookShare, type Profile,
  type Share, type ShowcaseEntry,
} from '../lib/cloud/social'
import { CookbookVolume } from '../components/social/CookbookCard'
import { tint } from '../components/Volume'
import { OnDemand, Sheet, overlayRoot } from '../components/Sheet'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { useCardEnter } from '../components/RecipeCard'
import { PersonAvatar, SignInPrompt } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { addFriendNow, removeFriendNow, savedCopyOf } from '../components/social/actions'
import { SendRecipesSheet } from '../components/social/SendRecipesSheet'
import { MiniStars } from '../components/social/MiniStars'
import { ago, friendsFor, monthYear } from '../components/social/time'
import { MenuItem } from './RecipeDetail'
import './Profile.css'

export { HouseholdRecipeScreen, ShowcaseRecipe } from './ShowcaseRecipe'

type Tab = 'favorites' | 'rated'

/** A recipe card on a profile: one of their showcase entries, or (my own profile) one of my recipes. */
interface Card {
  id: ID
  title: string
  image: string | null
  color: string | null
  favorite: boolean
  rating: number | null
  updatedAt: number
}

const entryCard = (e: ShowcaseEntry): Card => ({
  id: e.id,
  title: e.title,
  image: e.thumb ?? e.image ?? e.recipe.image ?? null,
  color: e.imageColor,
  favorite: e.favorite,
  rating: e.rating,
  updatedAt: e.updatedAt,
})

const newest = (a: Pick<Share, 'createdAt'>, b: Pick<Share, 'createdAt'>) => (b.createdAt ?? Date.now()) - (a.createdAt ?? Date.now())

/** Something that went between you: a recipe on its own, or a cookbook (with its recipes). */
type Between = { kind: 'share'; share: Share } | { kind: 'cookbook'; cb: CookbookShare; shares: Share[] }

/** Recipes sent on their own and cookbooks (their recipes show with them, not one by one), newest first. */
function betweenItems(shares: Share[], books: CookbookShare[]): Between[] {
  const items: (Between & { at: number })[] = [
    ...shares.filter(isLoose).map((share) => ({ kind: 'share' as const, share, at: share.createdAt ?? Infinity })),
    ...books.map((cb) => ({ kind: 'cookbook' as const, cb, shares: sharesIn(cb, shares), at: cb.createdAt ?? Infinity })),
  ]
  return items.sort((a, b) => (a.at === b.at ? 0 : b.at > a.at ? 1 : -1))
}

/** Tab content slides the way the control moved (as in the inbox). */
const SLIDE = {
  enter: (d: number) => ({ opacity: 0, x: d * 18 }),
  center: { opacity: 1, x: 0 },
  exit: (d: number) => ({ opacity: 0, x: d * -18, transition: { duration: 0.12 } }),
}

export function ProfileScreen({ uid }: { uid: string }) {
  const status = useAuth((s) => s.status)
  const me = useAuth((s) => (s.status === 'signedIn' ? (s.user?.uid ?? null) : null))
  if (me) return <ProfilePage uid={uid} me={me} />
  return (
    <>
      <div className="pf-scroll scroll-y">
        <div className="pf-gate">{status === 'loading' ? <Spinner size={24} /> : <SignInPrompt />}</div>
      </div>
      <div className="pf-bar">
        <BackButton />
      </div>
    </>
  )
}

function BackButton() {
  return (
    <button type="button" className="icon-btn pf-btn" aria-label="Back" onClick={() => nav.pop()}>
      <ArrowLeft size={22} strokeWidth={2.4} />
    </button>
  )
}

/** A recipe on its way to them, shown in "From you" until the server has it. */
interface Outgoing {
  id: ID
  title: string
  image: string | null
  color: string | null
}

interface FlightPlan {
  key: number
  items: { image: string | null; color: string | null; from: DOMRect }[]
  to: { x: number; y: number }
}

function ProfilePage({ uid, me }: { uid: string; me: string }) {
  const self = uid === me
  const wide = useWide()
  const reduce = useReduceMotion()
  const user = useAuth((s) => s.user)
  const loaded = usePerson(self ? null : uid)
  const person: Profile | null | undefined = self
    ? { uid: me, displayName: user?.displayName ?? null, handle: user?.handle ?? null, photoURL: user?.photoURL ?? null, createdAt: null }
    : loaded
  const friend = useSocial((s) => s.friends[uid])
  const blocked = useSocial((s) => !!s.blocked[uid])
  const view = useProfiles((s) => s[uid])
  useEffect(() => {
    if (!self) void loadProfile(uid)
  }, [uid, self])

  const short = shortName(person, '…')
  const name = person === undefined ? '' : displayName(person)

  // ---- Between you ----
  const shares = useSocial((s) => s.shares)
  const cookbooks = useSocial((s) => s.cookbooks)
  const fromThem = useMemo(
    () => betweenItems(Object.values(shares).filter((x) => x.from === uid), Object.values(cookbooks).filter((c) => c.from === uid)),
    [shares, cookbooks, uid],
  )
  // every recipe I sent them, on its own or in a cookbook
  const sentAll = useMemo(() => [...(view?.sent ?? [])].sort(newest), [view?.sent])
  const fromMe = useMemo(() => betweenItems(sentAll, view?.sentCookbooks ?? []), [sentAll, view?.sentCookbooks])
  const [outgoing, setOutgoing] = useState<{ since: number; list: Outgoing[] }>({ since: 0, list: [] })
  // on their way: until the "You sent" list read back has them
  const pending = useMemo(
    () => outgoing.list.filter((o) => !sentAll.some((s) => s.recipeId === o.id && (s.createdAt ?? Date.now()) >= outgoing.since - 60_000)),
    [outgoing, sentAll],
  )
  const sentIds = useMemo(() => new Set([...sentAll.map((s) => s.recipeId), ...pending.map((o) => o.id)]), [sentAll, pending])

  // ---- Favourites and ratings ----
  const recipes = useData((s) => s.recipes)
  const showFav = useData((s) => s.settings.showFavorites)
  const showRated = useData((s) => s.settings.showRatings)
  const prefs = showcasePrefs({ showFavorites: showFav, showRatings: showRated })
  const entries = view?.entries
  const cards: Card[] | null = useMemo(() => {
    if (self) {
      return [...pickShowcase(Object.values(recipes), showcasePrefs({ showFavorites: showFav, showRatings: showRated })).values()].map((p) => ({
        id: p.recipe.id,
        title: p.recipe.title,
        image: p.recipe.image ?? null,
        color: p.recipe.imageColor ?? null,
        favorite: p.favorite,
        rating: p.rating,
        updatedAt: p.recipe.updatedAt,
      }))
    }
    return entries ? entries.map(entryCard) : null
  }, [self, recipes, showFav, showRated, entries])
  const favs = useMemo(() => (cards ?? []).filter((c) => c.favorite), [cards])
  // my own: the sample recipes' hearts and stars came with the app, so they stay off (say so when it matters)
  const hasSampleHearts = useMemo(
    () => self && Object.values(recipes).some((r) => isUntouchedSample(r) && (r.favorite || (r.rating ?? 0) > 0)),
    [self, recipes],
  )
  const rated = useMemo(() => (cards ?? []).filter((c) => c.rating != null).sort((a, b) => b.rating! - a.rating! || b.updatedAt - a.updatedAt), [cards])
  const [picked, setPicked] = useState<Tab | null>(null)
  const tab: Tab = picked ?? (favs.length || !rated.length ? 'favorites' : 'rated')
  const [dir, setDir] = useState(1)
  const showcaseRef = useRef<HTMLElement>(null)
  const betweenRef = useRef<HTMLElement>(null)
  const pickTab = (t: Tab, scroll = false) => {
    if (scroll) showcaseRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    if (t === tab) return
    buzz('selection')
    setDir(t === 'rated' ? 1 : -1)
    setPicked(t)
  }

  // ---- Chrome ----
  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [150, 210], [0, 1])
  const bar = useRef<HTMLDivElement>(null)
  useMotionValueEvent(barBg, 'change', (v) => bar.current?.classList.toggle('solid', v > 0.5))
  const [sheet, setSheet] = useState<null | 'send' | 'more' | 'block'>(null)

  // ---- Sending, and the flight into their avatar ----
  const avatarRef = useRef<HTMLSpanElement>(null)
  const miniRef = useRef<HTMLSpanElement>(null)
  const [flight, setFlight] = useState<FlightPlan | null>(null)
  const [sending, setSending] = useState<{ total: number; done: number; result: null | 'ok' | 'failed' } | null>(null)

  /** The avatar the cards fly into: the big one, or the bar's when it has scrolled away. */
  const target = (): { el: HTMLElement; x: number; y: number } | null => {
    const big = avatarRef.current
    const r = big?.getBoundingClientRect()
    if (big && r && (wide || r.top > (bar.current?.getBoundingClientRect().bottom ?? 0))) return { el: big, x: r.left + r.width / 2, y: r.top + r.height / 2 }
    const mini = miniRef.current
    const m = mini?.getBoundingClientRect()
    return mini && m ? { el: mini, x: m.left + m.width / 2, y: m.top + m.height / 2 } : null
  }
  const bump = (el: HTMLElement | null) => {
    if (!el || reduce) return
    void animate(el, { scale: [1, 1.13, 1] }, { duration: 0.34, ease: [0.22, 1, 0.36, 1] })
    el.parentElement?.querySelector('.pf-ripple')?.animate(
      [{ transform: 'scale(1)', opacity: 0.75 }, { transform: 'scale(1.55)', opacity: 0 }],
      { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }

  const send = async (list: Recipe[], note: string | null, from: DOMRect[]) => {
    setSheet(null)
    if (!list.length) return
    buzz('medium')
    const started = performance.now()
    let landsAt = 0
    const t = target()
    if (!reduce && t && from.length) {
      // Fewer flyers than recipes when there are many: the stack's own cards, then the top one again.
      const items = list.slice(-6).map((r, i, a) => ({ image: r.image ?? null, color: r.imageColor ?? null, from: from[Math.min(i - (a.length - from.length), from.length - 1)] ?? from[from.length - 1] }))
      setFlight({ key: Date.now(), items, to: { x: t.x, y: t.y } })
      landsAt = started + flightMs(items.length)
    }
    setOutgoing({ since: Date.now(), list: list.map((r) => ({ id: r.id, title: r.title, image: r.image ?? null, color: r.imageColor ?? null })) })
    setSending({ total: list.length, done: 0, result: null })

    let ok = 0
    let queued = 0
    const failed: string[] = []
    for (const r of list) {
      try {
        const res = await social.sendRecipe(r, [uid], list.length === 1 ? note : null)
        if (res.sent.length) ok++
        else if (res.queued.length) queued++
        else failed.push(res.failed[0]?.message ?? 'Couldn’t send it.')
      } catch (err) {
        failed.push(friendlyMessage(err) ?? 'Couldn’t send it.')
        // offline or signed out: the rest would fail the same way
        break
      }
      setSending((s) => s && { ...s, done: s.done + 1 })
    }
    // With several recipes, the note goes once, as a message after the cards.
    if (list.length > 1 && note && ok + queued > 0) void social.sendText(uid, note).catch(() => {})
    const good = ok + queued
    // The news waits for the last card to land in their avatar (a fast connection beats the flight).
    const wait = landsAt - performance.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    if (good) {
      buzz('success')
      toast(
        {
          text: queued && !ok ? `Sending to ${short} when you’re back online` : `Sent ${plural(good, 'recipe')} to ${short}`,
          icon: 'check',
          action: { label: 'Chat', run: () => openChat(uid) },
        },
        4000,
      )
    }
    if (failed.length) {
      buzz('error')
      const n = list.length - good
      setTimeout(() => toast({ text: `Couldn’t send ${plural(n, 'recipe')}. ${failed[0]}`, icon: 'info' }, 5000), good ? 1600 : 0)
    }
    setSending((s) => s && { ...s, done: s.total, result: failed.length && !good ? 'failed' : 'ok' })
    setTimeout(() => setSending(null), 1900)
    await refreshSent(uid)
    setOutgoing({ since: 0, list: [] })
  }

  const message = () => {
    buzz('light')
    const below = useNav.getState().stack.at(-2)?.route
    if (below?.name === 'chat' && below.uid === uid) nav.pop()
    else openChat(uid)
  }
  const toggleFriend = () => {
    if (!person) return
    if (friend) void removeFriendNow(friend, short)
    else void addFriendNow(person)
  }
  const block = async () => {
    setSheet(null)
    buzz('warning')
    try {
      await social.block(uid)
      toast({ text: `${short} is blocked`, icon: 'check', action: { label: 'Undo', run: () => void social.unblock(uid).catch(() => {}) } }, 5000)
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t block. Try again.', icon: 'info' })
    }
  }
  const unblock = async () => {
    setSheet(null)
    buzz('light')
    try {
      await social.unblock(uid)
      toast({ text: `Unblocked ${short}`, icon: 'check' })
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t unblock. Try again.', icon: 'info' })
    }
  }

  // ---- The page ----
  const hero = (
    <Hero
      uid={uid}
      person={person}
      self={self}
      friendSince={friend?.addedAt ?? null}
      isFriend={!!friend}
      blocked={blocked}
      avatarRef={avatarRef}
      sending={sending}
      onSend={() => setSheet('send')}
      onMessage={message}
      onFriend={toggleFriend}
      onUnblock={unblock}
    />
  )
  // They haven't added me: their favourites can't show, so the note saying why comes first, in place of the numbers.
  const locked = !self && view?.why === 'locked'
  const stats = !locked && (
    <Stats
      items={[
        { k: 'fav', icon: <Heart size={15} fill="currentColor" strokeWidth={0} />, n: cards ? favs.length : null, label: 'Favourites', tint: 'var(--heart)', on: () => pickTab('favorites', true) },
        { k: 'rated', icon: <Star size={15} fill="currentColor" strokeWidth={0} />, n: cards ? rated.length : null, label: 'Rated', tint: 'var(--gold)', on: () => pickTab('rated', true) },
        ...(self
          ? []
          : [
              {
                k: 'shared',
                icon: <Send size={14} />,
                n: view?.sent ? fromThem.length + fromMe.length + pending.length : null,
                label: 'Shared',
                tint: 'var(--accent)',
                on: () => betweenRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }),
              },
            ]),
      ]}
    />
  )
  const between = !self && !blocked && (
    <Between
      sectionRef={betweenRef}
      short={short}
      fromThem={fromThem}
      fromMe={fromMe}
      loading={!view?.sent}
      outgoing={pending}
      onSend={() => setSheet('send')}
    />
  )
  const showcase = !blocked && (
    <Showcase
      sectionRef={showcaseRef}
      uid={uid}
      self={self}
      short={short}
      cards={cards}
      favs={favs}
      rated={rated}
      tab={tab}
      dir={dir}
      onTab={(t) => pickTab(t)}
      why={self ? null : (view?.why ?? null)}
      loading={!self && !!view?.loading && !view?.entries}
      prefs={prefs}
      recipes={recipes}
      samplesHidden={self && hasSampleHearts}
    />
  )

  return (
    <>
      {wide ? (
        <div className="pf-wide">
          <aside className="pf-side scroll-y">
            {hero}
            {stats}
            {between}
          </aside>
          <main className="pf-main scroll-y">{showcase}</main>
        </div>
      ) : (
        <div className="pf-scroll scroll-y" ref={scroller}>
          {hero}
          {stats}
          {locked ? showcase : between}
          {locked ? between : showcase}
        </div>
      )}

      <div className={`pf-bar ${wide ? 'pf-bar-float' : ''}`} ref={bar}>
        {!wide && <motion.div className="pf-bar-bg" style={{ opacity: barBg }} />}
        <BackButton />
        {!wide && (
          <motion.span className="pf-bar-who" style={{ opacity: barBg }}>
            <span className="pf-bump" ref={miniRef}>
              <PersonAvatar uid={uid} person={person ?? null} size={30} />
            </span>
            <b>{self ? 'You' : name}</b>
          </motion.span>
        )}
        {!self ? (
          <button type="button" className="icon-btn pf-btn" aria-label="More" onClick={() => setSheet('more')}>
            <MoreHorizontal size={22} strokeWidth={2.4} />
          </button>
        ) : (
          <span style={{ width: 44 }} />
        )}
      </div>

      {flight && (
        <Flight
          key={flight.key}
          plan={flight}
          onLand={() => {
            buzz('light')
            bump(target()?.el ?? null)
          }}
          onDone={() => setFlight(null)}
        />
      )}

      {!self && (
        <>
          <OnDemand open={sheet === 'send'}>
            <SendRecipesSheet open={sheet === 'send'} onClose={() => setSheet(null)} name={short} sentIds={sentIds} onSend={send} />
          </OnDemand>
          <OnDemand open={sheet === 'more'}>
            <Sheet open={sheet === 'more'} onClose={() => setSheet(null)}>
              <div className="menu">
                {!blocked && (
                  <>
                    <MenuItem icon={<Send size={20} />} label="Send recipes" onClick={() => setSheet('send')} />
                    <MenuItem icon={<MessageCircle size={20} />} label={`Message ${short}`} onClick={() => { setSheet(null); message() }} />
                    {friend ? (
                      <MenuItem icon={<UserMinus size={20} />} label="Remove from friends" onClick={() => { setSheet(null); toggleFriend() }} />
                    ) : (
                      person && <MenuItem icon={<UserPlus size={20} />} label={`Add ${short} to friends`} onClick={() => { setSheet(null); toggleFriend() }} />
                    )}
                  </>
                )}
                {blocked ? (
                  <MenuItem icon={<ShieldOff size={20} />} label={`Unblock ${short}`} onClick={unblock} />
                ) : (
                  <MenuItem icon={<UserX size={20} />} label={`Block ${short}`} danger onClick={() => setSheet('block')} />
                )}
              </div>
            </Sheet>
          </OnDemand>
          <OnDemand open={sheet === 'block'}>
            <Sheet open={sheet === 'block'} onClose={() => setSheet(null)} title={`Block ${short}?`}>
              <p className="pf-sheet-note">
                {short} won’t be able to message you or send you recipes, won’t see your favourites, and your chat will be hidden. They aren’t
                told. You can unblock them from your inbox.
              </p>
              <div className="pf-sheet-actions">
                <button type="button" className="btn btn-soft btn-block" onClick={() => setSheet(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-block pf-danger" onClick={block}>
                  <UserX size={18} /> Block
                </button>
              </div>
            </Sheet>
          </OnDemand>
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Who they are
// ---------------------------------------------------------------------------

function Hero({ uid, person, self, friendSince, isFriend, blocked, avatarRef, sending, onSend, onMessage, onFriend, onUnblock }: {
  uid: string
  person: Profile | null | undefined
  self: boolean
  friendSince: number | null
  isFriend: boolean
  blocked: boolean
  avatarRef: RefObject<HTMLSpanElement | null>
  sending: { total: number; done: number; result: null | 'ok' | 'failed' } | null
  onSend: () => void
  onMessage: () => void
  onFriend: () => void
  onUnblock: () => void
}) {
  const reduce = useReduceMotion()
  const short = shortName(person, '…')
  const rise = (d: number) =>
    reduce ? {} : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { ...spring.settle, delay: d } }
  return (
    <header className="pf-hero">
      <motion.span
        className="pf-avatar"
        initial={reduce ? false : { opacity: 0, scale: 0.86 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: 'spring', stiffness: 380, damping: 26 }}
      >
        <span className="pf-halo" aria-hidden />
        <span className="pf-ripple" aria-hidden />
        <span className="pf-bump" ref={avatarRef}>
          <PersonAvatar uid={uid} person={person ?? null} size={104} />
        </span>
        <SendRing sending={sending} />
      </motion.span>
      <motion.h1 className="display pf-name" {...rise(0.04)}>
        {person === undefined ? ' ' : self ? displayName(person, 'You') : displayName(person)}
      </motion.h1>
      <motion.p className="pf-sub" {...rise(0.07)}>
        {person?.handle && <span className="pf-handle">@{person.handle}</span>}
        {self ? (
          <span className="pf-pill">
            <Eye size={13} strokeWidth={2.6} /> How your friends see you
          </span>
        ) : isFriend ? (
          <span className="pf-pill on" title={friendSince ? `In your friends since ${monthYear(friendSince)}` : undefined}>
            <UserCheck size={13} strokeWidth={2.6} /> {friendsFor(friendSince)}
          </span>
        ) : person === null ? (
          <span className="pf-pill">Account not found</span>
        ) : null}
      </motion.p>

      {self ? null : blocked ? (
        <motion.div className="pf-blocked" {...rise(0.1)}>
          <p>
            <UserX size={16} /> You blocked {short}. They can’t message you or send you recipes.
          </p>
          <button type="button" className="btn btn-soft" onClick={onUnblock}>
            Unblock
          </button>
        </motion.div>
      ) : (
        <motion.div className="pf-actions" {...rise(0.1)}>
          <button type="button" className="btn btn-primary pf-send" onClick={() => { buzz('light'); onSend() }} disabled={!person}>
            <Send size={18} /> Send recipes
          </button>
          <button type="button" className="btn btn-soft pf-act" onClick={onMessage} aria-label={`Message ${short}`}>
            <MessageCircle size={19} />
            <span className="pf-act-label">Message</span>
          </button>
          <button
            type="button"
            className={`btn btn-soft pf-act pf-friend ${isFriend ? 'on' : ''}`}
            onClick={onFriend}
            disabled={!person}
            aria-label={isFriend ? `${short} is in your friends. Remove` : `Add ${short} to friends`}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={isFriend ? 'on' : 'off'}
                style={{ display: 'grid' }}
                initial={reduce ? { opacity: 0 } : { scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={reduce ? { opacity: 0 } : { scale: 0.4, opacity: 0 }}
                transition={spring.pop}
              >
                {isFriend ? <UserCheck size={19} /> : <UserPlus size={19} />}
              </motion.span>
            </AnimatePresence>
            <span className="pf-act-label">{isFriend ? 'Friends' : 'Add'}</span>
          </button>
        </motion.div>
      )}
    </header>
  )
}

/** Around the avatar while recipes go out: fills as each is sent, then a tick (or not) in the corner. */
function SendRing({ sending }: { sending: { total: number; done: number; result: null | 'ok' | 'failed' } | null }) {
  const R = 60
  const C = 2 * Math.PI * R
  const p = sending ? Math.max(0.06, sending.done / Math.max(1, sending.total)) : 0
  return (
    <AnimatePresence>
      {sending && (
        <motion.span key="ring" className={`pf-ring ${sending.result ?? ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.3 } }}>
          <svg viewBox="0 0 132 132" aria-hidden>
            <circle cx="66" cy="66" r={R} className="pf-ring-track" />
            <circle cx="66" cy="66" r={R} className="pf-ring-fill" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - p) }} />
          </svg>
          <AnimatePresence>
            {sending.result === 'ok' && (
              <motion.span className="pf-ring-tick" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.pop}>
                <Check size={16} strokeWidth={3.2} />
              </motion.span>
            )}
          </AnimatePresence>
          <span className="sr-only" role="status">
            {sending.result === 'ok' ? 'Sent' : sending.result === 'failed' ? 'Not sent' : `Sending ${sending.done + 1} of ${sending.total}`}
          </span>
        </motion.span>
      )}
    </AnimatePresence>
  )
}

function Stats({ items }: { items: { k: string; icon: ReactNode; n: number | null; label: string; tint: string; on: () => void }[] }) {
  return (
    <div className="pf-stats" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((s, i) => (
        <button
          key={s.k}
          type="button"
          className="pf-stat enter-stagger"
          style={{ '--i': i + 2, '--t': s.tint } as CSSProperties}
          onClick={() => {
            buzz('selection')
            s.on()
          }}
        >
          <b className="display">{s.n ?? '–'}</b>
          <span>
            {s.icon}
            {s.label}
          </span>
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Between you
// ---------------------------------------------------------------------------

function Between({ sectionRef, short, fromThem, fromMe, loading, outgoing, onSend }: {
  sectionRef: RefObject<HTMLElement | null>
  short: string
  fromThem: Between[]
  fromMe: Between[]
  loading: boolean
  outgoing: Outgoing[]
  onSend: () => void
}) {
  const recipes = useData((s) => s.recipes)
  return (
    <section className="pf-section" ref={sectionRef}>
      <h2 className="pf-h display">Between you</h2>
      <div className="pf-strip-head">
        <span>From {short}</span>
        {fromThem.length > 0 && <span className="faint">{fromThem.length}</span>}
      </div>
      {fromThem.length ? (
        <div className="pf-strip scroll-x">
          {fromThem.map((it, i) =>
            it.kind === 'share' ? (
              <ShareTile key={it.share.id} share={it.share} i={i} saved={!!savedCopyOf(recipes, it.share) || !!it.share.savedAt} savedLabel="Saved" />
            ) : (
              <CookbookTile key={it.cb.id} cb={it.cb} shares={it.shares} i={i} saved={cookbookSaved(it.shares, recipes)} savedLabel="Saved" />
            ),
          )}
        </div>
      ) : (
        <p className="pf-quiet">Nothing from {short} yet.</p>
      )}

      <div className="pf-strip-head">
        <span>From you</span>
        {fromMe.length + outgoing.length > 0 && <span className="faint">{fromMe.length + outgoing.length}</span>}
      </div>
      <div className="pf-strip scroll-x">
        <button type="button" className="pf-tile pf-tile-add press" onClick={() => { buzz('light'); onSend() }}>
          <span className="pf-tile-img">
            <Plus size={26} strokeWidth={2.4} />
          </span>
          <b>Send recipes</b>
        </button>
        <AnimatePresence initial={false}>
          {outgoing.map((o) => (
            <motion.div
              key={'out-' + o.id}
              className="pf-tile pending"
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.15 } }}
              transition={spring.pop}
            >
              <span className="pf-tile-img">
                <RecipeImage image={o.image} color={o.color ?? undefined} />
                <span className="pf-tile-badge">
                  <Spinner size={13} />
                </span>
              </span>
              <b>{o.title}</b>
              <span className="pf-tile-sub">Sending…</span>
            </motion.div>
          ))}
        </AnimatePresence>
        {fromMe.map((it, i) =>
          it.kind === 'share' ? (
            <ShareTile key={it.share.id} share={it.share} i={i} saved={!!it.share.savedAt} savedLabel={`${short} saved it`} />
          ) : (
            <CookbookTile key={it.cb.id} cb={it.cb} shares={it.shares} i={i} saved={!!it.cb.savedAt} savedLabel={`${short} saved it`} />
          ),
        )}
        {loading && !fromMe.length && !outgoing.length && <span className="pf-tile pf-tile-skel" aria-hidden />}
      </div>
    </section>
  )
}

function ShareTile({ share, i, saved, savedLabel }: { share: Share; i: number; saved: boolean; savedLabel: string }) {
  const [cls] = useState(() => (i < 6 ? 'enter-stagger' : ''))
  return (
    <button
      type="button"
      className={`pf-tile press ${cls}`}
      style={{ '--i': i + 3 } as CSSProperties}
      onClick={() => {
        buzz('light')
        nav.push({ name: 'shared', id: share.id })
      }}
    >
      <span className="pf-tile-img">
        <RecipeImage image={share.thumb ?? share.image ?? share.recipe.image} color={share.imageColor ?? undefined} />
        {saved && (
          <span className="pf-tile-badge done" title={savedLabel}>
            <Check size={13} strokeWidth={3} />
          </span>
        )}
      </span>
      <b>{share.title}</b>
      <span className="pf-tile-sub">{ago(share.createdAt)}</span>
    </button>
  )
}

/** A cookbook that went between you: its volume on a lit tile, opening its page. */
function CookbookTile({ cb, shares, i, saved, savedLabel }: { cb: CookbookShare; shares: Share[]; i: number; saved: boolean; savedLabel: string }) {
  const [cls] = useState(() => (i < 6 ? 'enter-stagger' : ''))
  return (
    <button
      type="button"
      className={`pf-tile pf-tile-book press ${cls}`}
      style={{ '--i': i + 3, ...tint(cb.color ?? '#9d7fff') } as CSSProperties}
      onClick={() => {
        buzz('light')
        openCookbookShare(cb.id)
      }}
    >
      <span className="pf-tile-img">
        <CookbookVolume book={cb} covers={coversOf(shares)} count={cb.count} className="pf-tile-vol" />
        {saved && (
          <span className="pf-tile-badge done" title={savedLabel}>
            <Check size={13} strokeWidth={3} />
          </span>
        )}
      </span>
      <b>{cb.name}</b>
      <span className="pf-tile-sub">
        {recipeCount(cb.count)} · {ago(cb.createdAt)}
      </span>
    </button>
  )
}

// ---------------------------------------------------------------------------
// Favourites and ratings
// ---------------------------------------------------------------------------

function Showcase({ sectionRef, uid, self, short, cards, favs, rated, tab, dir, onTab, why, loading, prefs, recipes, samplesHidden }: {
  sectionRef: RefObject<HTMLElement | null>
  uid: string
  self: boolean
  short: string
  cards: Card[] | null
  favs: Card[]
  rated: Card[]
  tab: Tab
  dir: number
  onTab: (t: Tab) => void
  why: 'locked' | 'setup' | 'offline' | null
  loading: boolean
  prefs: { favorites: boolean; ratings: boolean }
  recipes: Record<ID, Recipe>
  samplesHidden: boolean
}) {
  const list = tab === 'favorites' ? favs : rated
  const publish = useShowcase((s) => s.status)
  const enter = useCardEnter()

  let body: ReactNode
  if (why === 'locked') {
    body = (
      <div className="pf-note-card">
        <span className="pf-note-orb">
          <Lock size={22} />
        </span>
        <p>
          <b>{short}’s favourites and ratings appear here once they add you as a friend.</b>
          <span>You can still send each other recipes.</span>
        </p>
      </div>
    )
  } else if (why === 'setup') {
    body = <p className="pf-quiet pf-quiet-line">Favourites and ratings aren’t available yet.</p>
  } else if (why === 'offline' && !cards) {
    body = (
      <p className="pf-quiet pf-quiet-line">
        <CloudOff size={16} /> Couldn’t load their favourites right now.
        <button type="button" className="pf-retry" onClick={() => void loadProfile(uid, true)}>
          <RefreshCw size={14} /> Try again
        </button>
      </p>
    )
  } else if (loading || !cards) {
    body = <SkeletonGrid />
  } else {
    body = (
      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div key={tab} custom={dir} variants={SLIDE} initial="enter" animate="center" exit="exit" transition={spring.settle}>
          {list.length ? (
            <div className="pf-grid">
              {list.map((c, i) => (
                <ShowcaseCard key={c.id} c={c} i={i} enter={enter} owner={uid} self={self} saved={!self && !!copyOf(recipes, uid, c.id)} showStars={tab === 'rated'} />
              ))}
            </div>
          ) : (
            <p className="pf-quiet pf-quiet-line">
              {self
                ? tab === 'favorites'
                  ? prefs.favorites
                    ? 'No favourites to show yet. Tap the heart on a recipe and it shows here.'
                    : 'Your favourites are hidden from friends.'
                  : prefs.ratings
                    ? 'No ratings to show yet. Rate a recipe and it shows here, stars and all.'
                    : 'Your ratings are hidden from friends.'
                : tab === 'favorites'
                  ? `No favourites from ${short} yet.`
                  : `${short} hasn’t rated anything yet.`}
            </p>
          )}
          {samplesHidden && <p className="pf-quiet pf-fine">The sample recipes that came with the app stay off your profile.</p>}
        </motion.div>
      </AnimatePresence>
    )
  }

  const showTabs = why !== 'locked' && why !== 'setup' && !(why === 'offline' && !cards)
  return (
    <section className="pf-section pf-showcase" ref={sectionRef}>
      {self && <SelfNote prefs={prefs} publish={publish} />}
      {showTabs ? (
        <div className="seg pf-seg" role="tablist" aria-label="Favourites and ratings">
          {(
            [
              ['favorites', 'Favourites', favs.length, <Heart key="h" size={14} fill="currentColor" strokeWidth={0} />],
              ['rated', 'Rated', rated.length, <Star key="s" size={14} fill="currentColor" strokeWidth={0} />],
            ] as const
          ).map(([k, label, n, icon]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => onTab(k)}>
              {tab === k && <motion.span layoutId={`pf-seg-${uid}`} className="seg-pill" transition={spring.pill} />}
              <span className={`pf-seg-label ${k}`}>
                {icon}
                {label}
                {cards && n > 0 && <span className="pf-seg-n">{n}</span>}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <h2 className="pf-h display">Favourites and ratings</h2>
      )}
      {body}
    </section>
  )
}

/** My own profile: what's on show, who sees it, and where to change it. */
function SelfNote({ prefs, publish }: { prefs: { favorites: boolean; ratings: boolean }; publish: string }) {
  const shown = [prefs.favorites && 'favourites', prefs.ratings && 'ratings'].filter(Boolean) as string[]
  const status =
    publish === 'setup'
      ? 'Friends can’t see these yet: the updated security rules aren’t published.'
      : publish === 'working'
        ? 'Updating what friends see…'
        : publish === 'waiting'
          ? 'Friends see these once sync is set up on this device.'
          : publish === 'offline'
            ? 'Friends see your latest changes once you’re back online.'
            : null
  return (
    <div className="pf-self">
      <p>
        <Lock size={15} strokeWidth={2.4} />
        <span>
          {shown.length ? (
            <>
              Only friends you’ve added see your {listNames(shown)}. Your notes never leave your recipes.
            </>
          ) : (
            <>Your favourites and ratings are private. Turn them on in Settings to show friends.</>
          )}
          {status && <em>{status}</em>}
        </span>
      </p>
      <button
        type="button"
        className="btn btn-soft pf-self-btn"
        onClick={() => {
          buzz('light')
          const below = useNav.getState().stack.at(-2)?.route
          if (below?.name === 'settings') nav.pop()
          else nav.push({ name: 'settings' })
        }}
      >
        <SlidersHorizontal size={16} /> Change what’s shown
      </button>
    </div>
  )
}

function ShowcaseCard({ c, i, enter, owner, self, saved, showStars }: {
  c: Card
  i: number
  enter: 'stagger' | 'fade' | 'none'
  owner: string
  self: boolean
  saved: boolean
  showStars: boolean
}) {
  const origin = self ? 'pfme' : 'pf'
  const layoutId = `img-${origin}-${c.id}`
  const [cls] = useState(() => (enter === 'stagger' && i < 10 ? 'enter-stagger' : enter === 'fade' ? 'enter-fade' : ''))
  const open = () => {
    buzz('light')
    if (self) nav.openRecipe(c.id, origin)
    else nav.push({ name: 'showcase', uid: owner, id: c.id, origin })
  }
  return (
    <div className={`pf-card ${cls}`} style={{ '--i': i } as CSSProperties}>
      <button type="button" className="pf-card-hit press" onClick={open}>
        <motion.span layoutId={layoutId} data-origin={layoutId} className="pf-card-img" style={{ borderRadius: 17 }} transition={spring.morph}>
          <RecipeImage image={c.image} color={c.color ?? undefined} alt="" />
        </motion.span>
        <span className="pf-card-text">
          <b>{c.title}</b>
          {showStars && c.rating ? <MiniStars n={c.rating} /> : c.rating ? <MiniStars n={c.rating} small /> : <span className="pf-card-sub">Favourite</span>}
        </span>
      </button>
      {c.favorite && (
        <span className="pf-card-heart" aria-label="Favourite">
          <Heart size={14} fill="currentColor" strokeWidth={0} />
        </span>
      )}
      {saved && (
        <span className="pf-card-saved">
          <Check size={12} strokeWidth={3.2} /> Saved
        </span>
      )}
    </div>
  )
}

function SkeletonGrid() {
  return (
    <div className="pf-grid" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="pf-card pf-card-skel" style={{ '--i': i } as CSSProperties}>
          <span className="pf-card-img" />
          <span className="pf-skel-line" />
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The flight: picked cards arc into their avatar
// ---------------------------------------------------------------------------

function Flight({ plan, onLand, onDone }: { plan: FlightPlan; onLand: () => void; onDone: () => void }) {
  const root = overlayRoot()
  const box = root.getBoundingClientRect()
  const last = plan.items.length - 1
  return createPortal(
    <div className="pf-flight" style={{ pointerEvents: 'none' }} aria-hidden>
      {plan.items.map((it, i) => (
        <Flyer
          key={i}
          i={i}
          item={it}
          to={{ x: plan.to.x - box.left, y: plan.to.y - box.top }}
          off={{ x: box.left, y: box.top }}
          width={box.width}
          onLand={() => {
            onLand()
            if (i === last) onDone()
          }}
        />
      ))}
    </div>,
    root,
  )
}

const FLY = { delay: 0.08, step: 0.075, duration: 0.72 }
/** When the last of n flyers lands (ms after launch). */
const flightMs = (n: number) => (FLY.delay + (n - 1) * FLY.step + FLY.duration) * 1000

function Flyer({ i, item, to, off, width, onLand }: {
  i: number
  item: FlightPlan['items'][number]
  to: { x: number; y: number }
  off: { x: number; y: number }
  width: number
  onLand: () => void
}) {
  const f = item.from
  const left = f.left - off.x
  const top = f.top - off.y
  const dx = to.x - (left + f.width / 2)
  const dy = to.y - (top + f.height / 2)
  // A swoop: a curve bowed to one side (alternating, so the cards fan out and meet again in the avatar), the card
  // swelling a little as it lifts off and shrinking into the avatar as it arrives.
  const len = Math.hypot(dx, dy) || 1
  const bow = Math.min(170, len * 0.34) * (i % 2 ? 1 : -1)
  // (kept on screen: a card starting near an edge bows the other way less)
  const startX = left + f.width / 2
  const cx = Math.max(40 - startX, Math.min(width - 40 - startX, dx / 2 + (-dy / len) * bow))
  const cy = dy / 2 + (dx / len) * bow
  const turn = (i % 2 ? 1 : -1) * (14 + i * 5)
  const p = useMotionValue(0)
  const transform = useTransform(p, (t) => {
    const u = 1 - t
    const x = 2 * u * t * cx + t * t * dx
    const y = 2 * u * t * cy + t * t * dy
    // it puffs up as it lifts off the stack, then shrinks into the avatar
    const scale = (1 + 0.75 * Math.sin(Math.PI * t)) * (1 - 0.85 * t * t)
    return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${(turn * t).toFixed(1)}deg) scale(${scale.toFixed(3)})`
  })
  const opacity = useTransform(p, [0, 0.82, 1], [1, 1, 0.25])
  const land = useRef(onLand)
  useLayoutEffect(() => {
    land.current = onLand
  })
  useEffect(() => {
    let live = true
    const a = animate(p, 1, { duration: FLY.duration, delay: FLY.delay + i * FLY.step, ease: [0.45, 0, 0.2, 1] })
    void a.then(() => live && land.current())
    return () => {
      live = false
      a.stop()
    }
  }, [p, i])
  return (
    <motion.div className="pf-flyer" style={{ left, top, width: f.width, height: f.height, transform, opacity }}>
      <RecipeImage image={item.image} color={item.color ?? undefined} />
    </motion.div>
  )
}
