// Import: where every web import lands. Route { name: 'import' } (store/nav.ts), loaded through ImportEntry.tsx.
//
// - Importing (a shared or pasted link): a card of the site with a violet scan sweeping it, a progress bar driven by
//   the shared progress model (lib/importProgress.ts), and what was found ticking in. The card's page sketch fills
//   with the real title and photo as they are read, then the photo flies up into the review's hero.
// - Errors keep the import sheet's fallbacks: paste the text instead, write it up from the caption, screenshot it and
//   read it with AI, and (in the app) open the page in the recipe browser and scan it there.
// - Review ("Add to your recipes"): everything that was read, cascading in, a cookbook picker, and Add / Edit details.
import {
  AnimatePresence, motion, useIsPresent, useMotionValue, useMotionValueEvent, useScroll, useTransform, type MotionValue,
} from 'motion/react'
import {
  AlertCircle, ArrowLeft, BookmarkPlus, Camera, Check, ChefHat, CloudOff, Film, Globe, Info, LogIn, PenLine, Plus, ScanLine,
  SearchX, Smartphone, TextQuote, Timer, Users, WandSparkles, X,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Ingredient } from '../types'
import type { ParsedRecipe } from '../lib/parse'
import { formatIngredient } from '../lib/parse'
import { useData } from '../store/data'
import { nav, useNav } from '../store/nav'
import { toast } from '../store/toast'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { deleteImage, storeImage } from '../lib/images'
import { hostname, minutesLabel, noteSuffix, plural, totalMinutes } from '../lib/format'
import {
  ImportError, aiImportAvailable, draftToRecipe, pendingImageColors, sourceNameFor, type AiImportInput, type ImportErrorKind,
} from '../lib/importRecipe'
import { ImportProgress, ITEM_NAMES, ITEM_ORDER, STAGE_LABELS, type FoundItem, type ItemId } from '../lib/importProgress'
import { isVideoUrl, planForUrl, runAiImport, runLinkImport, settled } from '../lib/importRun'
import { browserAvailable, openRecipeBrowser } from '../lib/browser'
import { friendlyMessage } from '../lib/cloud'
import { sendToPhone, sendToPhoneAvailable, useLinks, whenSignedIn } from '../lib/cloud/links'
import { COLLECTION_COLORS } from '../components/CollectionIcon'
import { RecipeImage } from '../components/RecipeImage'
import type { ImportProps } from './ImportEntry'
import { autoFile, guessFor } from '../lib/organize/autofile'
import './Import.css'

type ErrorKind = ImportErrorKind | 'ai'
type Phase =
  | { s: 'work' }
  | { s: 'error'; kind: ErrorKind; title?: string; message: string; caption?: string; signIn?: boolean }
  | { s: 'review'; draft: ParsedRecipe }
  /** the web version: handed to the phone (id null while it's being sent) */
  | { s: 'phone'; id: string | null }

const now = () => performance.now()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const ERROR_TITLES: Record<ErrorKind, string> = {
  invalid: 'Check that link',
  offline: 'You’re offline',
  blocked: 'Links can’t be opened here',
  unreachable: 'Couldn’t open that page',
  notfound: 'No recipe found there',
  nocaption: 'The recipe isn’t in the caption',
  empty: 'Nothing to import',
  ai: 'That didn’t work',
}

