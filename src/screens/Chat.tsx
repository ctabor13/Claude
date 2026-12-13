// A one-to-one chat: text messages, recipe cards and cookbook cards, live. The newest message sits at the bottom (a column-reverse
// scroller keeps it anchored there as messages arrive and the keyboard opens).
import { motion } from 'motion/react'
import { ArrowLeft, ArrowUp, BookOpen, Check, ChefHat, Clock, MoreHorizontal, ShieldOff, UserMinus, UserPlus, UserRound, UserX } from 'lucide-react'
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { friendlyMessage, useAuth } from '../lib/cloud'
import {
  LIMITS, chatIdFor, cleanMessage, cookbookSaved, displayName, openCookbookShare, openProfile, recipeCount, setActiveChat, sharesIn, shortName, social,
  useSocial, type CookbookRef, type Message,
} from '../lib/cloud/social'
import { useData } from '../store/data'
import { tint } from '../components/Volume'
import { CookbookVolume } from '../components/social/CookbookCard'
import { OnDemand, Sheet } from '../components/Sheet'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { MenuItem } from './RecipeDetail'
import { PersonAvatar } from '../components/social/People'
import { addFriendNow, removeFriendNow } from '../components/social/actions'
import { usePerson } from '../components/social/usePeople'
import { clock, dayLabel, daysBetween } from '../components/social/time'
import { preloadProfile } from './ProfileEntry'
import { preloadSharedCookbook } from './SharedCookbookEntry'
import './Chat.css'

const PAGE = 40
/** messages from one person this close together form a group (one tail, one time) */
const GROUP_MS = 5 * 60_000

