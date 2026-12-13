// A cookbook someone sent me (or I sent): its volume in its colour, who sent it and their note, its recipes in a grid
// (each opens on its own, to read or to save alone), and Save cookbook: every recipe into my cookbook of that name
// (made with their colour and icon when I have none), photos and all, after an earlier copy is kept, with Undo. As
// each recipe is saved its photo flies into the volume, which catches it; when the last has landed the volume is
// shelved with a tick. Wide screens: the volume, the note and the button on the left, the recipes on the right.
// Lazy (screens/SharedCookbookEntry.tsx): only someone signed in ever opens it.
import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react'
import { ArrowLeft, BookMarked, BookOpen, BookmarkPlus, Check, MessageCircle, MoreHorizontal, Trash2, UserRound } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Recipe } from '../types'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import { flyToEach } from '../lib/fly'
import { shortMinutes, totalMinutes } from '../lib/format'
import { friendlyMessage, useAuth } from '../lib/cloud'
import {
  displayName, openChat, openProfile, planCookbookSave, recipeCount, sharePicture, sharesIn, shortName, social, useSocial, type CookbookShare,
  type Share,
} from '../lib/cloud/social'
import { OnDemand, Sheet } from '../components/Sheet'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { PersonAvatar } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { ago } from '../components/social/time'
import { announceCookbook, saveCookbookNow } from '../components/social/actions'
import { CookbookVolume } from '../components/social/CookbookCard'
import { tint } from '../components/Volume'
import { MenuItem } from './RecipeDetail'
import './Cookbooks.css'
import './SharedRecipe.css'
import '../components/social/CookbookShare.css'
import './SharedCookbook.css'

export function SharedCookbook({ id }: { id: string }) {
  const listed = useSocial((s) => s.cookbooks[id])
  const [fetched, setFetched] = useState<CookbookShare | null | undefined>(undefined)
  useEffect(() => {
    if (listed) return
    let live = true
    social
      .getCookbookShare(id)
      .then((c) => live && setFetched(c))
      .catch(() => live && setFetched(null))
    return () => {
      live = false
    }
  }, [id, listed])
  // Keep showing it while the screen slides away after an unsend.
  const [kept, setKept] = useState<CookbookShare | null>(null)
  const found = listed ?? fetched
  if (found && found !== kept) setKept(found)
  const cb = found ?? kept
  if (!cb && fetched === undefined) {
    return (
      <Shell>
        <div className="cbp-wait">
          <Spinner size={24} />
        </div>
      </Shell>
    )
  }
  if (!cb) {
    return (
      <Shell>
        <div className="empty cbp-gone">
          <div className="art">
            <BookMarked size={34} />
          </div>
          <h3>This cookbook isn’t available</h3>
          <p>The person who sent it took it back.</p>
          <button type="button" className="btn btn-soft" onClick={() => nav.pop()}>
            Go back
          </button>
        </div>
      </Shell>
    )
  }
  return <Preview cb={cb} />
}

/** Back button over an empty page (loading, or gone). */
function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="cbp cbx">
      {children}
      <div className="cbs-bar">
        <button type="button" className="icon-btn cbs-btn" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  )
}

/** The cookbook's recipes: from the live list when they're all in (the recipient), else read once. */
function useCookbookRecipes(cb: CookbookShare, me: string | null): { shares: Share[]; loading: boolean } {
  const live = useSocial((s) => s.shares)
  const mine = cb.from === me
  const fromLive = useMemo(() => (mine ? [] : sharesIn(cb, Object.values(live))), [cb, live, mine])
  const [read, setRead] = useState<Share[] | null>(null)
  const want = mine || fromLive.length < cb.count
  useEffect(() => {
    if (!want) return
    let alive = true
    social
      .cookbookRecipes(cb)
      .then((l) => alive && setRead(l))
      .catch(() => alive && setRead((r) => r ?? []))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cb.id, want])
  const shares = useMemo(() => {
    const byId = new Map<string, Share>()
    for (const s of read ?? []) byId.set(s.id, s)
    for (const s of fromLive) byId.set(s.id, s)
    return sharesIn(cb, byId.values())
  }, [cb, read, fromLive])
  return { shares, loading: want && read === null && shares.length < cb.count }
}