export default function ImportScreen({ url, draft, text, favicon, from }: ImportProps) {
  const photoId = useId()
  // From the recipe browser this is a 'morph' screen: StackScreen fades only the backdrop, so the content fades itself.
  const present = useIsPresent()
  const [phase, setPhase] = useState<Phase>(() => (draft ? { s: 'review', draft } : { s: 'work' }))
  const [model, setModel] = useState<ImportProgress | null>(null)
  const [found, setFound] = useState<ParsedRecipe | null>(null)
  const [lastAi, setLastAi] = useState<AiImportInput | null>(null)
  const [mode, setMode] = useState<'link' | 'ai'>('link')
  const run = useRef(0)
  const shotsInput = useRef<HTMLInputElement>(null)
  const target = url ?? draft?.sourceUrl ?? ''

  const finish = async (my: number, m: ImportProgress, recipe: ParsedRecipe) => {
    await settled(m)
    if (my !== run.current) return
    buzz('success')
    // A beat on the full bar and the lit card, then the photo flies up into the review.
    await sleep(380)
    if (my !== run.current) return
    setPhase({ s: 'review', draft: recipe })
  }

  const startLink = async () => {
    if (!url) return
    const my = ++run.current
    const m = new ImportProgress(planForUrl(url), now())
    setModel(m)
    setFound(null)
    setMode('link')
    setPhase({ s: 'work' })
    try {
      const corsProxy = useData.getState().settings.corsProxy || undefined
      const recipe = await runLinkImport(url, m, { corsProxy, onFound: (r) => my === run.current && setFound(r) })
      if (my !== run.current) return
      await finish(my, m, recipe)
    } catch (e) {
      if (my !== run.current) return
      const err = e instanceof ImportError ? e : new ImportError('unreachable', 'We couldn’t open that page.')
      // The web version can't read other sites: the phone can. Signed in, the link goes straight there.
      if (err.kind === 'blocked' && sendToPhoneAvailable()) {
        if (await whenSignedIn()) {
          if (my === run.current) void toPhone(my)
          return
        }
        if (my !== run.current) return
        buzz('warning')
        setPhase({
          s: 'error',
          kind: 'blocked',
          signIn: true,
          title: 'Import this on your phone',
          message: 'Browsers don’t let web apps read other sites. Sign in, and links you add here are imported by Igloo Eats on your phone.',
        })
        return
      }
      buzz('warning')
      setPhase({ s: 'error', kind: err.kind, message: err.message, caption: err.caption })
    }
  }

  /** The web version: queue the link for the phone, then watch it there. */
  const toPhone = async (my = ++run.current) => {
    if (!url) return
    setPhase({ s: 'phone', id: null })
    try {
      const id = await sendToPhone(url)
      if (my !== run.current) return
      buzz('success')
      setPhase({ s: 'phone', id })
    } catch (e) {
      if (my !== run.current) return
      buzz('warning')
      setPhase({ s: 'error', kind: 'blocked', title: 'Couldn’t send it to your phone', message: friendlyMessage(e) ?? 'Check your connection and try again.' })
    }
  }

  const startAi = async (input: AiImportInput) => {
    setLastAi(input)
    const my = ++run.current
    const m = new ImportProgress('ai', now())
    setModel(m)
    setMode('ai')
    setPhase({ s: 'work' })
    buzz('light')
    try {
      const recipe = await runAiImport(input, m, { onFound: (r) => my === run.current && setFound(r) })
      if (my !== run.current) return
      await finish(my, m, recipe)
    } catch (e) {
      if (my !== run.current) return
      buzz('warning')
      setPhase({ s: 'error', kind: 'ai', message: e instanceof Error && e.message ? e.message : 'Try again in a moment.' })
    }
  }

  useEffect(() => {
    if (!draft && url) void startLink()
    return () => {
      run.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    run.current++
    nav.pop()
  }

  /** Back to the import sheet's text pane, with the source kept. */
  const toText = (value: string) => {
    run.current++
    buzz('light')
    nav.pop()
    useNav.getState().openTextImport(value, url ?? null)
  }

  const errorActions = phase.s === 'error' ? actionsFor(phase) : null
  function actionsFor(p: Extract<Phase, { s: 'error' }>): ReactNode {
    if (p.kind === 'invalid') return null
    const ai = aiImportAvailable()
    const items: ReactNode[] = []
    if (p.signIn) {
      return [
        <motion.button
          key="signin"
          type="button"
          className="btn btn-primary btn-block"
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            run.current++
            nav.pop()
            nav.push({ name: 'settings' })
          }}
        >
          <LogIn size={18} strokeWidth={2.4} /> Sign in
        </motion.button>,
        <motion.button key="text" type="button" className="btn btn-soft btn-block" whileTap={{ scale: 0.96 }} onClick={() => toText(text ?? '')}>
          <TextQuote size={18} strokeWidth={2.4} /> Paste the text instead
        </motion.button>,
      ]
    }
    // Sending to the phone failed (offline, say): offer it again.
    if (p.kind === 'blocked' && sendToPhoneAvailable() && url) {
      items.push(
        <motion.button key="phone" type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={() => void toPhone()}>
          <Smartphone size={18} strokeWidth={2.4} /> Send to my phone
        </motion.button>,
      )
    }
    if (p.kind === 'ai') {
      if (lastAi?.image) {
        items.push(
          <motion.button key="photo" type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={() => void startWithPhoto(lastAi.image!, url)}>
            <Camera size={18} strokeWidth={2.4} /> Start a recipe with this photo
          </motion.button>,
        )
      } else {
        items.push(
          <motion.button key="text" type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={() => toText(lastAi?.text ?? text ?? '')}>
            <TextQuote size={18} strokeWidth={2.4} /> {lastAi?.text ? 'Back to the text' : 'Paste the text instead'}
          </motion.button>,
        )
      }
      items.push(
        <button key="retry" type="button" className="btn btn-ghost btn-block" onClick={() => lastAi && void startAi(lastAi)}>
          Try again
        </button>,
      )
      return items
    }
    const noCaption = p.kind === 'nocaption'
    items.push(
      <motion.button key="text" type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={() => toText(noCaption ? p.caption ?? '' : text ?? '')}>
        <TextQuote size={18} strokeWidth={2.4} /> {noCaption ? (p.caption ? 'Write it up from the caption' : 'Write it up myself') : 'Paste the text instead'}
      </motion.button>,
    )
    if (noCaption) {
      items.push(
        ai ? (
          <motion.button key="shots" type="button" className="btn btn-soft btn-block" whileTap={{ scale: 0.96 }} onClick={() => shotsInput.current?.click()}>
            <WandSparkles size={18} strokeWidth={2.4} /> Screenshot it, read with AI
          </motion.button>
        ) : (
          <p key="tip" className="imp-tip muted">
            Tip: with an Anthropic key in Settings, Igloo Eats can read screenshots of the video.
          </p>
        ),
      )
    }
    // The page as the user sees it: sites that turn away the app's own fetch still open in the recipe browser.
    if (url && browserAvailable() && !isVideoUrl(url) && (p.kind === 'unreachable' || p.kind === 'notfound')) {
      items.push(
        <motion.button
          key="browser"
          type="button"
          className="btn btn-soft btn-block"
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            run.current++
            buzz('light')
            nav.pop()
            openRecipeBrowser(url)
          }}
        >
          <ScanLine size={18} strokeWidth={2.4} /> Open the page and scan it
        </motion.button>,
      )
    }
    items.push(
      <button key="retry" type="button" className="btn btn-ghost btn-block" onClick={() => void startLink()}>
        Try again
      </button>,
    )
    return items
  }

  const startWithPhoto = async (image: Blob, source?: string | null) => {
    try {
      const { ref, color } = await storeImage(image)
      pendingImageColors.set(ref, color)
      buzz('success')
      nav.replaceTop({ name: 'edit', draft: { ingredients: [], steps: [], image: ref, sourceUrl: source ?? undefined } })
    } catch {
      buzz('error')
      toast({ text: 'Couldn’t use that photo. Try another one.', icon: 'info' })
    }
  }

  return (
    <motion.div className="imp" initial={false} animate={{ opacity: present || from !== 'browser' ? 1 : 0 }} transition={{ duration: 0.22 }}>
      <AnimatePresence initial={false}>
        {phase.s === 'review' ? (
          <Review key="review" draft={phase.draft} favicon={favicon} photoId={photoId} from={from} fromScan={!draft} onClose={close} />
        ) : (
          <Importing
            key="work"
            url={target}
            favicon={favicon}
            model={model}
            found={found}
            photoId={photoId}
            ai={mode === 'ai'}
            error={phase.s === 'error' ? phase : null}
            errorActions={errorActions}
            phone={phase.s === 'phone' ? phase : null}
            onText={() => toText(text ?? '')}
            onResend={() => void toPhone()}
            onClose={close}
          />
        )}
      </AnimatePresence>
      <input
        ref={shotsInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])].slice(0, 4)
          e.target.value = ''
          // The video stays the recipe's source.
          if (files.length) void startAi({ image: files[0], images: files, sourceUrl: url ?? null })
        }}
      />
    </motion.div>
  )
}

