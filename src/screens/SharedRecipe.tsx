// A recipe someone sent me (or I sent): the whole recipe as it was sent, who sent it and their note, the comment
// thread, and one tap to save it to my recipes. Styled with the recipe page's own classes.
import { motion, useScroll, useTransform } from 'motion/react'
import { ArrowLeft, BookmarkPlus, ExternalLink, MoreHorizontal, Timer, Trash2, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { hostname, minutesLabel, plural, totalMinutes } from '../lib/format'
import { friendlyMessage, useAuth } from '../lib/cloud'
import { displayName, openChat, shortName, social, useSocial, type Share } from '../lib/cloud/social'
import { OnDemand, Sheet } from '../components/Sheet'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { CommentThread } from '../components/social/Comments'
import { PersonAvatar } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { ago } from '../components/social/time'
import { savedCopyOf, saveShareNow } from '../components/social/actions'
import { IngredientRow, MenuItem } from './RecipeDetail'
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
  const copy = useData((s) => savedCopyOf(s.recipes, share))
  const original = useData((s) => (mine && s.recipes[share.recipeId] ? share.recipeId : null))
  const r = share.recipe
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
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
  const total = totalMinutes(r)
  const groups = useMemo(() => groupBy(r.ingredients ?? []), [r.ingredients])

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
            <RecipeImage key={photo ? 'full' : 'thumb'} image={image} color={share.imageColor ?? r.imageColor} eager alt={share.title} />
          </div>
        </div>

        <motion.article className="d-body" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring.settle}>
          <header className="d-head">
            <button type="button" className="shr-from" onClick={() => openChat(other)}>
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
            <h1 className="display d-title">{share.title}</h1>
            {r.description && <p className="d-desc muted">{r.description}</p>}
          </header>

          {share.note && (
            <blockquote className="shr-note">
              <p>{share.note}</p>
              <cite>{mine ? 'Your note' : shortName(p)}</cite>
            </blockquote>
          )}

          {total || r.prepMinutes || r.cookMinutes ? (
            <div className="d-stats">
              {total ? <Stat icon={<Timer size={18} />} label="Total" value={minutesLabel(total)!} /> : null}
              {r.prepMinutes ? <Stat label="Prep" value={minutesLabel(r.prepMinutes)!} /> : null}
              {r.cookMinutes ? <Stat label="Cook" value={minutesLabel(r.cookMinutes)!} /> : null}
              <Stat icon={<Users size={17} />} label="Serves" value={String(r.servings || '–')} />
            </div>
          ) : null}

          <section className="d-section">
            <div className="d-section-head">
              <h2 className="display">Ingredients</h2>
              {r.ingredients?.length ? <span className="faint d-count">{plural(r.ingredients.length, 'item')}</span> : null}
            </div>
            {groups.map(([g, items]) => (
              <div key={g ?? '_'} className="d-group">
                {g && <h3 className="d-group-title">{g}</h3>}
                <ul className="ing-list">
                  {items.map((ing) => (
                    <IngredientRow
                      key={ing.id}
                      ing={ing}
                      factor={1}
                      system="original"
                      checked={checked.has(ing.id)}
                      onToggle={() => {
                        buzz('selection')
                        setChecked((s) => {
                          const n = new Set(s)
                          if (n.has(ing.id)) n.delete(ing.id)
                          else n.add(ing.id)
                          return n
                        })
                      }}
                    />
                  ))}
                </ul>
              </div>
            ))}
            {!r.ingredients?.length && <p className="faint d-none">No ingredients listed.</p>}
          </section>

          <section className="d-section">
            <div className="d-section-head">
              <h2 className="display">Method</h2>
              {r.steps?.length ? <span className="faint d-count">{plural(r.steps.length, 'step')}</span> : null}
            </div>
            <ol className="step-list">
              {(r.steps ?? []).map((s, n) => (
                <li key={s.id || n} className="step">
                  <span className="step-n display">{n + 1}</span>
                  <p className="step-text">{s.text}</p>
                </li>
              ))}
            </ol>
            {!r.steps?.length && <p className="faint d-none">No steps listed.</p>}
          </section>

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
            <MenuItem icon={<Users size={20} />} label={`Chat with ${shortName(p)}`} onClick={() => { setMore(false); openChat(other) }} />
            <MenuItem icon={<Trash2 size={20} />} label={mine ? 'Unsend' : 'Remove from inbox'} danger onClick={remove} />
          </div>
        </Sheet>
      </OnDemand>
    </>
  )
}

function Stat({ icon, label, value }: { icon?: ReactNode; label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">
        {icon}
        {label}
      </span>
      <b className="nowrap">{value}</b>
    </div>
  )
}

function groupBy<T extends { group?: string | null }>(items: T[]): [string | null, T[]][] {
  const out: [string | null, T[]][] = []
  for (const it of items) {
    const g = it.group ?? null
    const last = out[out.length - 1]
    if (last && last[0] === g) last[1].push(it)
    else out.push([g, [it]])
  }
  return out
}