/** My copy of each share (saved from that very share), by share id. */
function useCopies(shares: Share[]): Record<string, string> {
  const recipes = useData((s) => s.recipes)
  return useMemo(() => {
    const ids = new Set(shares.map((s) => s.id))
    const out: Record<string, string> = {}
    for (const r of Object.values(recipes)) if (r.origin?.shareId && ids.has(r.origin.shareId)) out[r.origin.shareId] = r.id
    return out
  }, [shares, recipes])
}

/**
 * Spaces the photos' flights out (a cookbook without photos saves in an instant). `onLand` when each arrives; returns
 * when it will (performance.now() time).
 */
function useFlightQueue(target: RefObject<HTMLElement | null>) {
  const next = useRef(0)
  return (el: Element | null, onLand: () => void): number => {
    const now = performance.now()
    const at = Math.max(now, next.current)
    next.current = at + 110
    const launch = () => flyToEach(el ? [el] : [], () => target.current)
    if (at <= now) launch()
    else setTimeout(launch, at - now)
    // the flight: two frames to start, 0.62 s in the air (lib/fly.ts)
    const lands = at + 700
    setTimeout(onLand, lands - now)
    return lands
  }
}

function Preview({ cb }: { cb: CookbookShare }) {
  const me = useAuth((s) => (s.status === 'signedIn' ? (s.user?.uid ?? null) : null))
  const mine = cb.from === me
  const other = mine ? cb.to : cb.from
  const p = usePerson(other)
  const wide = useWide()
  const reduce = useReduceMotion()
  const { shares, loading } = useCookbookRecipes(cb, me)
  const copies = useCopies(shares)
  const recipes = useData((s) => s.recipes)
  const collections = useData((s) => s.collections)
  const plan = useMemo(() => planCookbookSave(cb, shares, recipes, collections), [cb, shares, recipes, collections])
  const target = plan.into ? collections[plan.into] : null
  const saved = !mine && !!plan.into && shares.length > 0 && !plan.save.length && !plan.file.length
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)
  /** while saving: the recipes whose photo has landed in the volume (their "Saved" shows then) */
  const [landed, setLanded] = useState<ReadonlySet<string>>(new Set())
  const [shelved, setShelved] = useState(0)
  // the volume says saved once the last photo is in
  const shownSaved = saved && !saving
  const [more, setMore] = useState(false)
  const volRef = useRef<HTMLDivElement>(null)
  const fly = useFlightQueue(volRef)
  const color = cb.color ?? '#9d7fff'
  const who = p === undefined ? '…' : displayName(p)

  const save = async () => {
    if (saving || mine || loading) return
    if (saved) {
      buzz('light')
      nav.push({ name: 'collection', id: plan.into! })
      return
    }
    setSaving({ done: 0, total: plan.save.length })
    setLanded(new Set())
    let lands = performance.now()
    const res = await saveCookbookNow(cb, shares, {
      quiet: true,
      onEach: (s, _id, k, n) => {
        setSaving({ done: k + 1, total: n })
        // its photo flies from its tile into the volume, which catches it
        const el = reduce ? null : document.querySelector(`[data-cbx-photo="${CSS.escape(s.id)}"]`)
        lands = Math.max(lands, fly(el, () => setLanded((l) => new Set(l).add(s.id))))
      },
    })
    // the last one lands, then the volume is shelved
    const wait = lands - performance.now()
    if (wait > 0 && !reduce) await new Promise((r) => setTimeout(r, wait))
    setSaving(null)
    if (res) {
      setShelved(Date.now())
      announceCookbook(cb, res)
    }
  }

  const unsend = async () => {
    setMore(false)
    buzz('warning')
    try {
      await social.unsendCookbook(cb)
      nav.pop()
      toast({ text: `Unsent ${cb.name}`, icon: 'trash' })
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t take it back. Try again.', icon: 'info' })
    }
  }

  // ---- pieces, arranged for a phone or a wide screen below ----
  const from = (
    <button type="button" className="cbp-from" onClick={() => openProfile(other)}>
      <PersonAvatar uid={other} size={24} />
      <span>
        {mine ? (
          <>
            You sent this to <b>{who}</b>
          </>
        ) : (
          <>
            From <b>{who}</b>
          </>
        )}
      </span>
    </button>
  )
  const volume = (
    <div className={`cbp-vol cbx-target ${shownSaved ? 'saved' : ''}`} ref={volRef}>
      <motion.div
        key={'vol' + shelved}
        initial={reduce ? false : shelved ? { y: 0, scale: 1 } : { y: 50, rotateY: -50, opacity: 0 }}
        animate={shelved && !reduce ? { y: [0, -16, 0], scale: [1, 1.07, 1], rotateY: [-16, 0, -16], opacity: 1 } : { y: 0, rotateY: -16, opacity: 1 }}
        transition={shelved ? { duration: 0.9, ease: [0.22, 1, 0.36, 1] } : { type: 'spring', stiffness: 200, damping: 20, delay: 0.06 }}
        style={{ transformPerspective: 700 }}
      >
        <CookbookVolume book={cb} covers={shares.map(sharePicture)} count={cb.count} label={mine ? 'Sent' : shownSaved ? 'Saved' : 'Shared'} sheen={0.7} />
      </motion.div>
      {shelved > 0 && !reduce && <span key={'burst' + shelved} className="cbp-burst" aria-hidden />}
      <AnimatePresence>
        {shownSaved && (
          <motion.span
            className="cbp-seal"
            initial={reduce ? { opacity: 0 } : { scale: 0, rotate: -40 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ ...spring.pop, delay: shelved && !reduce ? 0.35 : 0 }}
          >
            <Check size={15} strokeWidth={3.4} />
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  )
  const note = cb.note && (
    <blockquote className="shr-note cbp-note">
      <p>{cb.note}</p>
      <cite>{mine ? 'Your note' : shortName(p)}</cite>
    </blockquote>
  )
  const where = !mine && !saved && shares.length > 0 && (
    <p className="cbp-where faint">
      {target ? (
        <>
          Goes into your <b>{target.name}</b> cookbook
        </>
      ) : (
        <>
          Makes a new cookbook called <b>{cb.name}</b> on your shelf
        </>
      )}
      {plan.save.length < shares.length && plan.save.length > 0 ? ` · ${plan.save.length} new` : ''}
    </p>
  )
  const progress = saving ? (saving.total ? saving.done / saving.total : 1) : 0
  const cta = (
    <div className="cbp-cta-inner">
      <motion.button
        type="button"
        className={`btn btn-block cbp-cta-btn ${saved || mine ? 'btn-soft' : 'btn-primary'}`}
        whileTap={reduce ? undefined : { scale: 0.96 }}
        onClick={() => void save()}
        disabled={!!saving || mine || (loading && !shares.length)}
      >
        {saving && <span className="cbp-cta-fill" style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} aria-hidden />}
        <span className="cbp-cta-label">
          {saving ? (
            <>
              <Spinner size={18} /> Saving {Math.min(saving.done + 1, Math.max(1, saving.total))} of {Math.max(1, saving.total)}…
            </>
          ) : mine ? (
            <>
              <BookOpen size={19} /> {cb.savedAt ? `${shortName(p)} saved it` : `Sent to ${shortName(p)}`}
            </>
          ) : saved ? (
            <>
              <Check size={19} strokeWidth={2.8} /> Saved · Open cookbook
            </>
          ) : loading && !shares.length ? (
            <>
              <Spinner size={18} /> Loading the recipes…
            </>
          ) : (
            <>
              <BookmarkPlus size={19} /> Save cookbook
            </>
          )}
        </span>
      </motion.button>
      {where}
    </div>
  )
  const grid = (
    <>
      <div className="cbp-grid-head">
        <h2 className="display">Recipes</h2>
        <span className="faint">{shares.length < cb.count && !loading ? `${shares.length} of ${cb.count}` : recipeCount(cb.count)}</span>
      </div>
      {shares.length === 0 && loading ? (
        <div className="cbp-grid" aria-hidden>
          {Array.from({ length: Math.min(6, cb.count || 4) }, (_, i) => (
            <span key={i} className="cbp-tile cbp-skel" style={{ '--i': i } as CSSProperties} />
          ))}
        </div>
      ) : shares.length === 0 ? (
        <p className="cbp-none faint">Its recipes aren’t available any more.</p>
      ) : (
        <div className="cbp-grid">
          {shares.map((s, i) => (
            <Tile key={s.id} share={s} i={i} saved={!!copies[s.id] && (!saving || landed.has(s.id))} mine={mine} />
          ))}
        </div>
      )}
    </>
  )

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [96, 150], [0, 1])

  const bar = (
    <div className={`cbs-bar ${wide ? 'cbp-bar-wide' : ''}`} style={tint(color)}>
      {!wide && <motion.div className="cbs-bar-bg" style={{ opacity: barBg }} />}
      <button type="button" className="icon-btn cbs-btn" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
      {!wide ? (
        <motion.h2 className="cbs-bar-title" style={{ opacity: barBg }}>
          {cb.name}
        </motion.h2>
      ) : (
        <span style={{ flex: 1 }} />
      )}
      <button type="button" className="icon-btn cbs-btn" aria-label="More" onClick={() => setMore(true)}>
        <MoreHorizontal size={22} strokeWidth={2.4} />
      </button>
    </div>
  )

  return (
    <div className="cbp cbx" style={tint(color)}>
      {wide ? (
        <div className="cbp-wide">
          <aside className="cbp-side scroll-y">
            <span className="cbs-glow" aria-hidden />
            <div className="cbp-side-in">
              {volume}
              <div className="cbp-side-text">
                {from}
                <h1 className="display cbp-title">{cb.name}</h1>
                <p className="cbp-count">
                  {recipeCount(cb.count)} · {ago(cb.createdAt)}
                </p>
              </div>
              {note}
              {cta}
            </div>
          </aside>
          <main className="cbp-main scroll-y">{grid}</main>
        </div>
      ) : (
        <>
          <div className="cbs-scroll scroll-y cbp-scroll" ref={scroller}>
            <header className="cbs-band">
              <span className="cbs-glow" aria-hidden />
              <motion.div
                className="cbs-band-text"
                initial={reduce ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...spring.settle, delay: 0.05 }}
              >
                {from}
                <h1 className="display cbs-title">{cb.name}</h1>
                <p className="cbs-count">
                  {recipeCount(cb.count)} · {ago(cb.createdAt)}
                </p>
              </motion.div>
              <div className="cbs-artifact cbp-artifact">{volume}</div>
            </header>
            <div className="cbs-body cbp-body">
              {note}
              {grid}
              <div style={{ height: 'calc(var(--safe-bottom) + 150px)' }} />
            </div>
          </div>
          <motion.div className="cbp-cta" initial={reduce ? false : { y: 120 }} animate={{ y: 0 }} transition={{ ...spring.settle, delay: 0.1 }}>
            {cta}
          </motion.div>
        </>
      )}
      {bar}

      <OnDemand open={more}>
        <Sheet open={more} onClose={() => setMore(false)}>
          <div className="menu">
            <MenuItem icon={<UserRound size={20} />} label={`${shortName(p)}’s profile`} onClick={() => { setMore(false); openProfile(other) }} />
            <MenuItem icon={<MessageCircle size={20} />} label={`Chat with ${shortName(p)}`} onClick={() => { setMore(false); openChat(other) }} />
            {mine && <MenuItem icon={<Trash2 size={20} />} label="Unsend" danger onClick={() => void unsend()} />}
          </div>
        </Sheet>
      </OnDemand>
    </div>
  )
}