/* ================================================================ progress */

interface View {
  label: string
  items: FoundItem[]
  done: boolean
}

/** Samples the model every frame: the bar through a motion value, the label and items through state (rarely). */
function useProgress(model: ImportProgress | null): { value: MotionValue<number> } & View {
  const value = useMotionValue(0)
  const [view, setView] = useState<View>({ label: 'Opening the page', items: [], done: false })
  useEffect(() => {
    if (!model) return
    value.jump(0)
    let raf = 0
    let last = ''
    const loop = () => {
      const s = model.sample(now())
      value.set(s.value)
      const key = `${s.label}|${s.done}|${s.items.map((i) => `${i.id}${i.ok}${i.count ?? ''}`).join()}`
      if (key !== last) {
        last = key
        setView({ label: s.label, items: s.items, done: s.done })
      }
      if (!s.done) raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [model, value])
  return { value, ...view }
}

/* =============================================================== importing */

function Importing({
  url, favicon, model, found, photoId, ai, error, errorActions, phone, onText, onResend, onClose,
}: {
  url: string
  favicon?: string
  model: ImportProgress | null
  found: ParsedRecipe | null
  photoId: string
  ai: boolean
  error: Extract<Phase, { s: 'error' }> | null
  errorActions: ReactNode
  phone: Extract<Phase, { s: 'phone' }> | null
  onText: () => void
  onResend: () => void
  onClose: () => void
}) {
  const p = useProgress(model)
  const has = (id: ItemId) => p.items.find((i) => i.id === id)
  const state = error ? 'error' : phone ? 'phone' : p.done ? 'done' : 'work'
  const host = hostname(url) ?? 'the page'
  const pct = useRef<HTMLSpanElement>(null)
  useMotionValueEvent(p.value, 'change', (v) => {
    if (pct.current) pct.current.textContent = `${Math.round(v * 100)}%`
  })

  return (
    <motion.div className="imp-work" exit={{ opacity: 0, transition: { duration: 0.22 } }}>
      <header className="imp-top">
        <button type="button" className="icon-btn" aria-label={error ? 'Close' : 'Stop importing'} onClick={onClose}>
          <X size={22} strokeWidth={2.4} />
        </button>
        <span className="kicker">{ai ? 'Reading with AI' : phone ? 'Send to phone' : 'Importing'}</span>
        <span className="imp-top-gap" />
      </header>

      <div className="imp-work-body scroll-y">
        <SiteCard url={url} host={host} favicon={favicon} found={found} has={has} state={state} photoId={photoId} errorKind={error?.kind} />

        <AnimatePresence mode="popLayout" initial={false}>
          {phone ? (
            <PhonePanel key="phone" id={phone.id} onText={onText} onResend={onResend} onClose={onClose} />
          ) : error ? (
            <motion.div key="error" className="imp-error" role="alert" initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={spring.settle}>
              <h2 className="display">{error.title ?? ERROR_TITLES[error.kind]}</h2>
              <p className="muted">{error.message}</p>
              {errorActions && <div className="imp-error-actions">{errorActions}</div>}
            </motion.div>
          ) : (
            <motion.div key="progress" className="imp-progress" role="status" aria-live="polite" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring.settle}>
              <div className="imp-progress-row">
                <span className="imp-stage">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={p.done ? STAGE_LABELS.done : p.label}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10, transition: { duration: 0.1 } }}
                      transition={spring.settle}
                    >
                      {p.done || p.label === STAGE_LABELS.done ? STAGE_LABELS.done : `${p.label}…`}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span className="imp-pct" ref={pct}>
                  0%
                </span>
              </div>
              <Bar value={p.value} />
              <FoundGrid items={p.items} />
              <button type="button" className="btn btn-ghost btn-block imp-cancel" onClick={onClose}>
                Cancel
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  )
}

type PhoneStage = 'sending' | 'waiting' | 'working' | 'arriving' | 'done' | 'failed'

const PHONE_COPY: Record<PhoneStage, { title: string; body: string }> = {
  sending: { title: 'Sending it to your phone', body: 'One moment…' },
  waiting: {
    title: 'Sent to your phone',
    body: 'Open Igloo Eats on your phone and it imports this link. You can close this: the recipe shows up in your recipes by itself.',
  },
  working: { title: 'Your phone is reading it', body: 'Finding the ingredients and steps…' },
  arriving: { title: 'Almost here', body: 'Your phone has it. Bringing it over…' },
  done: { title: 'Added from your phone', body: '' },
  failed: { title: 'Your phone couldn’t read it', body: 'Open it on your phone for more ways in, or paste the text here.' },
}

/** The web version, once a link is handed to the phone: what the phone is doing with it, live, until the recipe is here. */
function PhonePanel({ id, onText, onResend, onClose }: { id: string | null; onText: () => void; onResend: () => void; onClose: () => void }) {
  const link = useLinks((s) => (id ? s.links.find((l) => l.id === id) : undefined))
  const recipeId = link?.status === 'done' ? link.recipeId : null
  const recipe = useData((s) => (recipeId ? s.recipes[recipeId] : undefined))
  const stage: PhoneStage = !id
    ? 'sending'
    : link?.status === 'failed'
      ? 'failed'
      : link?.status === 'done'
        ? recipe
          ? 'done'
          : 'arriving'
        : link?.status === 'working'
          ? 'working'
          : 'waiting'
  useEffect(() => {
    if (stage === 'done') buzz('success')
    else if (stage === 'failed') buzz('warning')
  }, [stage])
  const copy = PHONE_COPY[stage]
  const body = stage === 'failed' && link?.error ? `${link.error.replace(/\s*Paste the recipe text.*$/i, '')} ${copy.body}` : copy.body
  const open = () => {
    if (!recipe) return
    buzz('light')
    nav.pop()
    setTimeout(() => nav.openRecipe(recipe.id), 80)
  }

  return (
    <motion.div className="imp-error imp-phone" data-stage={stage} role="status" aria-live="polite" initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={spring.settle}>
      <PhoneBeam stage={stage} />
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={stage} className="imp-phone-copy" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8, transition: { duration: 0.12 } }} transition={spring.settle}>
          <h2 className="display">{copy.title}</h2>
          {stage === 'done' && recipe ? (
            <motion.button type="button" className="imp-phone-recipe" onClick={open} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring.pop, delay: 0.08 }}>
              <span className="imp-phone-thumb">
                <RecipeImage image={recipe.image} eager full alt="" />
              </span>
              <b>{recipe.title || 'Untitled recipe'}</b>
            </motion.button>
          ) : (
            <p className="muted">{body}</p>
          )}
        </motion.div>
      </AnimatePresence>
      <div className="imp-error-actions">
        {stage === 'done' ? (
          <>
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={open}>
              <ChefHat size={18} strokeWidth={2.4} /> Open recipe
            </motion.button>
            <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
              Done
            </button>
          </>
        ) : stage === 'failed' ? (
          <>
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={onText}>
              <TextQuote size={18} strokeWidth={2.4} /> Paste the text instead
            </motion.button>
            <motion.button type="button" className="btn btn-soft btn-block" whileTap={{ scale: 0.96 }} onClick={onResend}>
              <Smartphone size={18} strokeWidth={2.4} /> Send it again
            </motion.button>
            <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
              Close
            </button>
          </>
        ) : (
          <>
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={onClose} disabled={stage === 'sending'}>
              <Check size={18} strokeWidth={2.6} /> Done
            </motion.button>
            <button type="button" className="btn btn-ghost btn-block" onClick={onText}>
              Paste the text instead
            </button>
          </>
        )}
      </div>
    </motion.div>
  )
}

