import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft, ArrowRight, Camera, Check, ClipboardPaste, CloudOff, Compass, FileUp, Globe, Link2, LoaderCircle, PenLine,
  ScanSearch, ScanText, SearchX, Share2, Sparkles, TextQuote, WandSparkles, X,
} from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Sheet } from '../components/Sheet'
import { RecipeImage } from '../components/RecipeImage'
import { PhoneQueue } from '../components/PhoneQueue'
import { useAuth } from '../lib/cloud'
import { sendToPhoneAvailable } from '../lib/cloud/links'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { storeImage } from '../lib/images'
import { hostname, plural } from '../lib/format'
import {
  aiImportAvailable, aiImportHandler, firstUrl, importFromText, isJustUrl, normalizeUrl,
  pendingImageColors, previewText, type AiImportInput, type ImportErrorKind,
} from '../lib/importRecipe'
import type { ParsedRecipe } from '../lib/parse'
import { openDiscover, preloadDiscover } from './DiscoverEntry'
import { openLinkImport, preloadImport } from './ImportEntry'
import { browserAvailable, openRecipeBrowser, preloadRecipeBrowser } from '../lib/browser'
import { openPhotoImport, preloadPhotoImport } from '../lib/photoImport'
import { openFileImport, preloadFileImport } from '../lib/fileImport'
import './AddSheet.css'

type Mode = 'menu' | 'link' | 'text' | 'ai'
type LinkState =
  | { s: 'idle' }
  | { s: 'loading'; host: string }
  | { s: 'error'; kind: ImportErrorKind; message: string; title?: string; caption?: string }
  | { s: 'done'; draft: ParsedRecipe }

const spring = { type: 'spring', stiffness: 460, damping: 38 } as const
/** Where the recipe browser starts when opened from the sheet. */
const SEARCH_HOME = 'https://www.google.com/'
const AI_STAGES = ['Reading it', 'Finding ingredients', 'Reading the steps', 'Tidying up']