/** One of the cookbook's recipes: opens on its own (read it, save just this one). Its photo is what flies when saving. */
function Tile({ share, i, saved, mine }: { share: Share; i: number; saved: boolean; mine: boolean }) {
  const [cls] = useState(() => (i < 12 ? 'enter-stagger' : 'enter-fade'))
  const mins = shortMinutes(totalMinutes(share.recipe as Pick<Recipe, 'totalMinutes' | 'prepMinutes' | 'cookMinutes'>))
  const sub = [mins, share.recipe.cuisine].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      className={`cbp-tile press ${cls}`}
      style={{ '--i': Math.min(i, 12) * 0.8 } as CSSProperties}
      onClick={() => {
        buzz('light')
        nav.push({ name: 'shared', id: share.id })
      }}
    >
      <span className="cbp-tile-img" data-cbx-photo={share.id}>
        <RecipeImage image={sharePicture(share)} color={share.imageColor ?? share.recipe.imageColor} />
        <AnimatePresence>
          {saved && !mine && (
            <motion.span className="cbp-tile-saved" initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }} transition={spring.pop}>
              <Check size={12} strokeWidth={3.2} /> Saved
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      <span className="cbp-tile-text">
        <b>{share.title}</b>
        {sub && <span className="faint">{sub}</span>}
      </span>
    </button>
  )
}
