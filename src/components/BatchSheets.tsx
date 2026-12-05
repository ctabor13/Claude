// Sheets for acting on several recipes at once (select mode, in the library or a cookbook): put them all in a
// cookbook (or move them from one to another), plan them one per day from a chosen day, or share them with friends or
// other apps. Same look as the single-recipe CookbookPickerSheet, AddToPlanSheet and SendSheet.
import { AnimatePresence, motion } from 'motion/react'
import { Plus, Send, Share2, WandSparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ID, MealSlot, Recipe } from '../types'
import { Sheet } from './Sheet'
import { planDays, useData } from '../store/data'
import { nav } from '../store/nav'
import { toast } from '../store/toast'
import { CollectionIcon, COLLECTION_COLORS } from './CollectionIcon'
import { SLOTS } from './AddToPlanSheet'
import { RecipeImage } from './RecipeImage'
import { Spinner } from './AccountSheets'
import { PeoplePicker, SignInPrompt } from './social/People'
import { addDays, fmtMonthDay, fmtWeekday, fmtWeekdayLong, fromKey, relativeDay, toKey } from '../lib/dates'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { flyToTab, recipeImages } from '../lib/fly'
import { recipesText } from '../lib/shareText'
import { shareOut } from '../lib/shareOut'
import { friendlyMessage, useAuth } from '../lib/cloud'
import { LIMITS, listNames, openChat, shortName, social, useSocial } from '../lib/cloud/social'
import { openOrganize, preloadOrganize } from '../lib/organize/store'
import './social/social.css'

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const meals = (n: number, slot: MealSlot) => plural(n, slot, slot === 'lunch' ? 'lunches' : slot + 's')

/**
 * Puts every selected recipe in the cookbook you tap (or a new one). With `move`, they leave that cookbook as they go
 * (one Undo puts everything back). `origin` finds their photos on screen, which fly to where they went. Or "Sort into
 * cookbooks for me": the organizer suggests a cookbook for each (OrganizeSheet).
 */