export function AddSheet() {
  const open = useNav((s) => s.addOpen)
  const importText = useNav((s) => s.importText)
  const importImage = useNav((s) => s.importImage)
  const importAsText = useNav((s) => s.importAsText)
  const setAddOpen = useNav((s) => s.setAddOpen)

  const [mode, setMode] = useState<Mode>('menu')
  const [dir, setDir] = useState(1)
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [sourceUrl, setSourceUrl] = useState<string | null>(null)
  /** text that came with a shared link, offered when the link can't be read */
  const [fallbackText, setFallbackText] = useState('')
  const [link, setLink] = useState<LinkState>({ s: 'idle' })
  const [ai, setAi] = useState<LinkState>({ s: 'idle' })
  const [lastAi, setLastAi] = useState<AiImportInput | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)

  const run = useRef(0)
  const urlInput = useRef<HTMLInputElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const close = () => setAddOpen(false)

  const go = (m: Mode) => {
    setDir(m === 'menu' ? -1 : 1)
    setMode(m)
  }

  // Android back / browser back steps out of a sub-flow before closing the sheet.
  useBackHandler(open && mode !== 'menu', () => {
    run.current++
    setLink({ s: 'idle' })
    go('menu')
  })

  const finish = (draft: ParsedRecipe) => {
    run.current++
    setAddOpen(false)
    useNav.getState().push({ name: 'edit', draft })
    // e.g. "Read from what's said in the video. Check the amounts": shown once the editor is up.
    const note = draft.note
    if (note) setTimeout(() => toast({ text: note, icon: 'info' }, 6500), 650)
  }

  /** A link is read full screen (screens/Import.tsx): the scan, its progress bar, then "Add to your recipes". */
  const startImport = (raw: string, withText = fallbackText) => {
    const target = normalizeUrl(raw)
    if (!target) {
      buzz('warning')
      setLink({ s: 'error', kind: 'invalid', message: "That doesn't look like a link. Check it and try again." })
      return
    }
    run.current++
    buzz('light')
    setUrl(target)
    openLinkImport(target, { text: withText || undefined })
  }

  const runAi = async (input: AiImportInput) => {
    const handler = aiImportHandler()
    if (!handler) return
    setLastAi(input)
    go('ai')
    const token = ++run.current
    buzz('light')
    setAi({ s: 'loading', host: input.images && input.images.length > 1 ? `${input.images.length} photos` : input.image ? 'Your photo' : 'Your text' })
    const started = Date.now()
    try {
      const parsed = await handler(input)
      const wait = 700 - (Date.now() - started)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      if (token !== run.current) return
      const draft: ParsedRecipe = { ...parsed, sourceUrl: parsed.sourceUrl || input.sourceUrl || undefined }
      buzz('success')
      setAi({ s: 'done', draft })
      setTimeout(() => token === run.current && finish(draft), 750)
    } catch (e) {
      if (token !== run.current) return
      buzz('warning')
      setAi({
        s: 'error',
        kind: 'unreachable',
        title: "That didn't work",
        message: e instanceof Error && e.message ? e.message : 'Try again in a moment.',
      })
    }
  }

  // Fresh state every time the sheet opens; shared text/links start the right flow straight away.
  const onOpen = useEffectEvent((importText: string | null, importImage: string | null, asText: typeof importAsText) => {
    setLink({ s: 'idle' })
    setAi({ s: 'idle' })
    setPhotoBusy(false)
    setDir(1)
    setSourceUrl(null)
    setFallbackText('')
    if (asText) {
      // Back from a link that couldn't be read: its caption (or nothing) to write up, with the link as the source.
      setMode('text')
      setUrl('')
      setText(asText.text)
      setSourceUrl(asText.sourceUrl)
      setTimeout(() => textInput.current?.focus(), 320)
      return
    }
    if (importImage) {
      // An image shared from another app (main.tsx only sends it here when AI import is ready).
      const image = dataUrlToBlob(importImage)
      setUrl('')
      setText('')
      if (image) {
        const shared = importText?.trim() || undefined
        void runAi({ image, text: shared, sourceUrl: shared ? firstUrl(shared) : null })
        return
      }
    }
    if (!importText?.trim()) {
      setMode('menu')
      setUrl('')
      setText('')
      return
    }
    const found = firstUrl(importText)
    const rest = (found ? importText.replace(found, '') : importText).trim()
    const p = previewText(rest)
    if (found && !(p.ingredients >= 2 && p.steps >= 1)) {
      // A link (maybe with a title or blurb): read it full screen.
      setMode('menu')
      setUrl('')
      setText('')
      startImport(found, rest.length > 40 ? rest : '')
    } else {
      // A caption or note (maybe with a link to the post): parse the text.
      setMode('text')
      setText(rest)
      setUrl('')
      setSourceUrl(found)
    }
  })
  // Syncs to the nav store (the + button, or a share that may arrive before this sheet mounts);
  // layout timing so the first painted frame of the sheet already shows the right pane.
  useLayoutEffect(() => {
    if (open) onOpen(importText, importImage, importAsText)
    else run.current++
  }, [open, importText, importImage, importAsText])

  const pasteLink = async () => {
    buzz('light')
    try {
      const clip = (await navigator.clipboard.readText()).trim()
      if (!clip) throw new Error('empty')
      const found = normalizeUrl(clip)
      if (found) {
        setUrl(found)
        startImport(found)
      } else if (clip.length > 40) {
        // Not a link but plenty of text: that's a recipe to read, not fetch.
        setText(clip)
        go('text')
      } else {
        setUrl(clip)
        urlInput.current?.focus()
      }
    } catch {
      urlInput.current?.focus()
    }
  }

  const pasteText = async () => {
    buzz('light')
    try {
      const clip = await navigator.clipboard.readText()
      if (!clip.trim()) throw new Error('empty')
      if (isJustUrl(clip)) {
        startImport(clip.trim())
        return
      }
      setText((t) => (t.trim() ? t.replace(/\s*$/, '\n\n') + clip : clip))
    } catch {
      textInput.current?.focus()
    }
  }

  const onPickPhoto = async (file: Blob | undefined, source?: string | null) => {
    if (!file) return
    setPhotoBusy(true)
    try {
      const { ref, color } = await storeImage(file)
      pendingImageColors.set(ref, color)
      buzz('success')
      finish({ ingredients: [], steps: [], image: ref, sourceUrl: source ?? undefined })
    } catch {
      buzz('error')
      toast({ text: "Couldn't use that photo. Try another one.", icon: 'info' })
    } finally {
      setPhotoBusy(false)
    }
  }

  const title: ReactNode =
    mode === 'menu' ? (
      'Add a recipe'
    ) : (
      <span className="add-title">
        <button
          type="button"
          className="icon-btn add-back"
          aria-label="Back"
          onClick={() => {
            buzz('selection')
            run.current++
            setLink({ s: 'idle' })
            go('menu')
          }}
        >
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={mode} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={spring}>
            {mode === 'link' ? 'Paste a link' : mode === 'ai' ? 'Reading with AI' : 'Paste text'}
          </motion.span>
        </AnimatePresence>
      </span>
    )

  return (
    <Sheet open={open} onClose={close} title={title} className="add-sheet">
      <AutoHeight>
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.div
            key={mode}
            custom={dir}
            variants={slide}
            initial="enter"
            animate="center"
            exit="exit"
            transition={spring}
            className="add-pane"
          >
            {mode === 'menu' && (
              <Menu
                photoBusy={photoBusy}
                onLink={() => {
                  go('link')
                  setTimeout(() => urlInput.current?.focus(), 280)
                }}
                onText={() => {
                  go('text')
                  setTimeout(() => textInput.current?.focus(), 280)
                }}
                onWrite={() => {
                  buzz('light')
                  setAddOpen(false)
                  useNav.getState().push({ name: 'edit' })
                }}
                onPhoto={() => fileInput.current?.click()}
                onScan={() => openPhotoImport()}
                onFile={() => openFileImport()}
                onDiscover={() => {
                  setAddOpen(false)
                  openDiscover()
                }}
                onBrowse={
                  browserAvailable()
                    ? () => {
                        setAddOpen(false)
                        openRecipeBrowser(SEARCH_HOME)
                      }
                    : undefined
                }
              />
            )}
            {mode === 'link' && (
              <LinkPane
                url={url}
                state={link}
                inputRef={urlInput}
                onUrl={(v) => {
                  setUrl(v)
                  if (link.s === 'error') setLink({ s: 'idle' })
                }}
                onPaste={pasteLink}
                onImport={(u) => startImport(u ?? url)}
              />
            )}
            {mode === 'text' && (
              <TextPane
                text={text}
                inputRef={textInput}
                sourceUrl={sourceUrl}
                onClearSource={() => setSourceUrl(null)}
                onText={(v) => {
                  // Pasting a lone link here means "import this link".
                  if (isJustUrl(v) && v.trim().length - text.trim().length > 8) {
                    setText('')
                    startImport(v.trim())
                    return
                  }
                  setText(v)
                }}
                onPaste={pasteText}
                onContinue={() => {
                  try {
                    const draft = importFromText(text, { sourceUrl })
                    buzz('success')
                    finish(draft)
                  } catch {
                    buzz('warning')
                    textInput.current?.focus()
                  }
                }}
                onAi={aiImportAvailable() ? () => void runAi({ text, sourceUrl }) : undefined}
              />
            )}
            {mode === 'ai' && (
              <div className="add-link">
                <WorkState
                  state={ai}
                  stages={AI_STAGES}
                  textLabel={
                    lastAi?.image ? 'Start a recipe with this photo' : lastAi?.text ? 'Back to the text' : undefined
                  }
                  textIcon={lastAi?.image ? <Camera size={18} strokeWidth={2.4} /> : undefined}
                  errorIcon={<WandSparkles size={26} />}
                  onCancel={() => {
                    run.current++
                    go(lastAi?.text && !lastAi.image ? 'text' : 'menu')
                  }}
                  onText={() => {
                    run.current++
                    if (lastAi?.image) {
                      void onPickPhoto(lastAi.image, lastAi.sourceUrl)
                      return
                    }
                    if (lastAi?.text) setText(lastAi.text)
                    go('text')
                  }}
                  onRetry={() => lastAi && void runAi(lastAi)}
                />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </AutoHeight>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void onPickPhoto(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </Sheet>
  )
}

/** Decodes a base64 data URL synchronously, so a shared image can start the AI flow on the sheet's first frame. */
function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!m) return null
  try {
    const bin = atob(m[2])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: m[1] })
  } catch {
    return null
  }
}

