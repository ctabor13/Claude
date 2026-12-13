// A recipe someone sent me (or I sent): the whole recipe as it was sent, who sent it and their note, the comment
// thread, and one tap to save it to my recipes. Styled with the recipe page's own classes.
import { motion, useScroll, useTransform } from 'motion/react'
import { ArrowLeft, BookOpen, BookmarkPlus, ChevronRight, ExternalLink, MoreHorizontal, Trash2, UserRound, Users } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { hostname } from '../lib/format'
import { friendlyMessage, useAuth } from '../lib/cloud'
import { displayName, openChat, openCookbookShare, openProfile, shortName, social, useSocial, type Share } from '../lib/cloud/social'
import { OnDemand, Sheet } from '../components/Sheet'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { CommentThread } from '../components/social/Comments'
import { PersonAvatar } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { ago } from '../components/social/time'
import { savedCopyOf, saveShareNow } from '../components/social/actions'
import { SnapshotSections, SnapshotStats } from '../components/social/SnapshotSections'
import { MenuItem } from './RecipeDetail'
import './RecipeDetail.css'
import './SharedRecipe.css'

export function SharedRecipe({ id }: { id: string }) {
  const listed = useSocial((s) => s.shares[id])
  const [fetched, setFetched] = useState<Share | null | undefined>(undefined)
  useEffect(() => {
    if (listed) return
    let live = true
    social
      .getShare(id)
      .then((s) => live && setFetched(s))
      .catch(() => live && setFetched(null))
    return () => {
      live = false
    }
  }, [id, listed])
  const share = listed ?? fetched
  if (share === undefined) {
    return (
      <Shell>
        <div className="shr-wait">
          <Spinner size={24} />
        </div>
      </Shell>
    )
  }
  if (share === null) {
    return (
      <Shell>
        <div className="empty shr-gone">
          <div className="art">
            <BookmarkPlus size={34} />
          </div>
          <h3>This recipe isn’t available</h3>
          <p>It was removed from the inbox it was sent to.</p>
          <button type="button" className="btn btn-soft" onClick={() => nav.pop()}>
            Go back
          </button>
        </div>
      </Shell>
    )
  }
  return <Preview share={share} />
}

/** Back button over an empty page (loading, or gone). */
function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <div className="d-bar">
        <button type="button" className="icon-btn glass" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
      </div>
    </>
  )
}