/** The page and the phone, with dots running between them: out while the phone works, back while the recipe comes over. */
function PhoneBeam({ stage }: { stage: PhoneStage }) {
  const moving = stage !== 'done' && stage !== 'failed'
  return (
    <div className="imp-beamrow" data-moving={moving ? '' : undefined} data-dir={stage === 'arriving' ? 'back' : undefined} aria-hidden>
      <span className="imp-beam-end">
        <Globe size={20} strokeWidth={2.2} />
      </span>
      <span className="imp-beam-track">
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} style={{ '--i': i } as CSSProperties} />
        ))}
      </span>
      <span className={`imp-beam-end phone ${stage}`}>
        <Smartphone size={22} strokeWidth={2.2} />
        <AnimatePresence>
          {stage === 'done' && (
            <motion.b className="imp-beam-badge" initial={{ scale: 0, rotate: -40 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0 }} transition={spring.pop}>
              <Check size={12} strokeWidth={3.6} />
            </motion.b>
          )}
        </AnimatePresence>
      </span>
    </div>
  )
}

function Bar({ value }: { value: MotionValue<number> }) {
  return (
    <div className="imp-track" aria-hidden>
      <motion.div className="imp-fill" style={{ scaleX: value }} />
    </div>
  )
}

function FoundGrid({ items }: { items: FoundItem[] }) {
  return (
    <div className="imp-found">
      {ITEM_ORDER.map((id) => {
        const it = items.find((i) => i.id === id)
        const st = !it ? 'wait' : it.ok ? 'ok' : 'miss'
        return (
          <div key={id} className={`imp-chip ${st}`}>
            <span className="imp-chip-tick">
              {st === 'ok' ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M20 6 9 17l-5-5" pathLength={1} />
                </svg>
              ) : st === 'miss' ? (
                <span className="imp-chip-dash" />
              ) : null}
            </span>
            <span className="imp-chip-label">{st === 'miss' ? `No ${ITEM_NAMES[id].toLowerCase()}` : ITEM_NAMES[id]}</span>
            {st === 'ok' && it?.count ? <b className="imp-chip-count">{it.count}</b> : null}
          </div>
        )
      })}
    </div>
  )
}

