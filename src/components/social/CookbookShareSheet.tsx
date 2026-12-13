// "Share cookbook": a whole cookbook goes to friends as one thing (one card in your chat, one cookbook in their inbox,
// one notification), with a note, or to other apps as text. On Send the volume itself flies from the top of the sheet
// into each friend's avatar by the button; a ring fills round them as it goes, and a tick says it arrived.
// Used by the Cookbooks tab (long-press menu on the shelf and in the Index), a cookbook's page and its select mode.
import { AnimatePresence, motion } from 'motion/react'
import { Check, Send, Share2, X } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { Recipe } from '../../types'
import { Sheet } from '../Sheet'
import { Spinner } from '../AccountSheets'
import { VolumeFace, tint, type Book } from '../Volume'
import { buzz } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { useReduceMotion } from '../../lib/motionPref'
import { flyCopy } from '../../lib/fly'
import { recipesText } from '../../lib/shareText'
import { shareOut } from '../../lib/shareOut'
import { toast } from '../../store/toast'
import { friendlyMessage, useAuth } from '../../lib/cloud'
import {
  LIMITS, listNames, openChat, recipeCount, refreshSent, shortName, social, useProfiles, useSocial, type CookbookSendResult,
} from '../../lib/cloud/social'
import { PeoplePicker, PersonAvatar, SignInPrompt } from './People'
import './social.css'
import './CookbookShare.css'

type Shareable = Pick<Book, 'id' | 'name' | 'color' | 'icon'>

/** Who the cookbook went to, as the avatars by the button show it. */
type Outcome = 'ok' | 'queued' | 'failed'

/** Avatars shown by the button (more than that: three and a "+n"). */
const SHOWN = 4

export function CookbookShareSheet({ open, onClose, book, recipes, label, onDone }: {
  open: boolean
  onClose: () => void
  book: Shareable
  /** what goes: the whole cookbook, or the recipes picked in it */
  recipes: Recipe[]
  /** the volume's label ("Vol 03", "Smart") */
  label?: string
  onDone?: () => void
}) {
  const status = useAuth((s) => s.status)
  const signedIn = status === 'signedIn'
  useEffect(() => {
    if (open && signedIn) social.warm()
  }, [open, signedIn])
  const other = () => {
    onClose()
    onDone?.()
    // after the sheet has gone, so the system sheet doesn't open over a closing one
    setTimeout(() => void shareOut(book.name, recipesText(recipes, book.name), 'Cookbook copied to clipboard'), 220)
  }
  return (
    <Sheet open={open} onClose={onClose} title="Share cookbook" className="cbx cbx-sheet">
      <Body book={book} recipes={recipes} label={label} signedIn={signedIn} loading={status === 'loading'} onClose={onClose} onDone={onDone} onOther={other} />
    </Sheet>
  )
}

function Body({ book, recipes, label, signedIn, loading, onClose, onDone, onOther }: {
  book: Shareable
  recipes: Recipe[]
  label?: string
  signedIn: boolean
  loading: boolean
  onClose: () => void
  onDone?: () => void
  onOther: () => void
}) {
  const volRef = useRef<HTMLDivElement>(null)
  return (
    <div className="cbx-send" style={tint(book.color)}>
      <Head book={book} recipes={recipes} label={label} volRef={volRef} />
      {signedIn ? (
        <SendToFriends book={book} recipes={recipes} volRef={volRef} onClose={onClose} onDone={onDone} onOther={onOther} />
      ) : loading ? (
        <div className="so-send-out">
          <p className="so-hint so-connecting">
            <Spinner size={17} /> Connecting to your account…
          </p>
          <OtherApps onClick={onOther} n={recipes.length} />
        </div>
      ) : (
        <div className="so-send-out">
          <SignInPrompt onGo={onClose} />
          <OtherApps onClick={onOther} n={recipes.length} />
        </div>
      )}
    </div>
  )
}