function Preview({ share }: { share: Share }) {
  const me = useAuth((s) => (s.status === 'signedIn' ? (s.user?.uid ?? null) : null))
  const mine = share.from === me
  const other = mine ? share.to : share.from
  const p = usePerson(other)
  const thread = useSocial((s) => s.threads[share.threadId])
  // one of a cookbook's recipes: the cookbook it came in (a tap away)
  const book = useSocial((s) => (share.cookbook ? s.cookbooks[share.cookbook] : undefined))
  const copy = useData((s) => savedCopyOf(s.recipes, share))
  const original = useData((s) => (mine && s.recipes[share.recipeId] ? share.recipeId : null))
  const r = share.recipe
  const [busy, setBusy] = useState(false)
  const [more, setMore] = useState(false)

  // The photo: the small thumbnail at once, the full one as soon as it has loaded.
  const [photo, setPhoto] = useState<string | null>(null)
  useEffect(() => {
    if (!share.hasPhoto) return
    let live = true
    void social.sharePhotoUrl(share).then((u) => live && setPhoto(u))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share.id, share.hasPhoto])
  const image = photo ?? share.thumb ?? share.image ?? r.image ?? null

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, (v) => Math.max(0, Math.min(1, (v - 260) / 70)))

  const save = async () => {
    if (busy) return
    if (copy || original) {
      buzz('light')
      nav.replaceTop({ name: 'recipe', id: (copy ?? original)! })
      return
    }
    setBusy(true)
    const id = await saveShareNow(share, { opening: true })
    setBusy(false)
    if (id) setTimeout(() => nav.replaceTop({ name: 'recipe', id }), 380)
  }
  const remove = async () => {
    setMore(false)
    buzz('warning')
    try {
      await social.removeShare(share)
      nav.pop()
      toast({ text: mine ? 'Unsent' : 'Removed from your inbox', icon: 'trash' })
    } catch (err) {
      toast({ text: friendlyMessage(err) ?? 'Couldn’t remove it.', icon: 'info' })
    }
  }

  const who = p === undefined ? '…' : displayName(p)
  return (
    <>
      <div className="d-scroll scroll-y" ref={scroller}>
        <div className="d-hero">
          <div className="d-hero-img">
            <RecipeImage key={photo ? 'full' : 'thumb'} image={image} color={share.imageColor ?? r.imageColor} eager full alt={share.title} />
          </div>
        </div>

        <motion.article className="d-body" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring.settle}>
          <header className="d-head">
            <button type="button" className="shr-from" onClick={() => openProfile(other)}>
              <PersonAvatar uid={other} size={26} />
              <span>
                {mine ? (
                  <>
                    You sent this to <b>{who}</b>
                  </>
                ) : (
                  <>
                    <b>{who}</b> sent you this
                  </>
                )}
                <span className="faint"> · {ago(share.createdAt)}</span>
              </span>
            </button>
            {share.cookbook && (book || mine) && (
              <button type="button" className="shr-book" onClick={() => openCookbookShare(share.cookbook!)} style={book?.color ? ({ '--c': book.color } as CSSProperties) : undefined}>
                <BookOpen size={14} strokeWidth={2.4} />
                <span>
                  {book ? (
                    <>
                      In the cookbook <b>{book.name}</b>
                    </>
                  ) : (
                    'In a cookbook you sent'
                  )}
                </span>
                <ChevronRight size={15} />
              </button>
            )}
            <h1 className="display d-title">{share.title}</h1>
            {r.description && <p className="d-desc muted">{r.description}</p>}
          </header>

          {share.note && (
            <blockquote className="shr-note">
              <p>{share.note}</p>
              <cite>{mine ? 'Your note' : shortName(p)}</cite>
            </blockquote>
          )}

          <SnapshotStats r={r} />
          <SnapshotSections r={r} />

          {thread && me && <CommentThread key={thread.id} thread={thread} me={me} />}

          {r.sourceUrl && (
            <a className="d-link" href={r.sourceUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={16} /> Original on {hostname(r.sourceUrl)}
            </a>
          )}
          <div style={{ height: 130 }} />
        </motion.article>
      </div>

      <div className="d-bar">
        <motion.div className="d-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn glass" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="d-bar-title" style={{ opacity: barBg }}>
          {share.title}
        </motion.h2>
        <button type="button" className="icon-btn glass" aria-label="More" onClick={() => setMore(true)}>
          <MoreHorizontal size={22} strokeWidth={2.4} />
        </button>
      </div>

      <motion.div className="d-cta" initial={{ y: 120 }} animate={{ y: 0 }} transition={{ ...spring.settle, delay: 0.08 }}>
        <motion.button
          type="button"
          className={`btn btn-block d-cta-btn ${copy || original ? 'btn-soft' : 'btn-primary'}`}
          whileTap={{ scale: 0.96 }}
          onClick={save}
          disabled={busy || (mine && !original)}
        >
          {busy ? <Spinner size={18} /> : <BookmarkPlus size={19} />}
          {busy ? 'Saving…' : copy ? 'Open my copy' : original ? 'Open my recipe' : mine ? `Sent to ${shortName(p)}` : 'Save to my recipes'}
        </motion.button>
      </motion.div>

      <OnDemand open={more}>
        <Sheet open={more} onClose={() => setMore(false)}>
          <div className="menu">
            <MenuItem icon={<UserRound size={20} />} label={`${shortName(p)}’s profile`} onClick={() => { setMore(false); openProfile(other) }} />
            <MenuItem icon={<Users size={20} />} label={`Chat with ${shortName(p)}`} onClick={() => { setMore(false); openChat(other) }} />
            <MenuItem icon={<Trash2 size={20} />} label={mine ? 'Unsend' : 'Remove from inbox'} danger onClick={remove} />
          </div>
        </Sheet>
      </OnDemand>
    </>
  )
}