/** The site as a card: its icon and address over a sketch of the page that fills in as the recipe is read. */
function SiteCard({
  url, host, favicon, found, has, state, photoId, errorKind,
}: {
  url: string
  host: string
  favicon?: string
  found: ParsedRecipe | null
  has: (id: ItemId) => FoundItem | undefined
  state: 'work' | 'done' | 'error' | 'phone'
  photoId: string
  errorKind?: ErrorKind
}) {
  const path = useMemo(() => {
    try {
      const u = new URL(url)
      return decodeURIComponent(u.pathname + u.search).replace(/\/$/, '') || '/'
    } catch {
      return ''
    }
  }, [url])
  const title = has('title')?.ok ? found?.title : null
  const photo = has('photo')?.ok ? found?.image : null
  const ings = has('ingredients')
  const steps = has('steps')
  const handle = found?.sourceName?.startsWith('@') ? found.sourceName : sourceNameFor(url)?.startsWith('@') ? sourceNameFor(url) : null
  return (
    <motion.div className="imp-card holo-ring" data-state={state} initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...spring.settle, delay: 0.05 }}>
      <div className="imp-card-head">
        <SiteIcon url={url} favicon={favicon} size={36} />
        <div className="imp-card-addr">
          <b>{handle ?? host}</b>
          <span className="faint">{handle ? host : path}</span>
        </div>
        {state === 'phone' && (
          <motion.span className="imp-card-flag phone" initial={{ scale: 0, rotate: 20 }} animate={{ scale: 1, rotate: 0 }} transition={spring.pop}>
            <Smartphone size={18} strokeWidth={2.4} />
          </motion.span>
        )}
        {state === 'error' && (
          <motion.span className="imp-card-flag" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.pop}>
            {errorKind === 'offline' ? <CloudOff size={18} /> : errorKind === 'nocaption' ? <Film size={18} /> : errorKind === 'ai' ? <WandSparkles size={18} /> : errorKind === 'notfound' ? <SearchX size={18} /> : <Globe size={18} />}
          </motion.span>
        )}
        {state === 'done' && (
          <motion.span className="imp-card-flag ok" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={spring.pop}>
            <Check size={18} strokeWidth={3} />
          </motion.span>
        )}
      </div>

      <div className="imp-sketch">
        <motion.div layoutId={photoId} className="imp-sketch-img" data-lit={photo ? '' : undefined} transition={spring.morph}>
          {photo ? (
            <motion.div className="imp-sketch-photo" initial={{ opacity: 0, scale: 1.08 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
              <RecipeImage image={photo} eager full />
            </motion.div>
          ) : (
            <span className="imp-sketch-ph">
              <ChefHat size={30} strokeWidth={1.6} />
            </span>
          )}
        </motion.div>
        <div className="imp-sketch-title" data-lit={title ? '' : undefined}>
          {title ? (
            <motion.h3 className="display" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring.settle}>
              {title}
            </motion.h3>
          ) : (
            <>
              <span className="imp-line" style={{ width: '90%' }} />
              <span className="imp-line" style={{ width: '58%' }} />
            </>
          )}
        </div>
        <div className="imp-sketch-cols">
          <div className="imp-sketch-col" data-lit={ings?.ok ? '' : undefined}>
            <span className="imp-sketch-label">{ings?.ok ? plural(ings.count ?? 0, 'ingredient') : 'Ingredients'}</span>
            {[70, 84, 56, 76].map((w, i) => (
              <span key={i} className="imp-line dot" style={{ width: `${w}%`, '--i': i } as CSSProperties} />
            ))}
          </div>
          <div className="imp-sketch-col" data-lit={steps?.ok ? '' : undefined}>
            <span className="imp-sketch-label">{steps?.ok ? plural(steps.count ?? 0, 'step') : 'Method'}</span>
            {[92, 80, 88, 64].map((w, i) => (
              <span key={i} className="imp-line" style={{ width: `${w}%`, '--i': i } as CSSProperties} />
            ))}
          </div>
        </div>
      </div>

      <div className="imp-scan" aria-hidden>
        <div className="imp-sweep">
          <div className="imp-trail" />
          <div className="imp-beam" />
        </div>
        <div className="imp-flash" />
      </div>
    </motion.div>
  )
}