/** The cookbook going out: its volume (what flies), its name and what's in it. */
function Head({ book, recipes, label, volRef }: { book: Shareable; recipes: Recipe[]; label?: string; volRef: RefObject<HTMLDivElement | null> }) {
  const reduce = useReduceMotion()
  const names = recipes.map((r) => r.title)
  return (
    <div className="cbx-head">
      <motion.div
        className="cbx-head-vol"
        initial={reduce ? false : { opacity: 0, y: 14, rotateY: -40 }}
        animate={{ opacity: 1, y: 0, rotateY: -14 }}
        transition={{ type: 'spring', stiffness: 260, damping: 22, delay: 0.05 }}
        style={{ transformPerspective: 600 }}
      >
        <div className="cbx cbx-vol" ref={volRef}>
          <VolumeFace book={book} recipes={recipes} label={label ?? 'Cookbook'} sheen={0.6} sheenX="-10%" />
        </div>
      </motion.div>
      <div className="cbx-head-text">
        <span className="cbx-kicker">Cookbook</span>
        <b className="display">{book.name}</b>
        <span className="cbx-head-count">{recipeCount(recipes.length)}</span>
        <span className="cbx-head-names faint">{names.length <= 3 ? listNames(names, 3) : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`}</span>
      </div>
    </div>
  )
}

function OtherApps({ onClick, n }: { onClick: () => void; n: number }) {
  return (
    <button type="button" className="menu-item so-other" onClick={onClick}>
      <span className="menu-icon">
        <Share2 size={20} />
      </span>
      <span className="so-other-text">
        Share to other apps
        <small>{n > 8 ? 'As text, a list of the recipes with their links' : 'As text, with the ingredients and steps'}</small>
      </span>
    </button>
  )
}

interface Sending {
  /** who it's going to, fixed when Send is tapped */
  to: string[]
  fraction: number
  sent: number
  total: number
  /** the volume has landed in their avatar */
  landed: Set<string>
  result: Record<string, Outcome> | null
}

function SendToFriends({ book, recipes, volRef, onClose, onDone, onOther }: {
  book: Shareable
  recipes: Recipe[]
  volRef: RefObject<HTMLDivElement | null>
  onClose: () => void
  onDone?: () => void
  onOther: () => void
}) {
  const [sel, setSel] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [sending, setSending] = useState<Sending | null>(null)
  const people = useSocial((s) => s.people)
  const reduce = useReduceMotion()
  const toRef = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const going = Math.min(recipes.length, LIMITS.cookbookRecipes)
  const busy = !!sending
  const toggle = (uid: string) => {
    if (busy) return
    setSel((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]))
  }
  const names = sel.map((u) => shortName(people[u]))
  const label = sel.length === 0 ? 'Choose someone' : sel.length === 1 ? `Send to ${names[0]}` : `Send to ${sel.length} people`

  const send = async () => {
    if (busy || !sel.length || !recipes.length) return
    buzz('medium')
    const to = [...sel]
    const update = (patch: Partial<Sending> | ((s: Sending) => Partial<Sending>)) =>
      alive.current && setSending((s) => (s ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s))
    setSending({ to, fraction: 0, sent: 0, total: going, landed: new Set(), result: null })

    // The volume flies into each of their avatars (by the button), which catch it; past four, into the "+3".
    const spot = (u: string) =>
      toRef.current?.querySelector<HTMLElement>(`[data-to="${CSS.escape(u)}"] .cbx-to-face`) ?? toRef.current?.querySelector<HTMLElement>('.cbx-to-more')
    const targets = to.map((u) => spot(u) ?? document.body)
    const started = performance.now()
    const flightMs = flyCopy(volRef.current, targets, {
      onLand: (i) => {
        buzz('light')
        update((s) => ({ landed: new Set(s.landed).add(to[i]) }))
      },
    })

    let res: CookbookSendResult
    try {
      res = await social.sendCookbook(book, recipes, to, note.trim() || null, (p) => update({ fraction: p.fraction, sent: p.sent }))
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t send it. Try again.', icon: 'info' })
      update({ result: Object.fromEntries(to.map((u) => [u, 'failed' as const])) })
      setTimeout(() => alive.current && setSending(null), 1400)
      return
    }
    // The news waits for the volume to land (a fast connection beats the flight).
    const wait = started + flightMs - performance.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    const result: Record<string, Outcome> = {}
    for (const u of res.sent) result[u] = 'ok'
    for (const u of res.queued) result[u] = 'queued'
    for (const f of res.failed) result[f.uid] = 'failed'
    update({ result, fraction: 1, landed: new Set(to) })

    const ok = [...res.sent, ...res.queued]
    // a profile already read shows it in "Between you" straight away
    for (const u of res.sent) if (useProfiles.getState()[u]) void refreshSent(u)
    const who = (uids: string[]) => listNames(uids.map((u) => shortName(useSocial.getState().people[u])))
    if (ok.length) {
      buzz('success')
      const single = ok.length === 1 ? ok[0] : null
      const what = res.count < recipes.length ? `${book.name} (${res.count} recipes)` : book.name
      toast(
        {
          text: res.queued.length && !res.sent.length ? `Sending ${what} to ${who(ok)} when you’re back online` : `Sent ${what} to ${who(ok)}`,
          icon: 'check',
          action: single ? { label: 'Chat', run: () => openChat(single) } : undefined,
        },
        4500,
      )
    }
    if (res.failed.length) {
      buzz('error')
      setTimeout(() => toast({ text: `Couldn’t send it to ${who(res.failed.map((f) => f.uid))}. ${res.failed[0].message}`, icon: 'info' }, 5000), ok.length ? 1800 : 0)
    }
    // A moment to see the ticks, then the sheet goes.
    setTimeout(
      () => {
        if (!alive.current) return
        if (ok.length) {
          onClose()
          onDone?.()
        } else setSending(null)
      },
      reduce ? 500 : 950,
    )
  }

  const progress = sending && !sending.result ? Math.max(0.06, sending.fraction) : 1
  const list = sending?.to ?? sel
  const btnText = !sending
    ? label
    : sending.result
      ? Object.values(sending.result).some((r) => r !== 'failed')
        ? 'Sent'
        : 'Not sent'
      : sending.total > 1
        ? `Sending ${Math.min(sending.total, sending.sent + 1)} of ${sending.total}…`
        : 'Sending…'

  return (
    <div className="so-send">
      <div className={busy ? 'cbx-locked' : undefined} aria-disabled={busy || undefined}>
        <PeoplePicker selected={sel} onToggle={toggle} />
      </div>

      <AnimatePresence initial={false}>
        {sel.length > 0 && (
          <motion.div className="so-note-wrap" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={spring.settle}>
            <textarea
              className="textarea so-note"
              value={note}
              maxLength={LIMITS.note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={`Add a note for ${listNames(names)} (optional)`}
              rows={2}
              aria-label="Note"
              disabled={busy}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <div className="so-send-foot cbx-foot">
        <div className="cbx-bar">
          <div className="cbx-tos" ref={toRef} aria-label={sel.length ? `To ${listNames(names)}` : undefined}>
            <AnimatePresence initial={false}>
              {list.slice(0, list.length > SHOWN ? SHOWN - 1 : SHOWN).map((u, i) => (
                <ToAvatar
                  key={u}
                  uid={u}
                  i={i}
                  progress={sending && !sending.result ? (sending.landed.has(u) ? progress : 0) : sending ? 1 : 0}
                  active={!!sending}
                  outcome={sending?.result?.[u] ?? null}
                />
              ))}
            </AnimatePresence>
            {list.length > SHOWN && (
              <span className="cbx-to">
                <span className="cbx-to-more">+{list.length - SHOWN + 1}</span>
              </span>
            )}
          </div>
          <motion.button
            type="button"
            className="btn btn-primary cbx-send-btn"
            disabled={!sel.length || busy}
            onClick={() => void send()}
            layout={!reduce}
            transition={spring.settle}
          >
            {sending && !sending.result ? <Spinner size={18} /> : sending?.result ? <Check size={18} strokeWidth={2.8} /> : <Send size={18} />}
            <span>{btnText}</span>
          </motion.button>
        </div>
        <p className="so-fine">
          {recipes.length > LIMITS.cookbookRecipes
            ? `The first ${LIMITS.cookbookRecipes} of its ${recipes.length} recipes go to your friends; share to other apps to send the whole list.`
            : `They get one cookbook with ${recipes.length === 1 ? 'its recipe and its photo' : `${recipes.length === 2 ? 'both' : `all ${recipes.length}`} recipes and their photos`}, ready to save in one tap. Your private notes stay with you.`}
        </p>
      </div>

      <OtherApps onClick={onOther} n={recipes.length} />
    </div>
  )
}

/** A friend it's going to, by the button: the volume lands here, a ring fills as it goes, then a tick. */
function ToAvatar({ uid, i, progress, active, outcome }: { uid: string; i: number; progress: number; active: boolean; outcome: Outcome | null }) {
  const reduce = useReduceMotion()
  const R = 23
  const C = 2 * Math.PI * R
  return (
    <motion.span
      className={`cbx-to ${outcome ?? ''}`}
      data-to={uid}
      style={{ zIndex: 20 - i } as CSSProperties}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, x: -10 }}
      animate={{ opacity: 1, scale: 1, x: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, transition: { duration: 0.14 } }}
      transition={spring.pop}
    >
      <span className="cbx-to-face">
        <PersonAvatar uid={uid} size={40} />
      </span>
      {active && (
        <svg className="cbx-to-ring" viewBox="0 0 52 52" aria-hidden>
          <circle cx="26" cy="26" r={R} className="cbx-to-track" />
          <circle cx="26" cy="26" r={R} className="cbx-to-fill" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - progress) }} />
        </svg>
      )}
      <AnimatePresence>
        {outcome && (
          <motion.span className="cbx-to-badge" initial={reduce ? { opacity: 0 } : { scale: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.pop}>
            {outcome === 'failed' ? <X size={11} strokeWidth={3.4} /> : <Check size={11} strokeWidth={3.4} />}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.span>
  )
}