export function ChatScreen({ uid }: { uid: string }) {
  const me = useAuth((s) => (s.status === 'signedIn' ? (s.user?.uid ?? null) : null))
  const p = usePerson(uid)
  const chatId = me ? chatIdFor(me, uid) : null
  const chat = useSocial((s) => (chatId ? s.chats[chatId] : undefined))
  const blocked = useSocial((s) => !!s.blocked[uid])
  const friend = useSocial((s) => s.friends[uid])
  const [count, setCount] = useState(PAGE)
  const [msgs, setMsgs] = useState<Message[] | null>(null)
  const [more, setMore] = useState(false)
  const [sheet, setSheet] = useState<null | 'more' | 'block'>(null)
  const exists = !!chat

  // Messages, live, once the chat exists (its first message creates it).
  useEffect(() => {
    if (!chatId || !exists) return
    return social.watchMessages(chatId, count, (m, hasMore) => {
      setMsgs(m)
      setMore(hasMore)
    })
  }, [chatId, exists, count])

  // Their profile is a tap on the header away (and a cookbook card on one of the messages).
  useEffect(() => {
    preloadProfile()
    preloadSharedCookbook()
  }, [])

  // While this chat is open its messages are read as they arrive (and no toast pops for them).
  useEffect(() => {
    if (!chatId) return
    setActiveChat(chatId)
    return () => setActiveChat(null)
  }, [chatId])

  // Older messages load when the top comes into view.
  const top = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = top.current
    if (!el || !more) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setCount((c) => c + PAGE), { root: scroller.current, rootMargin: '240px 0px 0px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [more, msgs])

  // Messages that arrive after the first screenful animate in.
  const [firstIds, setFirstIds] = useState<Set<string> | null>(null)
  if (msgs && !firstIds) setFirstIds(new Set(msgs.map((m) => m.id)))

  const items = useMemo(() => layout(msgs ?? []), [msgs])
  const lastMine = msgs?.findLast((m) => m.from === me)
  const seen = !!lastMine && !lastMine.pending && (chat?.lastRead[uid] ?? 0) >= lastMine.at && msgs?.at(-1)?.id === lastMine.id
  const name = p === undefined ? '' : displayName(p)

  const block = async () => {
    setSheet(null)
    buzz('warning')
    try {
      await social.block(uid)
      toast({ text: `${shortName(p)} is blocked`, icon: 'check', action: { label: 'Undo', run: () => void social.unblock(uid).catch(() => {}) } }, 5000)
      nav.pop()
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t block. Try again.', icon: 'info' })
    }
  }
  const unblock = async () => {
    setSheet(null)
    buzz('light')
    try {
      await social.unblock(uid)
      toast({ text: `Unblocked ${shortName(p)}`, icon: 'check' })
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t unblock. Try again.', icon: 'info' })
    }
  }

  return (
    <>
      <div className="chat-scroll scroll-y" ref={scroller}>
        <div className="chat-bottom-pad" />
        {seen && <p className="chat-seen">Seen</p>}
        {items
          .slice()
          .reverse()
          .map((it) =>
            it.kind === 'day' ? (
              <p key={it.key} className="chat-day">
                <span>{dayLabel(it.at)}</span>
              </p>
            ) : (
              <Bubble key={it.m.id} m={it.m} mine={it.m.from === me} start={it.start} end={it.end} isNew={!!firstIds && !firstIds.has(it.m.id)} />
            ),
          )}
        {msgs !== null || !exists ? (
          <ChatIntro uid={uid} name={name} handle={p?.handle ?? null} loadingMore={more} topRef={top} hasMessages={!!msgs?.length} />
        ) : (
          <div className="chat-loading">
            <Spinner size={22} />
          </div>
        )}
      </div>

      <div className="chat-bar">
        <div className="chat-bar-bg" />
        <button type="button" className="icon-btn chat-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          className="chat-who"
          aria-label={`${name || 'Their'} profile`}
          onClick={() => {
            buzz('light')
            openProfile(uid)
          }}
        >
          <PersonAvatar uid={uid} size={36} />
          <span className="chat-who-text">
            <b>{name || ' '}</b>
            <span>{p?.handle ? '@' + p.handle : ' '}</span>
          </span>
        </button>
        <button type="button" className="icon-btn chat-btn" aria-label="More" onClick={() => setSheet('more')}>
          <MoreHorizontal size={22} strokeWidth={2.4} />
        </button>
      </div>

      {blocked ? (
        <div className="chat-foot chat-blocked">
          <p>
            <UserX size={17} /> You blocked {shortName(p)}. They can’t message you or send you recipes.
          </p>
          <button type="button" className="btn btn-soft" onClick={unblock}>
            Unblock
          </button>
        </div>
      ) : (
        me && <Composer other={uid} />
      )}

      <OnDemand open={sheet === 'more'}>
        <Sheet open={sheet === 'more'} onClose={() => setSheet(null)}>
          <div className="menu">
            <MenuItem
              icon={<UserRound size={20} />}
              label="View profile"
              onClick={() => {
                setSheet(null)
                openProfile(uid)
              }}
            />
            {!blocked &&
              (friend ? (
                <MenuItem
                  icon={<UserMinus size={20} />}
                  label="Remove from friends"
                  onClick={() => {
                    setSheet(null)
                    void removeFriendNow(friend, shortName(p))
                  }}
                />
              ) : (
                p && (
                  <MenuItem
                    icon={<UserPlus size={20} />}
                    label={`Add ${shortName(p)} to friends`}
                    onClick={() => {
                      setSheet(null)
                      void addFriendNow(p)
                    }}
                  />
                )
              ))}
            {blocked ? (
              <MenuItem icon={<ShieldOff size={20} />} label={`Unblock ${shortName(p)}`} onClick={unblock} />
            ) : (
              <MenuItem icon={<UserX size={20} />} label={`Block ${shortName(p)}`} danger onClick={() => setSheet('block')} />
            )}
          </div>
        </Sheet>
      </OnDemand>
      <OnDemand open={sheet === 'block'}>
        <Sheet open={sheet === 'block'} onClose={() => setSheet(null)} title={`Block ${shortName(p)}?`}>
          <p className="chat-sheet-note">
            {shortName(p)} won’t be able to message you or send you recipes, and this chat will be hidden. They aren’t told. You can unblock them from
            your inbox.
          </p>
          <div className="chat-sheet-actions">
            <button type="button" className="btn btn-soft btn-block" onClick={() => setSheet(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-block chat-danger" onClick={block}>
              <UserX size={18} /> Block
            </button>
          </div>
        </Sheet>
      </OnDemand>
    </>
  )
}

type Item = { kind: 'day'; key: string; at: number } | { kind: 'msg'; m: Message; start: boolean; end: boolean }

/** Day headings and sender groups, oldest first. */
function layout(msgs: Message[]): Item[] {
  const out: Item[] = []
  msgs.forEach((m, i) => {
    const prev = msgs[i - 1]
    const next = msgs[i + 1]
    const newDay = !prev || daysBetween(prev.at, m.at) !== 0
    if (newDay) out.push({ kind: 'day', key: 'd' + m.id, at: m.at })
    const card = (x: Message) => x.kind !== 'text'
    const start = newDay || prev.from !== m.from || m.at - prev.at > GROUP_MS || card(m) || card(prev)
    const end = !next || next.from !== m.from || next.at - m.at > GROUP_MS || daysBetween(m.at, next.at) !== 0 || card(m) || card(next)
    out.push({ kind: 'msg', m, start, end })
  })
  return out
}

function ChatIntro({ uid, name, handle, loadingMore, topRef, hasMessages }: {
  uid: string
  name: string
  handle: string | null
  loadingMore: boolean
  topRef: RefObject<HTMLDivElement | null>
  hasMessages: boolean
}) {
  if (loadingMore) {
    return (
      <div className="chat-loading" ref={topRef}>
        <Spinner size={20} />
      </div>
    )
  }
  return (
    <div className="chat-intro" ref={topRef}>
      <PersonAvatar uid={uid} size={hasMessages ? 56 : 76} />
      <b className="display">{name}</b>
      {handle && <span className="faint">@{handle}</span>}
      {!hasMessages && <p>Say hello, or send {name.split(' ')[0] || 'them'} a recipe from its page: Share, then Send to a friend.</p>}
    </div>
  )
}

const Bubble = memo(function Bubble({ m, mine, start, end, isNew }: { m: Message; mine: boolean; start: boolean; end: boolean; isNew: boolean }) {
  const cls = `chat-msg ${mine ? 'me' : 'them'} ${start ? 'start' : ''} ${end ? 'end' : ''} ${isNew ? 'in' : ''} ${m.pending ? 'pending' : ''}`
  const meta = end && (
    <span className="chat-meta">
      {m.pending ? (
        <>
          <Clock size={11} strokeWidth={2.6} /> Sending
        </>
      ) : (
        clock(m.at)
      )}
    </span>
  )
  if (m.kind === 'recipe' && m.share) {
    const share = m.share
    return (
      <div className={cls + ' card'}>
        <button
          type="button"
          className="chat-card press"
          onClick={() => {
            buzz('light')
            nav.push({ name: 'shared', id: share.id })
          }}
        >
          <span className="chat-card-img">
            <RecipeImage image={share.thumb ?? share.image} />
          </span>
          <span className="chat-card-text">
            <span className="chat-card-kicker">
              <ChefHat size={13} /> Recipe
            </span>
            <b className="display">{share.title}</b>
            <span className="chat-card-cta">{mine ? 'You sent this' : 'Tap to view and save'}</span>
          </span>
        </button>
        {m.text && <p className="chat-bubble">{linkify(m.text)}</p>}
        {meta}
      </div>
    )
  }
  if (m.kind === 'cookbook' && m.cookbook) {
    return (
      <div className={cls + ' card'}>
        <CookbookCard cb={m.cookbook} mine={mine} />
        {m.text && <p className="chat-bubble">{linkify(m.text)}</p>}
        {meta}
      </div>
    )
  }
  return (
    <div className={cls}>
      <p className="chat-bubble">{linkify(m.text)}</p>
      {meta}
    </div>
  )
})

/** A cookbook in the chat: its volume on a stage lit in its colour, what it is, and whether it's saved. */
function CookbookCard({ cb, mine }: { cb: CookbookRef; mine: boolean }) {
  const doc = useSocial((s) => s.cookbooks[cb.id])
  const shares = useSocial((s) => s.shares)
  const recipes = useData((s) => s.recipes)
  const saved = !mine && !!doc && cookbookSaved(sharesIn(doc, Object.values(shares)), recipes)
  return (
    <button
      type="button"
      className="chat-card cbx-card press"
      style={tint(cb.color ?? '#9d7fff')}
      onClick={() => {
        buzz('light')
        openCookbookShare(cb.id)
      }}
    >
      <span className="cbx-card-stage">
        <span className="cbx-card-glow" aria-hidden />
        <CookbookVolume book={cb} covers={cb.covers} count={cb.count} className="cbx-card-vol" sheen={0.55} />
      </span>
      <span className="chat-card-text">
        <span className="chat-card-kicker cbx-card-kicker">
          <BookOpen size={13} /> Cookbook · {recipeCount(cb.count)}
        </span>
        <b className="display">{cb.name}</b>
        <span className={`chat-card-cta ${saved ? 'cbx-card-saved' : ''}`}>
          {mine ? (
            'You sent this'
          ) : saved ? (
            <>
              <Check size={13} strokeWidth={3} /> Saved to your cookbooks
            </>
          ) : (
            'Tap to see it and save it'
          )}
        </span>
      </span>
    </button>
  )
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi
/** Web links in a message become tappable. */
function linkify(text: string): ReactNode {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0
    if (i > last) out.push(text.slice(last, i))
    out.push(
      <a key={i} href={m[0]} target="_blank" rel="noreferrer">
        {m[0]}
      </a>,
    )
    last = i + m[0].length
  }
  if (!out.length) return text
  if (last < text.length) out.push(text.slice(last))
  return out.map((x, k) => <Fragment key={k}>{x}</Fragment>)
}

/** Fine pointer (a desktop browser): Enter sends. On phones Enter is a new line and the button sends. */
const enterSends = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches

function Composer({ other }: { other: string }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const check = cleanMessage(text)
  const near = text.length > LIMITS.message - 200
  const send = () => {
    const c = cleanMessage(text)
    if (!c.ok) {
      if (c.reason === 'long') toast({ text: `Messages can be up to ${LIMITS.message} characters.`, icon: 'info' })
      return
    }
    buzz('light')
    setText('')
    void social.sendText(other, c.text).catch((err: unknown) => {
      setText(c.text)
      toast({ text: friendlyMessage(err) ?? 'Message not sent.', icon: 'info' })
    })
    ref.current?.focus()
  }
  return (
    <form
      className="chat-foot"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <div className="so-cbox chat-box">
        <textarea
          ref={ref}
          className="so-cinput"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (enterSends && e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          placeholder="Message"
          rows={1}
          maxLength={LIMITS.message + 200}
          aria-label="Message"
        />
        {near && <span className={`chat-count ${check.ok ? '' : 'over'}`}>{LIMITS.message - text.length}</span>}
        <motion.button
          type="submit"
          className="so-send-round"
          aria-label="Send"
          disabled={!check.ok}
          // keeps the keyboard up: the tap doesn't take focus from the text box
          onPointerDown={(e) => e.preventDefault()}
          animate={{ scale: check.ok ? 1 : 0.86, opacity: check.ok ? 1 : 0.45 }}
          transition={spring.pop}
        >
          <ArrowUp size={19} strokeWidth={2.6} />
        </motion.button>
      </div>
    </form>
  )
}