export function BatchCookbookSheet({ open, onClose, ids, onDone, origin, move }: {
  open: boolean
  onClose: () => void
  ids: ID[]
  onDone: () => void
  origin?: string
  move?: { from: ID; name: string }
}) {
  const collections = useData((s) => s.collections)
  const addCollection = useData((s) => s.addCollection)
  const [name, setName] = useState('')
  const list = Object.values(collections).sort((a, b) => a.order - b.order)
  const shown = move ? list.filter((c) => c.id !== move.from) : list

  const put = (collectionId: ID, cookbook: string) => {
    const flying = origin ? recipeImages(ids, origin) : []
    buzz('success')
    onClose()
    onDone()
    if (move) {
      const { moved, undo } = useData.getState().moveRecipesToCollection(ids, move.from, collectionId)
      toast({ text: `Moved ${plural(moved, 'recipe')} to ${cookbook}`, icon: 'check', action: { label: 'Undo', run: undo } }, 6000)
    } else {
      const added = useData.getState().addRecipesToCollection(ids, collectionId)
      toast({
        text: added ? `Added ${plural(added, 'recipe')} to ${cookbook}` : `Already in ${cookbook}`,
        icon: 'check',
        action: { label: 'View', run: () => nav.push({ name: 'collection', id: collectionId }) },
      })
    }
    flyToTab(flying, 'cookbooks')
  }

  const create = () => {
    const n = name.trim()
    if (!n) return
    const id = addCollection(n, COLLECTION_COLORS[list.length % COLLECTION_COLORS.length], 'BookOpen')
    setName('')
    put(id, n)
  }

  return (
    <Sheet open={open} onClose={onClose} title={move ? `Move ${plural(ids.length, 'recipe')} to` : `Add ${plural(ids.length, 'recipe')} to a cookbook`}>
      {move && <p className="faint plan-sub" style={{ marginTop: 0 }}>They leave {move.name}.</p>}
      {!move && (
        <motion.button
          type="button"
          className="cb-pick-row cb-pick-sort"
          whileTap={{ scale: 0.98 }}
          onPointerDown={() => void preloadOrganize()}
          onClick={() => {
            buzz('light')
            onClose()
            onDone()
            openOrganize({ ids, from: 'selection' })
          }}
        >
          <span className="cb-pick-icon cb-pick-sort-icon">
            <WandSparkles size={18} />
          </span>
          <span className="cb-pick-name">
            Sort into cookbooks for me
            <small className="faint">{ids.length === 1 ? 'Suggests the best cookbook for it' : `Suggests the best cookbooks for each of the ${ids.length}`}</small>
          </span>
        </motion.button>
      )}
      <div className="cb-pick">
        {shown.map((c) => (
          <motion.button key={c.id} type="button" className="cb-pick-row" onClick={() => put(c.id, c.name)} whileTap={{ scale: 0.98 }}>
            <span className="cb-pick-icon" style={{ background: c.color }}>
              <CollectionIcon name={c.icon} size={18} />
            </span>
            <span className="cb-pick-name">{c.name}</span>
          </motion.button>
        ))}
      </div>
      <form
        className="field"
        style={{ marginTop: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New cookbook" enterKeyHint="done" />
        <button type="submit" className="btn btn-soft" disabled={!name.trim()} aria-label="Create cookbook and add">
          <Plus size={18} />
        </button>
      </form>
    </Sheet>
  )
}

/** Plans the selected recipes one per day, starting on the day you pick, at the meal you pick, filling free days. */
export function BatchPlanSheet({ open, onClose, ids, onDone, origin }: { open: boolean; onClose: () => void; ids: ID[]; onDone: () => void; origin?: string }) {
  const recipes = useData((s) => s.recipes)
  const plan = useData((s) => s.plan)
  const days = Array.from({ length: 14 }, (_, i) => addDays(new Date(), i))
  const [day, setDay] = useState(0)
  const [slot, setSlot] = useState<MealSlot>('dinner')
  const chosen = ids.map((id) => recipes[id]).filter(Boolean)
  const from = toKey(days[day])
  const lands = planDays(plan, from, chosen.length, slot, true)

  const go = () => {
    const flying = origin ? recipeImages(ids, origin) : []
    const added = useData.getState().planRecipes(chosen.map((r) => r.id), from, slot, { skipTaken: true })
    buzz('success')
    onClose()
    onDone()
    toast(
      {
        text: `Planned ${meals(added.length, slot)} from ${day === 0 ? 'today' : fmtWeekdayLong(days[day])}`,
        icon: 'calendar',
        action: { label: 'Undo', run: () => void useData.getState().removePlanEntries(added) },
      },
      6000,
    )
    flyToTab(flying, 'plan')
  }

  return (
    <Sheet open={open} onClose={onClose} title={`Plan ${plural(chosen.length, 'recipe')}`}>
      <p className="faint plan-sub" style={{ marginTop: 0 }}>One a day on free days, starting</p>
      <div className="plan-days scroll-x">
        {days.map((d, i) => (
          <motion.button
            key={i}
            type="button"
            className={`plan-day ${i === day ? 'on' : ''}`}
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              buzz('selection')
              setDay(i)
            }}
          >
            <span>{i === 0 ? 'Today' : fmtWeekday(d)}</span>
            <b>{d.getDate()}</b>
          </motion.button>
        ))}
      </div>
      <div className="plan-slots">
        {SLOTS.map((s) => (
          <button key={s.id} type="button" className={`chip ${slot === s.id ? 'on' : ''}`} onClick={() => { buzz('selection'); setSlot(s.id) }}>
            {s.label}
          </button>
        ))}
      </div>
      <ol className="batch-plan-list">
        <AnimatePresence initial={false}>
          {chosen.map((r, i) => {
            const key = lands[i]
            const d = key ? fromKey(key) : null
            return (
              <motion.li key={r.id} layout="position" transition={spring.settle}>
                <span className="batch-plan-day">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span key={key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring.pop}>
                      {d ? (
                        <>
                          {relativeDay(key) === 'Today' ? 'Today' : fmtWeekday(d)} <b>{fmtMonthDay(d)}</b>
                        </>
                      ) : null}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span className="batch-plan-title">{r.title}</span>
              </motion.li>
            )
          })}
        </AnimatePresence>
      </ol>
      <button type="button" className="btn btn-primary btn-block" onClick={go} style={{ marginTop: 18 }}>
        Plan {meals(chosen.length, slot)}
      </button>
    </Sheet>
  )
}

/** Most recipes sent to friends in one go (a big cookbook goes as its first ones; the text has them all). */
const SEND_MAX = 25

/**
 * Shares several recipes: to friends in the app (each friend gets every recipe, with its photo and its own comment
 * thread), or as one text to other apps. `heading` titles the text (a cookbook's name).
 */
export function BatchShareSheet({ open, onClose, recipes, heading, onDone }: {
  open: boolean
  onClose: () => void
  recipes: Recipe[]
  heading?: string
  onDone?: () => void
}) {
  const status = useAuth((s) => s.status)
  const signedIn = status === 'signedIn'
  useEffect(() => {
    if (open && signedIn) social.warm()
  }, [open, signedIn])
  const title = heading ?? (recipes.length === 1 ? recipes[0].title : `${recipes.length} recipes`)
  const other = () => {
    onClose()
    onDone?.()
    // after the sheet has gone, so the system sheet doesn't open over a closing one
    setTimeout(() => void shareOut(title, recipesText(recipes, heading), recipes.length === 1 ? 'Recipe copied to clipboard' : 'Recipes copied to clipboard'), 220)
  }
  return (
    <Sheet open={open} onClose={onClose} title={signedIn ? 'Send to a friend' : `Share ${plural(recipes.length, 'recipe')}`}>
      <ShareHead recipes={recipes} heading={heading} />
      {signedIn ? (
        <SendMany recipes={recipes} onSent={() => { onClose(); onDone?.() }} onOther={other} />
      ) : status === 'loading' ? (
        <div className="so-send-out">
          <p className="so-hint so-connecting">
            <Spinner size={17} /> Connecting to your account…
          </p>
          <OtherApps onClick={other} n={recipes.length} />
        </div>
      ) : (
        <div className="so-send-out">
          <SignInPrompt onGo={onClose} />
          <OtherApps onClick={other} n={recipes.length} />
        </div>
      )}
    </Sheet>
  )
}

