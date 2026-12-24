import { AnimatePresence, motion, useIsPresent, useMotionValueEvent, useScroll, useTransform } from 'motion/react'
import {
  ArrowLeft, BookMarked, CalendarPlus, Check, ChefHat, Copy, Crop, ExternalLink, Flame, ImagePlus, Lock, Minus, MoreHorizontal,
  Pencil, Play, Plus, Share2, ShoppingBasket, Timer, Trash2, Users, Utensils,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Ingredient, Recipe, UnitSystem } from '../types'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { useTimers } from '../store/timers'
import { RecipeImage } from '../components/RecipeImage'
import { HeartButton } from '../components/HeartButton'
import { Stars } from '../components/Stars'
import { OnDemand, Sheet } from '../components/Sheet'
import { AddToPlanSheet } from '../components/AddToPlanSheet'
import { CookbookPickerSheet } from '../components/CookbookPickerSheet'
import { findTimers, timerAction, formatIngredient } from '../lib/parse'
import { hostname, minutesLabel, noteSuffix, plural, totalMinutes } from '../lib/format'
import { buzz } from '../lib/haptics'
import { share } from '../lib/platform'
import { appWidth, fade, originEl, spring as springs } from '../lib/motion'
import { useAuth } from '../lib/cloud'
import { useWide } from '../lib/useWide'
import { SendSheet } from '../components/social/SendSheet'
import { flyToTab } from '../lib/fly'
import { RecipeComments } from '../components/social/Comments'
import { FindPhotoButton, PhotoFinder } from '../components/PhotoFinder'
import { applyRecipePhoto, canAdjust } from '../lib/photoFinder'
import { CookingHelpCard, ExplainButton, HelpButton, TermMark } from '../components/HelpDoors'
import { findTerms } from '../lib/help/terms'
import { EatSheet, NutritionCard, NutritionSheet } from '../components/nutrition/NutritionDoors'
import { perServing, useNutritionPrefs } from '../lib/nutrition'
import { kcal, nutritionLine, servingWord } from '../lib/nutrition/format'
import { servingCheck } from '../lib/nutrition/yield'
import './RecipeDetail.css'

const spring = springs.settle

export function RecipeDetail({ id, origin, servings }: { id: string; origin?: string; servings?: number }) {
  const recipe = useData((s) => s.recipes[id])
  // Keep rendering the last known recipe while the screen animates out after a delete.
  const last = useRef(recipe)
  if (recipe) last.current = recipe
  const r = recipe ?? last.current
  if (!r) return null
  return <Detail r={r} origin={origin} initialServings={servings} />
}