const slide = {
  enter: (d: number) => ({ x: d * 48, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (d: number) => ({ x: d * -48, opacity: 0 }),
}

/** Animates its height to fit the content, so switching panes glides instead of jumping. */
function AutoHeight({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number | 'auto'>('auto')
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <motion.div className="add-autoh" initial={false} animate={{ height: h }} transition={{ type: 'spring', stiffness: 420, damping: 40 }}>
      <div ref={inner}>{children}</div>
    </motion.div>
  )
}

/* ------------------------------------------------------------------ menu */

function Menu({ photoBusy, onLink, onText, onWrite, onPhoto, onScan, onFile, onDiscover, onBrowse }: { photoBusy: boolean; onLink: () => void; onText: () => void; onWrite: () => void; onPhoto: () => void; onScan: () => void; onFile: () => void; onDiscover: () => void; onBrowse?: () => void }) {
  // The Discover, import, scan, file and recipe browser code loads while the sheet is open, so their tiles open at once.
  useEffect(() => {
    preloadDiscover()
    preloadImport()
    preloadRecipeBrowser()
    preloadPhotoImport()
    preloadFileImport()
  }, [])
  const tiles: { key: string; icon: ReactNode; title: string; sub: string; onClick: () => void; tone: string }[] = [
    { key: 'link', icon: <Link2 size={24} strokeWidth={2.3} />, title: 'Paste a link', sub: 'Instagram, TikTok or any recipe site', onClick: onLink, tone: 'link' },
    { key: 'text', icon: <TextQuote size={24} strokeWidth={2.3} />, title: 'Paste text', sub: 'From a caption, a message or a note', onClick: onText, tone: 'text' },
    { key: 'scan', icon: <ScanText size={24} strokeWidth={2.3} />, title: 'Scan recipe pages', sub: 'Cookbook pages or cards, one or many', onClick: onScan, tone: 'scan' },
    { key: 'file', icon: <FileUp size={24} strokeWidth={2.3} />, title: 'Import a file', sub: 'PDF, Word, web page, app export…', onClick: onFile, tone: 'file' },
    { key: 'write', icon: <PenLine size={24} strokeWidth={2.3} />, title: 'Write it myself', sub: 'Start from a blank card', onClick: onWrite, tone: 'write' },
    {
      key: 'photo',
      icon: photoBusy ? <LoaderCircle size={24} strokeWidth={2.3} className="add-spin" /> : <Camera size={24} strokeWidth={2.3} />,
      title: 'Add a photo',
      sub: photoBusy ? 'Getting it ready…' : 'Start with a cover shot',
      onClick: onPhoto,
      tone: 'photo',
    },
  ]
  tiles.push({ key: 'discover', icon: <Compass size={24} strokeWidth={2.3} />, title: 'Discover recipes', sub: 'Search food blogs online and save what you like', onClick: onDiscover, tone: 'discover' })
  if (onBrowse) {
    tiles.push({ key: 'browse', icon: <ScanSearch size={24} strokeWidth={2.3} />, title: 'Find it on Google', sub: 'Browse any site, then tap Import on the recipe', onClick: onBrowse, tone: 'browse' })
  }
  return (
    <div className="add-menu">
      <div className="add-tiles">
        {tiles.map((t, i) => (
          <motion.button
            key={t.key}
            type="button"
            className={`add-tile add-tile-${t.tone}`}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ ...spring, delay: 0.04 + i * 0.04 }}
            whileTap={{ scale: 0.95 }}
            disabled={t.key === 'photo' && photoBusy}
            onClick={() => {
              buzz('light')
              t.onClick()
            }}
          >
            <span className="add-tile-icon">{t.icon}</span>
            <span className="add-tile-title">{t.title}</span>
            <span className="add-tile-sub">{t.sub}</span>
          </motion.button>
        ))}
      </div>
      <p className="add-tip">
        <Share2 size={15} strokeWidth={2.4} />
        <span>Tip: share a post or page to Igloo Eats from any app and it lands right here.</span>
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ link */

function LinkPane({
  url, state, inputRef, onUrl, onPaste, onImport,
}: {
  url: string
  /** idle, or a link that doesn't parse ('invalid'); reading it happens full screen (screens/Import.tsx) */
  state: LinkState
  inputRef: RefObject<HTMLInputElement | null>
  onUrl: (v: string) => void
  onPaste: () => void
  onImport: (url?: string) => void
}) {
  const valid = normalizeUrl(url) !== null
  // The web version can't read other sites: signed in, its links go to the phone (lib/cloud/links).
  const phoneLinks = useAuth((s) => s.status === 'signedIn') && sendToPhoneAvailable()
  return (
    <div className="add-link">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onImport()
        }}
      >
        <label className={`field add-url ${state.s === 'error' ? 'bad' : ''}`}>
          <Link2 size={19} strokeWidth={2.4} />
          <input
            ref={inputRef}
            value={url}
            onChange={(e) => onUrl(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text')
              const found = normalizeUrl(pasted)
              if (found && !url.trim()) {
                e.preventDefault()
                onUrl(found)
                // Import as soon as a link lands in the empty field.
                onImport(found)
              }
            }}
            placeholder="https://"
            type="url"
            inputMode="url"
            enterKeyHint="go"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Recipe link"
            aria-invalid={state.s === 'error' || undefined}
          />
          {url ? (
            <button type="button" className="add-clear" aria-label="Clear link" onClick={() => { onUrl(''); inputRef.current?.focus() }}>
              <X size={14} strokeWidth={3} />
            </button>
          ) : null}
          <button type="button" className="add-paste" onClick={onPaste}>
            <ClipboardPaste size={16} strokeWidth={2.4} /> Paste
          </button>
        </label>
      </form>

      <AnimatePresence mode="popLayout" initial={false}>
        {state.s === 'error' ? (
          <motion.p key="bad" className="add-hint add-bad" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
            {state.message}
          </motion.p>
        ) : (
          <motion.p key="hint" className="add-hint muted" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring}>
            {phoneLinks ? 'Paste a link and Igloo Eats on your phone imports it. The recipe shows up here by itself.' : 'Copy the link from the share menu of a post or page, then paste it here.'}
          </motion.p>
        )}
      </AnimatePresence>
      <motion.button type="button" className="btn btn-primary btn-block add-go" whileTap={{ scale: 0.96 }} disabled={!valid} onClick={() => onImport()}>
        <Sparkles size={18} strokeWidth={2.4} /> Import recipe
      </motion.button>
      <PhoneQueue />
    </div>
  )
}