/** The site's icon (the one the page named, else /favicon.ico), or its first letter when there is none. */
function SiteIcon({ url, favicon, size }: { url: string; favicon?: string; size: number }) {
  const host = hostname(url)
  const fallback = useMemo(() => {
    try {
      return `${new URL(url).origin}/favicon.ico`
    } catch {
      return null
    }
  }, [url])
  const [src, setSrc] = useState<string | null>(() => favicon || fallback)
  const [ok, setOk] = useState(false)
  const letter = (host ?? '?').replace(/^(www|m)\./, '').charAt(0).toUpperCase()
  return (
    <span className="imp-fav" style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}>
      <span className="imp-fav-letter" aria-hidden>
        {letter}
      </span>
      {src && (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          className={ok ? 'in' : ''}
          onLoad={(e) => {
            // Some sites answer /favicon.ico with a 1x1 placeholder: keep the letter then.
            if (e.currentTarget.naturalWidth >= 8) setOk(true)
          }}
          onError={() => {
            setOk(false)
            setSrc((s) => (s !== fallback ? fallback : null))
          }}
        />
      )}
    </span>
  )
}

/* ================================================================== review */

function Review({
  draft, favicon, photoId, from, fromScan, onClose,
}: {
  draft: ParsedRecipe
  favicon?: string
  photoId: string
  from?: 'link' | 'browser'
  /** came out of the Importing scan on this screen (the photo flies up from its card) */
  fromScan: boolean
  onClose: () => void
}) {
  const collections = useData((s) => s.collections)
  const cols = useMemo(() => Object.values(collections).sort((a, b) => a.order - b.order), [collections])
  // Looked up once: the recipe this screen adds must not turn into "you saved this before".
  const [already] = useState(() =>
    draft.sourceUrl ? Object.values(useData.getState().recipes).find((r) => r.sourceUrl === draft.sourceUrl) : undefined,
  )
  // Every recipe lives in a cookbook: the best guess for this one is picked to start with, so Add just confirms it.
  const [guess] = useState(() => guessFor(draftToRecipe(draft))?.id ?? null)
  const [picked, setPicked] = useState<string[]>(() => (guess ? [guess] : []))
  const guessed = !!guess && picked.length === 1 && picked[0] === guess
  const [added, setAdded] = useState(false)
  const handedOff = useRef(false)

  const ingredients = useMemo<Ingredient[]>(() => draft.ingredients.map((i, n) => ({ ...i, id: `p${n}` })), [draft.ingredients])
  const steps = draft.steps.filter((s) => s.text?.trim())
  const total = totalMinutes(draft)
  const source = draft.sourceUrl ?? ''
  const host = hostname(source)
  const name = draft.sourceName?.trim() || sourceNameFor(source) || host || 'Your import'
  const title = draft.title?.trim() || 'Untitled recipe'

  // A photo kept on the device for this import is deleted again if the recipe isn't added (or handed to the editor).
  useEffect(
    () => () => {
      const img = draft.image
      if (handedOff.current || !img?.startsWith('img:')) return
      if (Object.values(useData.getState().recipes).some((r) => r.image === img)) return
      void deleteImage(img)
    },
    [draft.image],
  )

  const scroller = useRef<HTMLDivElement>(null)
  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, (v) => Math.max(0, Math.min(1, (v - 150) / 60)))
  const bar = useRef<HTMLDivElement>(null)
  useMotionValueEvent(barBg, 'change', (v) => bar.current?.classList.toggle('solid', v > 0.6))

  const missing: string[] = []
  if (!draft.title?.trim()) missing.push('a title')
  if (!ingredients.length) missing.push('the ingredients')
  if (!steps.length) missing.push('the steps')

  const add = () => {
    if (added) return
    handedOff.current = true
    const valid = picked.filter((id) => collections[id])
    const id = useData.getState().addRecipe({ ...draftToRecipe(draft), collectionIds: valid })
    buzz('success')
    setAdded(true)
    const where = valid.length === 1 ? collections[valid[0]]?.name : null
    setTimeout(() => {
      nav.pop()
      // Every cookbook unpicked: it goes into its best guess all the same, with a toast to change it.
      if (!valid.length && autoFile(id, { lead: 'Added to your recipes', ms: 5000 })) return
      toast(
        { text: where ? `Added to ${where}` : 'Added to your recipes', icon: 'check', action: { label: 'Open', run: () => nav.openRecipe(id) } },
        5000,
      )
    }, 460)
  }

  const edit = () => {
    handedOff.current = true
    buzz('light')
    nav.replaceTop({ name: 'edit', draft })
  }

  const toggle = (id: string) => {
    buzz('selection')
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  }

  let i = 0
  const nextI = () => i++
  const inStyle = (n: number) => ({ '--i': n }) as CSSProperties

  return (
    <motion.div className={`imp-review ${fromScan ? 'from-scan' : ''} ${from === 'browser' ? 'from-browser' : ''}`} exit={{ opacity: 0, transition: { duration: 0.2 } }}>
      <div className="imp-review-scroll scroll-y" ref={scroller}>
        <div className="imp-hero">
          <motion.div layoutId={photoId} className="imp-hero-img" transition={spring.morph}>
            <RecipeImage image={draft.image} eager full alt={title} />
          </motion.div>
          <span className="imp-hero-sheen" aria-hidden />
        </div>

        <article className="imp-body">
          <p className="kicker imp-in" style={inStyle(nextI())}>
            Add to your recipes
          </p>
          <div className="imp-source imp-in" style={inStyle(nextI())}>
            <SiteIcon url={source || 'https://example.com'} favicon={favicon} size={22} />
            <b>{name}</b>
            {host && host !== name ? <span className="faint">{host}</span> : null}
          </div>
          <h1 className="display imp-title imp-in imp-glint" style={inStyle(nextI())}>
            {title}
          </h1>
          {draft.description ? (
            <p className="imp-desc muted imp-in" style={inStyle(nextI())}>
              {draft.description}
            </p>
          ) : null}

          {total || draft.servings ? (
            <div className="imp-facts">
              {total ? (
                <span className="imp-fact imp-in" style={inStyle(nextI())}>
                  <Timer size={16} strokeWidth={2.4} /> {minutesLabel(total)}
                </span>
              ) : null}
              {draft.servings ? (
                <span className="imp-fact imp-in" style={inStyle(nextI())}>
                  <Users size={16} strokeWidth={2.4} /> {servingsText(draft)}
                </span>
              ) : null}
              {draft.cuisine ? (
                <span className="imp-fact imp-in" style={inStyle(nextI())}>
                  {draft.cuisine}
                </span>
              ) : null}
            </div>
          ) : null}

          {draft.note ? (
            <Notice tone="info" i={nextI()}>
              {draft.note}
            </Notice>
          ) : null}
          {missing.length ? (
            <Notice tone="warn" i={nextI()}>
              We couldn’t find {listJoin(missing)} on the page. You can add {missing.length === 1 && missing[0] === 'a title' ? 'it' : 'them'} in Edit details, or add the recipe as it is.
            </Notice>
          ) : null}
          {already ? (
            <Notice tone="info" i={nextI()}>
              <span>
                You saved this one before.{' '}
                <button type="button" className="imp-link" onClick={() => nav.openRecipe(already.id)}>
                  Open it
                </button>
              </span>
            </Notice>
          ) : null}

          {ingredients.length ? (
            <section className="imp-section">
              <div className="imp-section-head imp-in" style={inStyle(nextI())}>
                <h2 className="display">Ingredients</h2>
                <span className="faint">{plural(ingredients.length, 'item')}</span>
              </div>
              <ul className="imp-ings">
                {groupBy(ingredients).map(([g, list]) => (
                  <li key={g ?? '_'} className="imp-group">
                    {g ? (
                      <h3 className="imp-group-title imp-in" style={inStyle(nextI())}>
                        {g}
                      </h3>
                    ) : null}
                    <ul>
                      {list.map((ing) => (
                        <IngredientLine key={ing.id} ing={ing} i={Math.min(nextI(), 22)} />
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {steps.length ? (
            <section className="imp-section">
              <div className="imp-section-head imp-in" style={inStyle(Math.min(nextI(), 24))}>
                <h2 className="display">Method</h2>
                <span className="faint">{plural(steps.length, 'step')}</span>
              </div>
              <ol className="step-list imp-steps">
                {steps.map((s, n) => (
                  <li key={n} className="step imp-in imp-row" style={inStyle(Math.min(nextI(), 26))}>
                    <span className="step-n display">{n + 1}</span>
                    <p className="step-text">{s.text}</p>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          <section className="imp-section imp-cookbooks imp-in" style={inStyle(Math.min(nextI(), 27))}>
            <div className="imp-section-head">
              <h2 className="display">Add to a cookbook</h2>
              {guessed ? (
                <span className="imp-guess">Best guess</span>
              ) : picked.length ? (
                <span className="faint">{plural(picked.length, 'cookbook')}</span>
              ) : (
                <span className="faint">We’ll pick one</span>
              )}
            </div>
            <div className="imp-chips">
              {cols.map((c) => {
                const on = picked.includes(c.id)
                return (
                  <motion.button
                    key={c.id}
                    type="button"
                    className={`chip imp-cb ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    whileTap={{ scale: 0.94 }}
                    onClick={() => toggle(c.id)}
                    style={on ? { background: c.color, color: '#fff', boxShadow: `0 0 18px -6px ${c.color}` } : undefined}
                  >
                    <AnimatePresence initial={false} mode="popLayout">
                      {on ? (
                        <motion.span key="on" className="imp-cb-mark" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring.pop}>
                          <Check size={14} strokeWidth={3.2} />
                        </motion.span>
                      ) : (
                        <motion.span key="off" className="dot" style={{ background: c.color }} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} />
                      )}
                    </AnimatePresence>
                    {c.name}
                  </motion.button>
                )
              })}
              <NewCookbook count={cols.length} onCreate={(id) => setPicked((p) => [...p, id])} />
            </div>
          </section>
          <div className="imp-review-end" />
        </article>
      </div>

      <div className="imp-bar" ref={bar}>
        <motion.div className="imp-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn glass" aria-label="Close" onClick={onClose}>
          {fromScan ? <X size={22} strokeWidth={2.4} /> : <ArrowLeft size={22} strokeWidth={2.4} />}
        </button>
        <motion.h2 className="imp-bar-title" style={{ opacity: barBg }}>
          {title}
        </motion.h2>
      </div>

      <motion.div className="imp-cta" initial={{ y: 130 }} animate={{ y: 0 }} transition={{ ...spring.settle, delay: 0.16 }}>
        <motion.button type="button" className="btn btn-soft imp-cta-edit" whileTap={{ scale: 0.95 }} onClick={edit} disabled={added}>
          <PenLine size={18} strokeWidth={2.4} /> Edit details
        </motion.button>
        <motion.button type="button" className={`btn btn-primary imp-cta-add ${added ? 'added' : ''}`} whileTap={{ scale: 0.96 }} onClick={add}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={added ? 'added' : 'add'}
              className="imp-cta-label"
              initial={{ opacity: 0, y: 12, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12 }}
              transition={spring.pop}
            >
              {added ? (
                <>
                  <Check size={19} strokeWidth={3} /> Added
                </>
              ) : (
                <>
                  <BookmarkPlus size={19} strokeWidth={2.3} /> Add to my recipes
                </>
              )}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </motion.div>
    </motion.div>
  )
}

function IngredientLine({ ing, i }: { ing: Ingredient; i: number }) {
  let f: { amount: string; unit: string; name: string; note: string | null }
  try {
    f = formatIngredient(ing, { factor: 1, system: 'original' })
  } catch {
    f = { amount: '', unit: '', name: ing.name || ing.raw, note: ing.note ?? null }
  }
  return (
    <li className="imp-ing imp-in imp-row" style={{ '--i': i } as CSSProperties}>
      <span className="imp-ing-amt">
        {f.amount}
        {f.unit ? <span className="imp-ing-unit"> {f.unit}</span> : null}
      </span>
      <span className="imp-ing-name">
        {f.name || ing.raw}
        {f.note ? <span className="faint">{noteSuffix(f.note)}</span> : null}
        {ing.optional ? <span className="faint"> (optional)</span> : null}
      </span>
    </li>
  )
}

function Notice({ tone, i, children }: { tone: 'info' | 'warn'; i: number; children: ReactNode }) {
  return (
    <div className={`imp-notice ${tone} imp-in`} style={{ '--i': i } as CSSProperties}>
      {tone === 'warn' ? <AlertCircle size={17} strokeWidth={2.4} /> : <Info size={17} strokeWidth={2.4} />}
      <span>{children}</span>
    </div>
  )
}

function NewCookbook({ count, onCreate }: { count: number; onCreate: (id: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const create = () => {
    const n = name.trim()
    if (n) {
      const id = useData.getState().addCollection(n, COLLECTION_COLORS[count % COLLECTION_COLORS.length], 'BookOpen')
      onCreate(id)
      buzz('success')
    }
    setName('')
    setEditing(false)
  }
  if (!editing) {
    return (
      <button
        type="button"
        className="chip imp-cb-new"
        onClick={() => {
          buzz('light')
          setEditing(true)
        }}
      >
        <Plus size={15} strokeWidth={2.6} /> New cookbook
      </button>
    )
  }
  return (
    <form
      className="chip imp-cb-input"
      onSubmit={(e) => {
        e.preventDefault()
        create()
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={create}
        placeholder="Cookbook name"
        enterKeyHint="done"
        aria-label="New cookbook name"
      />
    </form>
  )
}

function servingsText(r: ParsedRecipe): string {
  const n = Math.round((r.servings ?? 0) * 100) / 100
  const label = r.servingsLabel && r.servingsLabel !== 'servings' ? r.servingsLabel : null
  return label ? `Makes ${n} ${label}` : `Serves ${n}`
}

function listJoin(parts: string[]): string {
  if (parts.length < 2) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`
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
