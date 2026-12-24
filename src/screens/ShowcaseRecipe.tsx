// One recipe from someone's profile (their favourites or ratings), read-only: the whole recipe as they have it, why
// it's on their profile (a favourite, their stars), and one tap to save a copy to my recipes. Opened from a card on
// the profile, its photo flies in from the card. Styled with the recipe page's own classes (RecipeDetail.css),
// side by side on a wide screen. HouseholdRecipeScreen is the same page for another household member's recipe that
// the shared plan uses (lib/cloud/household), opened from the planned meal.
import { AnimatePresence, motion, useIsPresent, useMotionValueEvent, useScroll, useTransform } from 'motion/react'
import { ArrowLeft, BookmarkPlus, Check, ExternalLink, Heart } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { fade, spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { useWide } from '../lib/useWide'
import { hostname } from '../lib/format'
import { friendlyMessage } from '../lib/cloud'
import { fileNew } from '../lib/organize/autofile'
import { copyOf, displayName, getShowcaseEntry, openProfile, saveFromShowcase, shortName, useProfiles, type ShowcaseEntry } from '../lib/cloud/social'
import { household, useHousehold, type HouseholdRecipe } from '../lib/cloud/household'
import { Spinner } from '../components/AccountSheets'
import { RecipeImage } from '../components/RecipeImage'
import { PersonAvatar } from '../components/social/People'
import { usePerson } from '../components/social/usePeople'
import { SnapshotSections, SnapshotStats } from '../components/social/SnapshotSections'
import { MiniStars } from '../components/social/MiniStars'
import './RecipeDetail.css'
import './SharedRecipe.css'
import './Profile.css'

export function ShowcaseRecipe({ uid, id, origin }: { uid: string; id: string; origin?: string }) {
  const listed = useProfiles((s) => s[uid]?.entries?.find((e) => e.id === id))
  const [fetched, setFetched] = useState<ShowcaseEntry | null | undefined>(undefined)
  useEffect(() => {
    if (listed) return
    let live = true
    getShowcaseEntry(uid, id)
      .then((e) => live && setFetched(e))
      .catch(() => live && setFetched(null))
    return () => {
      live = false
    }
  }, [uid, id, listed])
  const entry = listed ?? fetched
  if (entry === undefined) {
    return (
      <Shell>
        <div className="shr-wait">
          <Spinner size={24} />
        </div>
      </Shell>
    )
  }
  if (entry === null) {
    return (
      <Shell>
        <div className="empty shr-gone">
          <div className="art">
            <BookmarkPlus size={34} />
          </div>
          <h3>This recipe isn’t on their profile anymore</h3>
          <p>They may have changed what they show their friends.</p>
          <button type="button" className="btn btn-soft" onClick={() => nav.pop()}>
            Go back
          </button>
        </div>
      </Shell>
    )
  }
  return <Preview owner={uid} entry={entry} origin={origin} />
}

/** Another household member's recipe that the shared plan uses: read-only, with Save to my recipes. */
export function HouseholdRecipeScreen({ hid, id, origin }: { hid: string; id: string; origin?: string }) {
  const listed = useHousehold((s) => s.recipes[id])
  const [fetched, setFetched] = useState<HouseholdRecipe | null | undefined>(undefined)
  useEffect(() => {
    if (listed) return
    let live = true
    household
      .getRecipe(hid, id)
      .then((r) => live && setFetched(r))
      .catch(() => live && setFetched(null))
    return () => {
      live = false
    }
  }, [hid, id, listed])
  const h = listed ?? fetched
  const p = usePerson(h?.from)
  if (h === undefined) {
    return (
      <Shell>
        <div className="shr-wait">
          <Spinner size={24} />
        </div>
      </Shell>
    )
  }
  if (h === null) {
    return (
      <Shell>
        <div className="empty shr-gone">
          <div className="art">
            <BookmarkPlus size={34} />
          </div>
          <h3>This recipe isn’t shared with the household any more</h3>
          <p>Whoever planned it may have left the household, or taken it off the plan.</p>
          <button type="button" className="btn btn-soft" onClick={() => nav.pop()}>
            Go back
          </button>
        </div>
      </Shell>
    )
  }
  const entry: ShowcaseEntry = {
    id: h.id, title: h.title, image: h.image, imageColor: h.imageColor, thumb: h.thumb, favorite: false, rating: null, updatedAt: h.updatedAt, recipe: h.recipe,
  }
  const why = (
    <button type="button" className="shr-from pf-why" onClick={() => openProfile(h.from)}>
      <PersonAvatar uid={h.from} size={26} />
      <span>
        <b>{shortName(p, '…')}</b>’s recipe · on your shared plan
      </span>
    </button>
  )
  return <Preview owner={h.from} entry={entry} origin={origin} why={why} />
}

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

function Preview({ owner, entry, origin, why: whyLine }: { owner: string; entry: ShowcaseEntry; origin?: string; why?: ReactNode }) {
  const p = usePerson(owner)
  const r = entry.recipe
  const wide = useWide()
  const reduce = useReduceMotion()
  const copy = useData((s) => copyOf(s.recipes, owner, entry.id))
  const [busy, setBusy] = useState(false)
  const morph = !!origin && !reduce
  const layoutId = origin ? `img-${origin}-${entry.id}` : undefined
  const present = useIsPresent()

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, (v) => Math.max(0, Math.min(1, (v - 260) / 70)))
  const bar = useRef<HTMLDivElement>(null)
  useMotionValueEvent(barBg, 'change', (v) => bar.current?.classList.toggle('solid', v > 0.6))

  const image = entry.thumb ?? entry.image ?? r.image ?? null
  const short = shortName(p, '…')

  const save = async () => {
    if (busy) return
    if (copy) {
      buzz('light')
      nav.openRecipe(copy)
      return
    }
    buzz('medium')
    setBusy(true)
    try {
      const nid = await saveFromShowcase(owner, entry, { name: p?.displayName ?? null, handle: p?.handle ?? null })
      buzz('success')
      fileNew(nid, { filed: (cookbook) => `Saved “${entry.title}” to ${cookbook}`, plain: `Saved “${entry.title}” to your recipes`, action: { label: 'View', run: () => nav.openRecipe(nid) } })
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t save it. Try again.', icon: 'info' })
    } finally {
      setBusy(false)
    }
  }

  const heroImg = (
    <motion.div
      layoutId={layoutId}
      layoutCrossfade={false}
      className="d-hero-img"
      style={{ borderRadius: wide ? 26 : 0 }}
      initial={false}
      exit={!present && !document.querySelector(`[data-origin="${CSS.escape(layoutId ?? '')}"]`) ? { opacity: 0, transition: { duration: 0.18 } } : undefined}
      transition={spring.morph}
    >
      <RecipeImage image={image} color={entry.imageColor ?? r.imageColor} eager full alt={entry.title} />
    </motion.div>
  )

  const why = whyLine ?? (
    <button type="button" className="shr-from pf-why" onClick={() => openProfile(owner)}>
      <PersonAvatar uid={owner} size={26} />
      <span>
        {entry.favorite && entry.rating ? (
          <>
            <b>{short}</b> loves this <Heart size={13} fill="var(--heart)" strokeWidth={0} className="pf-why-heart" />
          </>
        ) : entry.favorite ? (
          <>
            From <b>{short}</b>’s favourites <Heart size={13} fill="var(--heart)" strokeWidth={0} className="pf-why-heart" />
          </>
        ) : (
          <>
            <b>{short}</b> rated it
          </>
        )}
      </span>
      {entry.rating ? <MiniStars n={entry.rating} /> : null}
    </button>
  )

  const head = (
    <header className="d-head">
      {why}
      <h1 className="display d-title">{entry.title}</h1>
      {(r.sourceName || r.sourceUrl) && (
        <p className="kicker d-source">
          {r.sourceName || hostname(r.sourceUrl)}
          {r.cuisine ? <span className="faint"> · {r.cuisine}</span> : null}
        </p>
      )}
      {r.description && <p className="d-desc muted">{r.description}</p>}
    </header>
  )

  const source = r.sourceUrl && (
    <a className="d-link" href={r.sourceUrl} target="_blank" rel="noreferrer">
      <ExternalLink size={16} /> Original on {hostname(r.sourceUrl)}
    </a>
  )

  const cta = (
    <motion.button
      type="button"
      className={`btn btn-block ${wide ? 'dw-cta-btn' : 'd-cta-btn'} ${copy ? 'btn-soft' : 'btn-primary'}`}
      whileTap={{ scale: 0.96 }}
      onClick={save}
      disabled={busy}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={busy ? 'busy' : copy ? 'saved' : 'save'}
          className="pf-cta-icon"
          initial={reduce ? { opacity: 0 } : { scale: 0.3, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={reduce ? { opacity: 0 } : { scale: 0.3, opacity: 0 }}
          transition={spring.pop}
        >
          {busy ? <Spinner size={18} /> : copy ? <Check size={19} strokeWidth={2.8} /> : <BookmarkPlus size={19} />}
        </motion.span>
      </AnimatePresence>
      {busy ? 'Saving…' : copy ? 'Saved · Open my copy' : 'Save to my recipes'}
    </motion.button>
  )

  const topBar = (
    <motion.div
      ref={bar}
      className={wide ? 'd-bar dw-bar' : 'd-bar'}
      initial={morph ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      exit={morph ? { opacity: 0, transition: fade.out } : undefined}
      transition={{ duration: 0.2, delay: 0.12 }}
    >
      <motion.div className="d-bar-bg" style={{ opacity: barBg }} />
      <button type="button" className="icon-btn glass" aria-label="Back" onClick={() => nav.pop()}>
        <ArrowLeft size={22} strokeWidth={2.4} />
      </button>
      <motion.h2 className="d-bar-title" style={{ opacity: barBg }}>
        {entry.title}
      </motion.h2>
      <button type="button" className="icon-btn glass pf-bar-person" aria-label={`${p ? displayName(p) : 'Their'} profile`} onClick={() => openProfile(owner)}>
        <PersonAvatar uid={owner} size={30} />
      </button>
    </motion.div>
  )

  if (wide) {
    return (
      <>
        <div className="dw">
          <aside className="dw-side">
            <div className="dw-side-scroll scroll-y">
              <div className="dw-photo">{heroImg}</div>
              <motion.div
                className="dw-info"
                initial={morph ? { opacity: 0, y: 24 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={morph ? { opacity: 0, transition: fade.out } : undefined}
                transition={{ ...spring.settle, delay: 0.06 }}
              >
                {head}
                <SnapshotStats r={r} />
              </motion.div>
            </div>
            <motion.div
              className="dw-cta"
              initial={morph ? { opacity: 0, y: 40 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={morph ? { opacity: 0, transition: fade.out } : undefined}
              transition={{ ...spring.settle, delay: 0.12 }}
            >
              {cta}
            </motion.div>
          </aside>
          <motion.main
            className="dw-main scroll-y"
            ref={scroller}
            initial={morph ? { opacity: 0, x: 48 } : false}
            animate={{ opacity: 1, x: 0 }}
            exit={morph ? { opacity: 0, x: 32, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } } : undefined}
            transition={{ x: spring.morph, opacity: { duration: 0.24, ease: [0.22, 1, 0.36, 1] } }}
          >
            <SnapshotSections
              r={r}
              split={(ingredients, method) => (
                <div className="dw-cols">
                  <div className="dw-col dw-col-ing">{ingredients}</div>
                  <div className="dw-col dw-col-steps">{method}</div>
                </div>
              )}
            />
            <div className="dw-more">{source}</div>
          </motion.main>
        </div>
        {topBar}
      </>
    )
  }

  return (
    <>
      <div className="d-scroll scroll-y" ref={scroller}>
        <div className="d-hero">{heroImg}</div>
        <motion.article
          className="d-body"
          initial={morph ? { y: 90, opacity: 0 } : reduce ? false : { y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={morph ? { y: 60, opacity: 0, transition: { y: spring.morph, opacity: { duration: 0.16, ease: [0.4, 0, 1, 1] } } } : undefined}
          transition={{ y: morph ? spring.morph : spring.settle, opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } }}
        >
          {head}
          <SnapshotStats r={r} />
          <SnapshotSections r={r} />
          {source}
          <div style={{ height: 130 }} />
        </motion.article>
      </div>

      {topBar}

      <motion.div
        className="d-cta"
        initial={reduce ? false : { y: 120 }}
        animate={{ y: 0 }}
        exit={morph ? { y: 140, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } } : undefined}
        transition={{ ...spring.settle, delay: 0.1 }}
      >
        {cta}
      </motion.div>
    </>
  )
}