/** Progress, success and failure states shared by link and AI import. */
function WorkState({ state, stages, textLabel = 'Paste the text instead', textIcon, errorIcon, extra, onCancel, onText, onRetry }: { state: LinkState; stages: string[]; textLabel?: string; textIcon?: ReactNode; errorIcon?: ReactNode; extra?: ReactNode; onCancel: () => void; onText: () => void; onRetry: () => void }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {(state.s === 'loading' || state.s === 'done') && (
        <motion.div key="work" className="add-work" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
          {state.s === 'loading' ? <Progress host={state.host} stages={stages} /> : <Found draft={state.draft} />}
          {state.s === 'loading' && (
            <button type="button" className="btn btn-ghost btn-block" onClick={onCancel}>
              Cancel
            </button>
          )}
        </motion.div>
      )}

      {state.s === 'error' && (
        <motion.div key="error" className="add-error" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={spring}>
          <span className="add-error-icon">
            {state.kind === 'offline' ? <CloudOff size={26} /> : state.kind === 'notfound' ? <SearchX size={26} /> : errorIcon ?? <Globe size={26} />}
          </span>
          <h3 className="display">{state.title ?? ERROR_TITLES[state.kind]}</h3>
          <p className="muted">{state.message}</p>
          {state.kind !== 'invalid' && (
            <div className="add-error-actions">
              <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} onClick={onText}>
                {textIcon ?? <TextQuote size={18} strokeWidth={2.4} />} {textLabel}
              </motion.button>
              {extra}
              <button type="button" className="btn btn-ghost btn-block" onClick={onRetry}>
                Try again
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const ERROR_TITLES: Record<ImportErrorKind, string> = {
  invalid: 'Check that link',
  offline: "You're offline",
  blocked: "Links can't be opened here",
  unreachable: "Couldn't open that page",
  notfound: 'No recipe found there',
  nocaption: 'The recipe isn’t in the caption',
  empty: 'Nothing to import',
}

function Progress({ host, stages }: { host: string; stages: string[] }) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setStage((s) => Math.min(s + 1, stages.length - 1)), 1100)
    return () => clearInterval(t)
  }, [stages.length])
  return (
    <div className="add-progress" role="status" aria-live="polite">
      <div className="add-skel">
        <div className="add-skel-img shimmer" />
        <div className="add-skel-lines">
          <span className="shimmer" style={{ width: '86%' }} />
          <span className="shimmer" style={{ width: '58%' }} />
          <div className="add-skel-pills">
            <span className="shimmer" />
            <span className="shimmer" />
          </div>
        </div>
      </div>
      <div className="add-stage">
        <LoaderCircle size={17} strokeWidth={2.6} className="add-spin" />
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={stage} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring}>
            {stages[stage]}…
          </motion.span>
        </AnimatePresence>
      </div>
      <p className="add-host faint">{host}</p>
    </div>
  )
}