function Detail({ r, origin, initialServings }: { r: Recipe; origin?: string; initialServings?: number }) {
  const settings = useData((s) => s.settings)
  const { toggleFavorite, setRating, addRecipeToGroceries, deleteRecipe, addRecipe, markCooked } = useData.getState()
  const collections = useData((s) => s.collections)

  const [servings, setServings] = useState(initialServings || r.servings || 1)
  // The recipe's own yield changed (edited): start over from it, or every amount would be scaled wrongly.
  const [baseServings, setBaseServings] = useState(r.servings)
  if (r.servings !== baseServings) {
    setBaseServings(r.servings)
    setServings(r.servings || 1)
  }
  const [system, setSystem] = useState<UnitSystem>(settings.units)
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
  const [sheet, setSheet] = useState<null | 'plan' | 'cookbooks' | 'more' | 'groceries' | 'share' | 'photo' | 'adjust' | 'nutrition' | 'eat'>(null)
  const nutritionPrefs = useNutritionPrefs()
  const serving = perServing(r)
  // A serving count that can't be right (a batch of candy as 4 servings): the summary shows the whole batch instead.
  const servingDoubt = serving?.from === 'ingredients' ? servingCheck(r, serving.per.calories) : null
  // With accounts in this build, Share offers sending it to a friend in the app (or as text); without, it's text.
  const accounts = useAuth((s) => s.status !== 'disabled')

  const factor = r.servings ? servings / r.servings : 1
  // A wide screen (a kitchen display) lays the same pieces out side by side: see the end of this component.
  const wide = useWide()
  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  // Scroll-linked chrome reads the hero height from a ref and writes classes straight to the DOM:
  // scrolling never re-renders this (large) tree.
  const hero = useRef<HTMLDivElement>(null)
  const heroH = useRef(Math.min(window.innerWidth, 560) * 1.25)
  useLayoutEffect(() => {
    const el = hero.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const h = e.contentRect.height
      if (h) heroH.current = h
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [wide])
  const barBg = useTransform(scrollY, (v) => Math.max(0, Math.min(1, (v - (heroH.current - 150)) / 70)))
  const heroY = useTransform(scrollY, (v) => Math.max(0, Math.min(v, heroH.current)) * 0.35)
  const bar = useRef<HTMLDivElement>(null)
  useMotionValueEvent(barBg, 'change', (v) => bar.current?.classList.toggle('solid', v > 0.6))

  // Shared-element morph (opened from a card) vs a plain slide (opened from a link, a plan, cook mode...).
  const morph = !!origin
  const layoutId = morph ? `img-${origin}-${r.id}` : undefined
  const present = useIsPresent()
  // The page body rides along with the photo: its top edge starts where the card's bottom edge is and
  // travels with the same spring, so the content rises attached to the growing picture.
  const [rideIn] = useState(() => {
    const card = originEl(layoutId)?.getBoundingClientRect()
    if (!card) return 44
    const heroBottom = Math.min(appWidth(), window.innerHeight * 0.72 * 0.8) * 1.25
    return clamp(card.bottom - heroBottom, 44, 420)
  })
  // On the way back the photo flies home to its card and the body rides back down with it. If the card is
  // gone (unfavourited, deleted, filtered away), the photo fades out in place instead of vanishing.
  const exit = useMemo(() => {
    if (present || !morph) return null
    const card = useData.getState().recipes[r.id] ? originEl(layoutId)?.getBoundingClientRect() : undefined
    const now = hero.current?.getBoundingClientRect()
    if (!card || !now) return { orphan: true, ride: 36 }
    return { orphan: false, ride: clamp(card.bottom - now.bottom, -160, 460) }
  }, [present, morph, layoutId, r.id])

  const total = totalMinutes(r)
  const groups = useMemo(() => groupBy(r.ingredients), [r.ingredients])
  const stepGroups = useMemo(() => groupBy(r.steps), [r.steps])
  const cookbookNames = r.collectionIds.map((c) => collections[c]?.name).filter(Boolean)

  const toggleIng = (iid: string) => {
    buzz('selection')
    setChecked((s) => {
      const n = new Set(s)
      if (n.has(iid)) n.delete(iid)
      else n.add(iid)
      return n
    })
  }

  const doShare = async () => {
    const lines = [
      r.title,
      '',
      ...r.ingredients.map((i) => '• ' + i.raw),
      '',
      ...r.steps.map((s, n) => `${n + 1}. ${s.text}`),
      ...(nutritionPrefs.calories && serving ? [`\n${nutritionLine(serving.per, nutritionPrefs.cost ? serving.cost : null)}`] : []),
      r.sourceUrl ? `\n${r.sourceUrl}` : '',
    ]
    const res = await share({ title: r.title, text: lines.join('\n'), url: r.sourceUrl ?? undefined })
    if (res === 'copied') toast({ text: 'Recipe copied to clipboard', icon: 'check' })
  }

  const heroImg = (
    <motion.div
      layoutId={layoutId}
      // The photo flies at full opacity and its card hides at once: no crossfade, no double image.
      layoutCrossfade={false}
      className="d-hero-img"
      style={{ borderRadius: wide ? 26 : 0 }}
      initial={false}
      exit={exit?.orphan ? { opacity: 0, scale: 0.94, transition: { duration: 0.2 } } : undefined}
      transition={springs.morph}
      onLayoutAnimationStart={() => promote(hero.current, true)}
      onLayoutAnimationComplete={() => promote(hero.current, false)}
    >
      <RecipeImage image={r.image} color={r.imageColor} eager full alt={r.title} />
    </motion.div>
  )

  const headPart = (
    <>
      <header className="d-head">
        {(r.sourceName || r.sourceUrl) && (
          <p className="kicker d-source">
            {r.sourceName || hostname(r.sourceUrl)}
            {r.cuisine ? <span className="faint"> · {r.cuisine}</span> : null}
          </p>
        )}
        <h1 className="display d-title">{r.title}</h1>
        <div className="d-rating">
          <Stars value={r.rating} onChange={(v) => setRating(r.id, v)} size={20} />
          {r.timesCooked > 0 && (
            <span className="faint d-cooked">
              <ChefHat size={14} /> Cooked {r.timesCooked}×
            </span>
          )}
        </div>
        {r.description && <p className="d-desc muted">{r.description}</p>}
      </header>
    </>
  )

  const statsPart = (
    <>
      {(total || r.prepMinutes || r.cookMinutes || (nutritionPrefs.calories && serving?.per.calories)) ? (
        <div className="d-stats">
          {total ? <Stat icon={<Timer size={18} />} label="Total" value={minutesLabel(total)!} /> : null}
          {r.prepMinutes ? <Stat label="Prep" value={minutesLabel(r.prepMinutes)!} /> : null}
          {r.cookMinutes ? <Stat label="Cook" value={minutesLabel(r.cookMinutes)!} /> : null}
          {nutritionPrefs.calories && serving?.per.calories ? (
            servingDoubt ? (
              <Stat icon={<Flame size={18} />} label="Whole batch" value={`${kcal(servingDoubt.total)} kcal`} />
            ) : (
              <Stat icon={<Flame size={18} />} label={`Per ${servingWord(r, 1)}`} value={`${kcal(serving.per.calories)} kcal`} />
            )
          ) : null}
        </div>
      ) : null}
    </>
  )

  const actionsPart = (
    <>
      <div className="d-actions">
        <Action act="plan" icon={<CalendarPlus size={21} />} label="Plan" onClick={() => setSheet('plan')} />
        <Action act="shop" icon={<ShoppingBasket size={21} />} label="Shop" onClick={() => setSheet('groceries')} />
        <Action
          icon={<BookMarked size={21} />}
          label={cookbookNames.length ? 'Saved' : 'Save'}
          active={cookbookNames.length > 0}
          onClick={() => setSheet('cookbooks')}
        />
        <Action icon={<Share2 size={21} />} label="Share" onClick={() => (accounts ? setSheet('share') : void doShare())} />
      </div>
    </>
  )

  const tagsPart = (
    <>
      {r.tags.length > 0 && (
        <div className="d-tags">
          {r.tags.map((t) => (
            <button
              key={t}
              type="button"
              className="d-tag"
              aria-label={`Show recipes tagged ${t}`}
              onClick={() => {
                buzz('light')
                useNav.getState().showTag(t)
              }}
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </>
  )

  // Cooking help: watch it made, ask about it, the techniques it uses (components/HelpDoors.tsx)
  const helpPart = <CookingHelpCard recipe={r} />

  const ingredientsPart = (
    <>
      {/* Ingredients */}
      <section className="d-section">
        <div className="d-section-head">
          <h2 className="display">Ingredients</h2>
          <UnitToggle value={system} onChange={setSystem} />
        </div>

        <div className="d-servings">
          <span className="d-servings-label">
            <Users size={18} /> {r.servingsLabel && r.servingsLabel !== 'servings' ? capital(r.servingsLabel) : 'Servings'}
          </span>
          <div className="stepper">
            <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="Fewer" onClick={() => { buzz('selection'); setServings((s) => Math.max(1, s - 1)) }}>
              <Minus size={18} strokeWidth={2.6} />
            </motion.button>
            <div className="stepper-val">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span key={servings} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 34 }}>
                  {servings}
                </motion.span>
              </AnimatePresence>
            </div>
            <motion.button type="button" whileTap={{ scale: 0.82 }} aria-label="More" onClick={() => { buzz('selection'); setServings((s) => s + 1) }}>
              <Plus size={18} strokeWidth={2.6} />
            </motion.button>
          </div>
        </div>

        {/* Calories, macros and cost per serving (components/nutrition); what the stepper's servings add up to */}
        <NutritionCard recipe={r} servings={servings} onOpen={() => setSheet('nutrition')} onAte={() => setSheet('eat')} />

        {groups.map(([g, items]) => (
          <div key={g ?? '_'} className="d-group">
            {g && <h3 className="d-group-title">{g}</h3>}
            <ul className="ing-list">
              {items.map((ing) => (
                <IngredientRow key={ing.id} ing={ing} factor={factor} system={system} checked={checked.has(ing.id)} onToggle={() => toggleIng(ing.id)} />
              ))}
            </ul>
          </div>
        ))}
        {r.ingredients.length === 0 && <p className="faint d-none">No ingredients yet.</p>}
      </section>
    </>
  )

  const methodPart = (
    <>
      {/* Steps */}
      <section className="d-section">
        <div className="d-section-head">
          <h2 className="display">Method</h2>
          {r.steps.length > 0 && <span className="faint d-count">{plural(r.steps.length, 'step')}</span>}
        </div>
        {stepGroups.map(([g, steps]) => (
          <div key={g ?? '_'} className="d-group">
            {g && <h3 className="d-group-title">{g}</h3>}
            <ol className="step-list">
              {steps.map((s) => (
                <li key={s.id} className="step">
                  <span className="step-n display">{r.steps.indexOf(s) + 1}</span>
                  <p className="step-text">
                    <StepText text={s.text} recipeId={r.id} />
                  </p>
                  <ExplainButton recipeId={r.id} index={r.steps.indexOf(s)} />
                </li>
              ))}
            </ol>
          </div>
        ))}
        {r.steps.length === 0 && <p className="faint d-none">No steps yet.</p>}
      </section>
    </>
  )

  const notesPart = (
    <>
      {/* Notes: never sent with a shared recipe, and synced only to my own account */}
      <section className="d-section">
        <div className="d-section-head">
          <h2 className="display">Private notes</h2>
          <span className="d-private">
            <Lock size={13} strokeWidth={2.6} /> Only you
          </span>
        </div>
        <NotesField id={r.id} notes={r.notes ?? ''} />
      </section>
    </>
  )

  const commentsPart = (
    <>
      {/* Comments: for recipes I've shared, or saved from someone (people it was shared with see them) */}
      <RecipeComments recipe={r} />
    </>
  )

  const sourcePart = (
    <>
      {r.originalUrl && (
        <a className="d-link" href={r.originalUrl} target="_blank" rel="noreferrer">
          <ExternalLink size={16} /> Full recipe on {hostname(r.originalUrl)}
        </a>
      )}
      {r.sourceUrl && (
        <a className="d-link" href={r.sourceUrl} target="_blank" rel="noreferrer">
          <ExternalLink size={16} /> {r.originalUrl ? 'View the post on' : 'View original on'} {hostname(r.sourceUrl)}
        </a>
      )}
    </>
  )

  // The recipe's photo flies from the button that did it into the toast that says where it went.
  const flyFrom = (tab: 'plan' | 'groceries') =>
    flyToTab(scroller.current?.closest('.stack-screen')?.querySelector(`[data-act="${tab === 'plan' ? 'plan' : 'shop'}"]`), tab, { picture: hero.current })

  const startCooking = () => {
    buzz('medium')
    useNav.getState().push({ name: 'cook', id: r.id, servings, system })
  }

  // Back, favourite, more. On a wide screen it floats over the photo panel and the page, with no title band.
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
      <motion.h2 className="d-bar-title" style={{ opacity: barBg }}>{r.title}</motion.h2>
      <HelpButton recipeId={r.id} />
      <HeartButton on={r.favorite} onToggle={() => toggleFavorite(r.id)} className="icon-btn glass" />
      <button type="button" className="icon-btn glass" aria-label="More" onClick={() => setSheet('more')}>
        <MoreHorizontal size={22} strokeWidth={2.4} />
      </button>
    </motion.div>
  )

  const sheets = (
    <>
        <OnDemand open={sheet === 'plan'}>
          <AddToPlanSheet open={sheet === 'plan'} onClose={() => setSheet(null)} recipe={r} servings={servings} onAdded={() => flyFrom('plan')} />
        </OnDemand>
        <OnDemand open={sheet === 'cookbooks'}>
          <CookbookPickerSheet open={sheet === 'cookbooks'} onClose={() => setSheet(null)} recipe={r} />
        </OnDemand>
        <OnDemand open={sheet === 'groceries'}>
        <GrocerySheet
          open={sheet === 'groceries'}
          onClose={() => setSheet(null)}
          recipe={r}
          factor={factor}
          system={system}
          onAdd={(ids) => {
            let n = 0
            const undo = useData.getState().trackGroceries(() => (n = addRecipeToGroceries(r.id, factor, ids)))
            setSheet(null)
            buzz('success')
            toast({ text: `${plural(n, 'item')} added to your list`, icon: 'cart', action: { label: 'Undo', run: undo } }, 5000)
            flyFrom('groceries')
          }}
        />
        </OnDemand>
        <PhotoFinder
          open={sheet === 'photo' || sheet === 'adjust'}
          mode={sheet === 'adjust' ? 'adjust' : 'find'}
          recipe={r}
          target={() => hero.current?.querySelector<HTMLElement>('.d-hero-img') ?? null}
          onPick={(p) => applyRecipePhoto(r.id, p)}
          onClose={() => setSheet(null)}
        />
        <NutritionSheet open={sheet === 'nutrition'} onClose={() => setSheet(null)} recipeId={r.id} servings={servings} />
        <OnDemand open={sheet === 'eat'}>
          <EatSheet open={sheet === 'eat'} onClose={() => setSheet(null)} recipe={r} />
        </OnDemand>
        <OnDemand open={sheet === 'share'}>
          <SendSheet open={sheet === 'share'} onClose={() => setSheet(null)} recipe={r} onShareText={() => void doShare()} />
        </OnDemand>
        <OnDemand open={sheet === 'more'}>
        <Sheet open={sheet === 'more'} onClose={() => setSheet(null)}>
          <div className="menu">
            <MenuItem icon={<Pencil size={20} />} label="Edit recipe" onClick={() => { setSheet(null); nav.push({ name: 'edit', id: r.id }) }} />
            {/* the photo lands in the hero: bring it into view first */}
            <MenuItem icon={<ImagePlus size={20} />} label={r.image ? 'Change photo' : 'Find a photo'} onClick={() => { scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }); setSheet('photo') }} />
            {canAdjust(r.image) && (
              <MenuItem icon={<Crop size={20} />} label="Adjust photo" onClick={() => { scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }); setSheet('adjust') }} />
            )}
            <MenuItem
              icon={<Check size={20} />}
              label="Mark as cooked today"
              onClick={() => {
                markCooked(r.id)
                setSheet(null)
                buzz('success')
                toast({ text: 'Nice. Logged as cooked.', icon: 'check' })
              }}
            />
            {nutritionPrefs.calories && serving && (
              <MenuItem icon={<Utensils size={20} />} label="I ate this" onClick={() => setSheet('eat')} />
            )}
            <MenuItem
              icon={<Copy size={20} />}
              label="Duplicate"
              onClick={() => {
                const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = r
                const nid = addRecipe({ ...rest, title: r.title + ' (copy)', timesCooked: 0 })
                setSheet(null)
                nav.pop()
                setTimeout(() => nav.openRecipe(nid), 220)
              }}
            />
            <MenuItem
              icon={<Trash2 size={20} />}
              label="Delete recipe"
              danger
              onClick={() => {
                setSheet(null)
                nav.pop()
                const undo = deleteRecipe(r.id)
                buzz('warning')
                toast({ text: `Deleted “${r.title}”`, icon: 'trash', action: { label: 'Undo', run: undo } })
              }}
            />
          </div>
        </Sheet>
        </OnDemand>
    </>
  )

  if (wide)
    return (
      <>
        <div className="dw">
          <aside className="dw-side">
            <div className="dw-side-scroll scroll-y">
              <div className="dw-photo" ref={hero}>
                {heroImg}
                {!r.image && <FindPhotoButton onClick={() => setSheet('photo')} />}
              </div>
              <motion.div
                className="dw-info"
                initial={morph ? { opacity: 0, y: 24 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={morph ? { opacity: 0, transition: fade.out } : undefined}
                transition={{ ...spring, delay: 0.06 }}
              >
                {headPart}
                {statsPart}
                {actionsPart}
                {tagsPart}
                {helpPart}
              </motion.div>
            </div>
            <motion.div
              className="dw-cta"
              initial={morph ? { opacity: 0, y: 40 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={morph ? { opacity: 0, transition: fade.out } : undefined}
              transition={{ ...spring, delay: 0.12 }}
            >
              <motion.button
                type="button"
                className="btn btn-primary btn-block dw-cta-btn"
                whileTap={{ scale: 0.97 }}
                disabled={r.steps.length === 0}
                onClick={startCooking}
              >
                <Play size={22} fill="currentColor" /> Start cooking
              </motion.button>
            </motion.div>
          </aside>
          <motion.main
            className="dw-main scroll-y"
            ref={scroller}
            initial={morph ? { opacity: 0, x: 48 } : false}
            animate={{ opacity: 1, x: 0 }}
            exit={morph ? { opacity: 0, x: 32, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } } : undefined}
            transition={{ x: springs.morph, opacity: { duration: 0.24, ease: [0.22, 1, 0.36, 1] } }}
          >
            <div className="dw-cols">
              <div className="dw-col dw-col-ing">{ingredientsPart}</div>
              <div className="dw-col dw-col-steps">{methodPart}</div>
            </div>
            <div className="dw-more">
              {notesPart}
              {commentsPart}
              {sourcePart}
            </div>
          </motion.main>
        </div>
        {topBar}
        {sheets}
      </>
    )

  return (
    <>
      <div className="d-scroll scroll-y" ref={scroller}>
        <motion.div className="d-hero" style={{ y: heroY }} ref={hero}>
          {heroImg}
          {!r.image && <FindPhotoButton onClick={() => setSheet('photo')} />}
        </motion.div>

        <motion.article
          className="d-body"
          initial={morph ? { y: rideIn, opacity: 0 } : false}
          animate={{ y: 0, opacity: 1 }}
          exit={
            exit
              ? { y: exit.ride, opacity: 0, transition: { y: springs.morph, opacity: { duration: 0.16, ease: [0.4, 0, 1, 1] } } }
              : undefined
          }
          transition={{ y: springs.morph, opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } }}
          onAnimationStart={() => willChange(scroller.current?.querySelector('.d-body'), true)}
          onAnimationComplete={() => willChange(scroller.current?.querySelector('.d-body'), false)}
        >
          {headPart}
          {statsPart}
          {actionsPart}
          {tagsPart}
          {helpPart}
          {ingredientsPart}
          {methodPart}
          {notesPart}
          {commentsPart}
          {sourcePart}
          <div style={{ height: 120 }} />
        </motion.article>
      </div>

      {topBar}

      {/* Start cooking */}
      <motion.div
        className="d-cta"
        initial={morph ? { y: 120 } : false}
        animate={{ y: 0 }}
        exit={morph ? { y: 140, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } } : undefined}
        transition={{ ...spring, delay: 0.1 }}
      >
        <motion.button
          type="button"
          className="btn btn-primary btn-block d-cta-btn"
          whileTap={{ scale: 0.96 }}
          disabled={r.steps.length === 0}
          onClick={startCooking}
        >
          <Play size={18} fill="currentColor" /> Start cooking
        </motion.button>
      </motion.div>

      {sheets}
    </>
  )
}