/** What is being shared: a fan of photos and the names. */
function ShareHead({ recipes, heading }: { recipes: Recipe[]; heading?: string }) {
  const fan = recipes.slice(0, 4)
  const names = recipes.map((r) => r.title)
  const mid = (fan.length - 1) / 2
  return (
    <div className="bshare-head">
      <span className="bshare-fan" aria-hidden style={{ width: 46 + (fan.length - 1) * 15 }}>
        {fan.map((r, i) => (
          <motion.span
            key={r.id}
            className="bshare-thumb"
            style={{ zIndex: fan.length - i, left: i * 15 }}
            initial={{ opacity: 0, x: -15 * i, rotate: 0, scale: 0.8 }}
            animate={{ opacity: 1, x: 0, rotate: (i - mid) * 8, y: Math.abs(i - mid) * 2, scale: 1 }}
            transition={{ ...spring.pop, delay: 0.08 + i * 0.05 }}
          >
            <RecipeImage image={r.image} color={r.imageColor} />
          </motion.span>
        ))}
      </span>
      <span className="bshare-text">
        <b>{heading ?? plural(recipes.length, 'recipe')}</b>
        <span className="faint">{names.length <= 3 ? listNames(names, 3) : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`}</span>
      </span>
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

function SendMany({ recipes, onSent, onOther }: { recipes: Recipe[]; onSent: () => void; onOther: () => void }) {
  const [sel, setSel] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<null | number>(null)
  const people = useSocial((s) => s.people)
  const sending = recipes.slice(0, SEND_MAX)

  const toggle = (uid: string) => setSel((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]))
  const names = sel.map((u) => shortName(people[u]))
  const what = plural(sending.length, 'recipe')
  const label = sel.length === 0 ? 'Choose someone' : sel.length === 1 ? `Send ${what} to ${names[0]}` : `Send ${what} to ${sel.length} people`

  const send = async () => {
    if (busy !== null || !sel.length) return
    buzz('medium')
    setBusy(0)
    const ok = new Set<string>()
    const failed = new Map<string, string>()
    let queued = false
    try {
      for (let i = 0; i < sending.length; i++) {
        setBusy(i)
        // the note goes with the first recipe only
        const r = await social.sendRecipe(sending[i], sel, i === 0 ? note.trim() || null : null)
        for (const u of [...r.sent, ...r.queued]) ok.add(u)
        if (r.queued.length) queued = true
        for (const f of r.failed) failed.set(f.uid, f.message)
      }
    } catch (err) {
      buzz('error')
      toast({ text: friendlyMessage(err) ?? 'Couldn’t send them. Try again.', icon: 'info' })
      setBusy(null)
      return
    }
    setBusy(null)
    const who = [...ok].map((u) => shortName(useSocial.getState().people[u]))
    if (ok.size) {
      buzz('success')
      const single = ok.size === 1 ? [...ok][0] : null
      toast(
        {
          text: queued ? `Sending ${what} to ${listNames(who)} when you’re back online` : `Sent ${what} to ${listNames(who)}`,
          icon: 'check',
          action: single ? { label: 'Chat', run: () => openChat(single) } : undefined,
        },
        4000,
      )
      onSent()
    }
    if (failed.size) {
      buzz('error')
      const names = listNames([...failed.keys()].map((u) => shortName(useSocial.getState().people[u])))
      setTimeout(() => toast({ text: `Couldn’t send to ${names}. ${[...failed.values()][0]}`, icon: 'info' }, 5000), ok.size ? 1800 : 0)
    }
  }

  return (
    <div className="so-send">
      <PeoplePicker selected={sel} onToggle={toggle} />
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
            />
          </motion.div>
        )}
      </AnimatePresence>
      <div className="so-send-foot">
        <button type="button" className="btn btn-primary btn-block so-send-btn" disabled={!sel.length || busy !== null} onClick={send}>
          {busy !== null ? <Spinner size={18} /> : <Send size={18} />}
          {busy !== null ? (sending.length > 1 ? `Sending ${busy + 1} of ${sending.length}…` : 'Sending…') : label}
        </button>
        <p className="so-fine">
          {recipes.length > SEND_MAX
            ? `The first ${SEND_MAX} go to your friends; share to other apps to send the whole list.`
            : 'They get each recipe and its photo, and you can comment on them together. Your private notes stay with you.'}
        </p>
      </div>
      <OtherApps onClick={onOther} n={recipes.length} />
    </div>
  )
}