function Found({ draft }: { draft: ParsedRecipe }) {
  return (
    <div className="add-progress">
      <div className="add-skel found">
        <motion.div className="add-skel-img" initial={{ scale: 0.92 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 22 }}>
          <RecipeImage image={draft.image} eager full />
        </motion.div>
        <div className="add-skel-lines">
          <motion.h3 initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
            {draft.title || 'Untitled recipe'}
          </motion.h3>
          <motion.p className="faint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.08 }}>
            {[plural(draft.ingredients.length, 'ingredient'), plural(draft.steps.length, 'step')].join(' · ')}
          </motion.p>
        </div>
        <motion.span className="add-found-check" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 16, delay: 0.05 }}>
          <Check size={16} strokeWidth={3.2} />
        </motion.span>
      </div>
      <div className="add-stage done">
        <span>Got it. Opening the editor…</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ text */

function TextPane({
  text, inputRef, sourceUrl, onClearSource, onText, onPaste, onContinue, onAi,
}: {
  text: string
  inputRef: RefObject<HTMLTextAreaElement | null>
  sourceUrl: string | null
  onClearSource: () => void
  onText: (v: string) => void
  onPaste: () => void
  onContinue: () => void
  onAi?: () => void
}) {
  const preview = useDebouncedPreview(text)
  const has = text.trim().length > 0
  return (
    <div className="add-text">
      <div className="add-text-box">
        <textarea
          ref={inputRef}
          className="textarea add-textarea"
          value={text}
          onChange={(e) => onText(e.target.value)}
          placeholder={'Paste a caption, a message or a note.\n\nWe’ll find the title, ingredients and steps.'}
          enterKeyHint="enter"
          aria-label="Recipe text"
        />
        <AnimatePresence>
          {!has && (
            <motion.button
              type="button"
              className="add-paste add-paste-float"
              onClick={onPaste}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={spring}
            >
              <ClipboardPaste size={16} strokeWidth={2.4} /> Paste
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      <div className="add-pills" aria-live="polite">
        <AnimatePresence initial={false} mode="popLayout">
          {sourceUrl && (
            <Pill key="src" tone="src">
              <Globe size={14} strokeWidth={2.4} />
              <span className="add-pill-text">{hostname(sourceUrl)}</span>
              <button type="button" aria-label="Remove source" className="add-pill-x" onClick={onClearSource}>
                <X size={12} strokeWidth={3} />
              </button>
            </Pill>
          )}
          {preview.title && (
            <Pill key="title" tone="title">
              <Sparkles size={14} strokeWidth={2.4} />
              <span className="add-pill-text">{preview.title}</span>
            </Pill>
          )}
          {preview.ingredients > 0 && (
            <Pill key="ing" tone="ing">
              <Count n={preview.ingredients} /> {preview.ingredients === 1 ? 'ingredient' : 'ingredients'}
            </Pill>
          )}
          {preview.steps > 0 && (
            <Pill key="steps" tone="steps">
              <Count n={preview.steps} /> {preview.steps === 1 ? 'step' : 'steps'}
            </Pill>
          )}
        </AnimatePresence>
      </div>

      <motion.button type="button" className="btn btn-primary btn-block add-go" whileTap={{ scale: 0.96 }} disabled={!has} onClick={onContinue}>
        Continue <ArrowRight size={18} strokeWidth={2.4} />
      </motion.button>
      {onAi && (
        <button type="button" className="btn btn-ghost btn-block add-ai-btn" disabled={!has} onClick={onAi}>
          <WandSparkles size={18} strokeWidth={2.4} /> Tidy up with AI
        </button>
      )}
    </div>
  )
}

function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <motion.span
      layout
      className={`add-pill add-pill-${tone}`}
      initial={{ opacity: 0, scale: 0.6, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.6 }}
      transition={{ type: 'spring', stiffness: 600, damping: 26 }}
    >
      {children}
    </motion.span>
  )
}

function Count({ n }: { n: number }) {
  return (
    <span className="add-count">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.b key={n} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -10, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 32 }}>
          {n}
        </motion.b>
      </AnimatePresence>
    </span>
  )
}

function useDebouncedPreview(text: string) {
  const [p, setP] = useState(() => previewText(text))
  useEffect(() => {
    const t = setTimeout(() => setP(previewText(text)), 220)
    return () => clearTimeout(t)
  }, [text])
  return p
}