/**
 * Uncontrolled (typing never re-renders the page), saved on blur and when the screen goes away mid-edit
 * (a back swipe doesn't always blur). Follows edits made elsewhere, e.g. in the editor.
 */
function NotesField({ id, notes }: { id: string; notes: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const saved = useRef(notes)
  useEffect(() => {
    saved.current = notes
    const el = ref.current
    if (el && document.activeElement !== el && el.value !== notes) el.value = notes
  }, [notes])
  const commit = (value: string) => {
    if (value === saved.current) return
    saved.current = value
    useData.getState().updateRecipe(id, { notes: value })
  }
  useEffect(() => {
    const el = ref.current
    return () => {
      if (el) commit(el.value)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <textarea
      ref={ref}
      className="textarea d-notes"
      aria-label="Private notes"
      placeholder="Swaps, tweaks, what to try next time. Only you see these."
      defaultValue={notes}
      onBlur={(e) => commit(e.target.value)}
    />
  )
}

export function IngredientRow({ ing, factor, system, checked, onToggle }: { ing: Ingredient; factor: number; system: UnitSystem; checked: boolean; onToggle: () => void }) {
  const f = formatIngredient(ing, { factor, system })
  return (
    <li>
      <button type="button" className={`ing ${checked ? 'done' : ''}`} onClick={onToggle} aria-pressed={checked}>
        <span className="ing-check">
          {/* the tick draws itself (CSS stroke animation: no motion component per row) */}
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
            <path d="M5 12.5l4.2 4.2L19 7" pathLength={1} fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="ing-amt">
          {f.amount}
          {f.unit ? <span className="ing-unit"> {f.unit}</span> : null}
        </span>
        <span className="ing-name">
          {f.name}
          {f.note ? <span className="faint">{noteSuffix(f.note)}</span> : null}
          {ing.optional ? <span className="faint"> (optional)</span> : null}
        </span>
      </button>
    </li>
  )
}

/** Step text with detected durations turned into tappable timer chips, and techniques ("fold") softly marked. */
export function StepText({ text, recipeId, large }: { text: string; recipeId: string; large?: boolean }) {
  const start = useTimers((s) => s.start)
  const parts = useMemo(() => {
    const found = findTimers(text)
    const out: ReactNode[] = []
    let i = 0
    // a technique inside a timer's words stays part of the timer
    const terms = findTerms(text).filter((h) => !found.some((t) => h.start < t.end && t.start < h.end))
    const plain = (to: number) => {
      for (const h of terms) {
        if (h.start < i || h.end > to) continue
        if (h.start > i) out.push(text.slice(i, h.start))
        out.push(
          <TermMark key={`t${h.start}`} id={h.id} recipeId={recipeId}>
            {text.slice(h.start, h.end)}
          </TermMark>,
        )
        i = h.end
      }
      if (to > i) out.push(text.slice(i, to))
      i = to
    }
    found.forEach((t, n) => {
      if (t.start > i) plain(t.start)
      out.push(
        <button
          key={n}
          type="button"
          className={`timer-chip ${large ? 'lg' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            const action = timerAction(text, t.start)
            const label = action ? `${action} · ${t.label}` : capital(t.label)
            start(label, t.seconds, recipeId)
            toast({ text: `Timer started: ${label}`, icon: 'check' }, 1800)
          }}
        >
          <Timer size={large ? 18 : 14} strokeWidth={2.6} />
          {text.slice(t.start, t.end)}
        </button>,
      )
      i = t.end
    })
    if (i < text.length) plain(text.length)
    return out
  }, [text, recipeId, start, large])
  return <>{parts}</>
}

function GrocerySheet({ open, onClose, recipe, factor, system, onAdd }: { open: boolean; onClose: () => void; recipe: Recipe; factor: number; system: UnitSystem; onAdd: (ids: string[]) => void }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(recipe.ingredients.map((i) => i.id)))
  // Every opening starts with everything ticked (the recipe may have been edited since last time).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSel(new Set(recipe.ingredients.map((i) => i.id)))
  }
  const all = sel.size === recipe.ingredients.length
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add to list"
      action={
        <button type="button" className="btn btn-ghost" onClick={() => setSel(all ? new Set() : new Set(recipe.ingredients.map((i) => i.id)))}>
          {all ? 'None' : 'All'}
        </button>
      }
    >
      <p className="muted" style={{ marginBottom: 12, fontSize: 14 }}>Untick what you already have.</p>
      <ul className="ing-list ing-pick">
        {recipe.ingredients.map((ing) => (
          <IngredientRow
            key={ing.id}
            ing={ing}
            factor={factor}
            system={system}
            checked={sel.has(ing.id)}
            onToggle={() => {
              buzz('selection')
              setSel((s) => {
                const n = new Set(s)
                if (n.has(ing.id)) n.delete(ing.id)
                else n.add(ing.id)
                return n
              })
            }}
          />
        ))}
      </ul>
      <div style={{ position: 'sticky', bottom: 0, paddingTop: 14, background: 'linear-gradient(transparent, var(--surface) 30%)' }}>
        <button type="button" className="btn btn-primary btn-block" disabled={sel.size === 0} onClick={() => onAdd([...sel])}>
          <ShoppingBasket size={18} /> Add {sel.size} item{sel.size === 1 ? '' : 's'}
        </button>
      </div>
    </Sheet>
  )
}

function UnitToggle({ value, onChange }: { value: UnitSystem; onChange: (v: UnitSystem) => void }) {
  const opts: [UnitSystem, string][] = [['original', 'Original'], ['us', 'US'], ['metric', 'Metric']]
  return (
    <div className="seg" role="radiogroup" aria-label="Units">
      {opts.map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} onClick={() => { buzz('selection'); onChange(k) }}>
          {value === k && <motion.span layoutId="unit-seg" className="seg-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
          <span>{l}</span>
        </button>
      ))}
    </div>
  )
}

function Stat({ icon, label, value }: { icon?: ReactNode; label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{icon}{label}</span>
      <b className="nowrap">{value}</b>
    </div>
  )
}

function Action({ icon, label, onClick, active, act }: { icon: ReactNode; label: string; onClick: () => void; active?: boolean; act?: string }) {
  return (
    <button type="button" className={`d-action press ${active ? 'on' : ''}`} data-act={act} onClick={() => { buzz('light'); onClick() }}>
      <span className="d-action-icon">{icon}</span>
      <span>{label}</span>
    </button>
  )
}

export function MenuItem({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" className={`menu-item ${danger ? 'danger' : ''}`} onClick={() => { buzz('light'); onClick() }}>
      <span className="menu-icon">{icon}</span>
      {label}
    </button>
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

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Promotes an element to its own compositor layer only while it moves (no repaint per frame, no idle layers). */
function willChange(el: Element | null | undefined, on: boolean) {
  if (el instanceof HTMLElement) el.style.willChange = on ? 'transform, opacity' : ''
}
/** The hero (and its parallax wrapper) lifts above the page body while it flies. */
function promote(heroWrap: HTMLElement | null, on: boolean) {
  if (!heroWrap) return
  heroWrap.classList.toggle('flying', on)
  willChange(heroWrap.firstElementChild, on)
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}
