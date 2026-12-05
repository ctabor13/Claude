// Scan a recipe: every page of one recipe (a cookbook spread, a long recipe card, ingredients on one page and the
// method on the next) scanned or picked, put in order, read into one recipe. Opened with openPhotoImport()
// (lib/photoImport.ts); loaded on first use.
//
// - Scan pages: Google's ML Kit document scanner (Android), several pages in one go, edges found and flattened.
//   Its Play services module downloads on first use; the download shows here.
// - Choose from photos: a multi-select picker (works on the web too). On the web, Take a photo uses the camera.
// - The page strip: numbered thumbnails; hold one to drag it into place, tap to see it large (move, delete, use as
//   the recipe photo), add more pages at the end.
// - Recipe photo: none, one of the pages, or a photo of the dish.
// - Read N pages: readRecipeFromImages (Claude with a key, the phone's own text recognition without), with progress,
//   then presentImportedRecipe(draft).
import { AnimatePresence, Reorder, motion, useDragControls } from 'motion/react'
import { useReduceMotion } from '../lib/motionPref'
import {
  ArrowLeft, Camera, Check, ChevronLeft, ChevronRight, CloudDownload, CloudOff, ImageOff, Images, KeyRound, LoaderCircle, PenLine,
  Plus, ScanLine, ScanText, Smartphone, Sparkles, Star, TextQuote, Trash2, TriangleAlert, X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { Sheet } from '../components/Sheet'
import { nav, useNav } from '../store/nav'
import { useData } from '../store/data'
import { toast } from '../store/toast'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { uid } from '../lib/id'
import { storeImage } from '../lib/images'
import { pendingImageColors } from '../lib/importRecipe'
import { presentImportedRecipe } from '../lib/importHandoff'
import { ImageReadError, MAX_IMAGE_PAGES, imageReadMode, readRecipeFromImages, type ImageReadErrorKind, type ImageReadMode } from '../lib/imageImport'
import type { ParsedRecipe } from '../lib/parse'
import { hasDeviceFile } from '../lib/ocr'
import { ScanCancelled, prepareScanner, scanPages, scannerSupported, useScanner, type ScannerStatus } from '../lib/scanner'
import './ScanImport.css'

interface Page {
  id: string
  blob: Blob
}

/** 'none', 'dish' (the dish photo) or a page id */
type Cover = string

type Phase =
  | { s: 'edit' }
  | { s: 'reading'; progress: number; label: string }
  | { s: 'done' }
  | { s: 'error'; kind: ImageReadErrorKind; message: string; text?: string }

const toPage = (blob: Blob): Page => ({ id: uid('pg'), blob })

export default function ScanImport({ pages: initial }: { pages?: Blob[] }) {
  const [pages, setPages] = useState<Page[]>(() => (initial ?? []).slice(0, MAX_IMAGE_PAGES).map(toPage))
  const [cover, setCover] = useState<Cover>('none')
  const [dish, setDish] = useState<Blob | null>(null)
  const [phase, setPhase] = useState<Phase>({ s: 'edit' })
  const [viewer, setViewer] = useState<number | null>(null)
  const [sheet, setSheet] = useState<null | 'add' | 'dish'>(null)
  const [scanWaiting, setScanWaiting] = useState(false)
  const scanner = useScanner((s) => s.status)
  // Re-render when a key is added or removed in Settings: it changes how the pages are read.
  useData((s) => !!s.settings.aiKey?.trim())
  const mode = imageReadMode()
  const canScan = scannerSupported()
  const urls = useMemo(() => new ImageUrls(), [])
  const reduce = useReduceMotion()

  const alive = useRef(true)
  const reading = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    urls.open()
    return () => {
      alive.current = false
      reading.current?.abort()
      urls.dispose()
    }
  }, [urls])

  // The scanner's Play services module downloads on first use: start it now, so it's ready by the first tap.
  useEffect(() => {
    if (canScan) void prepareScanner()
  }, [canScan])

  const photosInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const dishCamera = useRef<HTMLInputElement>(null)
  const dishGallery = useRef<HTMLInputElement>(null)
  const strip = useRef<HTMLDivElement>(null)

  const busy = phase.s === 'reading' || phase.s === 'done'
  const room = MAX_IMAGE_PAGES - pages.length

  // The content scrolls clear of the dock, however tall it gets (an error card is taller than the button).
  const root = useRef<HTMLDivElement>(null)
  const measureDock = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(() => root.current?.style.setProperty('--scn-dock-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  /* ------------------------------------------------------------------ pages */

  const addPages = (blobs: Blob[]) => {
    const images = blobs.filter((b) => b.size > 0 && (!b.type || b.type.startsWith('image/')))
    if (!images.length) {
      if (blobs.length) toast({ text: 'Those files aren’t photos. Pick photos of the recipe.', icon: 'info' })
      return
    }
    const take = images.slice(0, Math.max(0, MAX_IMAGE_PAGES - pages.length))
    if (!take.length) {
      toast({ text: `That’s ${MAX_IMAGE_PAGES} pages already, the most one recipe can have.`, icon: 'info' })
      return
    }
    if (take.length < images.length) toast({ text: `Only ${take.length} more fit: a recipe can have up to ${MAX_IMAGE_PAGES} pages.`, icon: 'info' }, 4200)
    buzz('success')
    setPhase({ s: 'edit' })
    setPages((p) => [...p, ...take.map(toPage)])
    // Show the new pages at the end of the strip.
    setTimeout(() => strip.current?.scrollTo({ left: strip.current.scrollWidth, behavior: reduce ? 'auto' : 'smooth' }), 80)
  }

  const removePage = (id: string) => {
    const index = pages.findIndex((p) => p.id === id)
    if (index < 0) return
    const page = pages[index]
    const wasCover = cover === id
    buzz('warning')
    setPhase({ s: 'edit' })
    setPages((p) => p.filter((x) => x.id !== id))
    if (wasCover) setCover('none')
    toast({
      text: `Page ${index + 1} removed`,
      icon: 'trash',
      action: {
        label: 'Undo',
        run: () => {
          if (!alive.current) return
          setPages((p) => (p.some((x) => x.id === id) ? p : [...p.slice(0, index), page, ...p.slice(index)].slice(0, MAX_IMAGE_PAGES)))
          if (wasCover) setCover(id)
        },
      },
    })
  }

  const movePage = (from: number, to: number) => {
    if (to < 0 || to >= pages.length || from === to) return
    buzz('selection')
    setPhase({ s: 'edit' })
    setPages((p) => {
      const next = [...p]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  /* ------------------------------------------------------------------ sources */

  const scan = async () => {
    if (busy || scanWaiting) return
    if (!canScan) {
      cameraInput.current?.click()
      return
    }
    if (room <= 0) {
      toast({ text: `That’s ${MAX_IMAGE_PAGES} pages already, the most one recipe can have.`, icon: 'info' })
      return
    }
    setScanWaiting(true)
    const ready = await prepareScanner()
    if (!alive.current) return
    if (!ready) {
      setScanWaiting(false)
      buzz('warning')
      toast({ text: 'The scanner isn’t available right now. You can choose photos instead.', icon: 'info' }, 4500)
      return
    }
    try {
      const scanned = await scanPages(room)
      if (alive.current) addPages(scanned)
    } catch (e) {
      if (!(e instanceof ScanCancelled) && alive.current) {
        buzz('error')
        toast({ text: 'The scanner couldn’t open. Try again, or choose photos instead.', icon: 'info' }, 4500)
      }
    } finally {
      if (alive.current) setScanWaiting(false)
    }
  }

  const pickPhotos = () => {
    if (busy) return
    if (room <= 0) {
      toast({ text: `That’s ${MAX_IMAGE_PAGES} pages already, the most one recipe can have.`, icon: 'info' })
      return
    }
    photosInput.current?.click()
  }

  /* ------------------------------------------------------------------ reading */

  const coverBlob = (): Blob | null => (cover === 'dish' ? dish : cover === 'none' ? null : (pages.find((p) => p.id === cover)?.blob ?? null))

  const withCover = async (draft: ParsedRecipe): Promise<ParsedRecipe> => {
    const blob = coverBlob()
    if (!blob) return draft
    try {
      const { ref, color } = await storeImage(blob)
      pendingImageColors.set(ref, color)
      return { ...draft, image: ref }
    } catch {
      return draft
    }
  }

  /** Closes this screen (when it is on top) and shows the draft. */
  const finish = (draft: ParsedRecipe) => {
    if (useNav.getState().stack.at(-1)?.route.name === 'scan') nav.pop()
    presentImportedRecipe(draft)
  }

  const read = async () => {
    if (!pages.length || busy) return
    buzz('medium')
    const ctrl = new AbortController()
    reading.current = ctrl
    const n = pages.length
    setPhase({ s: 'reading', progress: 0.02, label: mode === 'ai' ? (n > 1 ? `Reading ${n} pages` : 'Reading the photo') : n > 1 ? `Reading page 1 of ${n}` : 'Reading the page' })
    const started = Date.now()
    try {
      const draft = await readRecipeFromImages(
        pages.map((p) => p.blob),
        {
          signal: ctrl.signal,
          onProgress: (progress, label) => {
            if (!ctrl.signal.aborted && alive.current) setPhase({ s: 'reading', progress, label })
          },
        },
      )
      if (ctrl.signal.aborted || !alive.current) return
      const ready = await withCover(draft)
      // Let the progress breathe, so a quick read doesn't flash.
      const wait = 650 - (Date.now() - started)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      if (ctrl.signal.aborted || !alive.current) return
      buzz('success')
      setPhase({ s: 'done' })
      setTimeout(() => alive.current && finish(ready), 700)
    } catch (e) {
      if (ctrl.signal.aborted || !alive.current) return
      const err = e instanceof ImageReadError ? e : new ImageReadError('Something went wrong while reading the pages. Try again.')
      if (err.kind === 'cancelled') {
        setPhase({ s: 'edit' })
        return
      }
      buzz('warning')
      setPhase({ s: 'error', kind: err.kind, message: err.message, text: err.text })
    } finally {
      if (reading.current === ctrl) reading.current = null
    }
  }

  const cancel = () => {
    reading.current?.abort()
    reading.current = null
    buzz('selection')
    setPhase({ s: 'edit' })
  }
  // Back cancels a read in progress before it leaves the screen.
  useBackHandler(phase.s === 'reading', cancel)

  const writeItUp = async () => {
    buzz('light')
    finish(await withCover({ ingredients: [], steps: [] }))
  }

  const editText = (text: string) => {
    buzz('light')
    if (useNav.getState().stack.at(-1)?.route.name === 'scan') nav.pop()
    useNav.getState().openImport(text)
  }

  // A key added (or removed) in Settings changes how the pages are read: an old error no longer applies.
  const [seenMode, setSeenMode] = useState(mode)
  if (seenMode !== mode) {
    setSeenMode(mode)
    if (phase.s === 'error') setPhase({ s: 'edit' })
  }

  /* ------------------------------------------------------------------ view */

  const n = pages.length
  const activePage = phase.s === 'reading' ? readingPage(phase.label, n) : null
  const readLabel = n > 1 ? `Read ${n} pages` : 'Read the page'

  return (
    <div ref={root} className={`scn ${n ? 'has-pages' : ''}`}>
      <div className="scn-scroll scroll-y">
        <AnimatePresence mode="popLayout" initial={false}>
          {n === 0 ? (
            <motion.section
              key="empty"
              className="scn-empty"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={spring.settle}
            >
              <Hero />
              <p className="kicker">Photo import</p>
              <h1 className="display scn-title">Scan a recipe</h1>
              <p className="scn-lede">
                Photograph every page. A cookbook spread, a long recipe card, or ingredients on one page and the method on the next: it all becomes one recipe.
              </p>
              <div className="scn-actions">
                <ActionTile
                  primary
                  icon={scanWaiting ? <LoaderCircle size={24} strokeWidth={2.3} className="scn-spin" /> : canScan ? <ScanLine size={24} strokeWidth={2.3} /> : <Camera size={24} strokeWidth={2.3} />}
                  title={canScan ? 'Scan pages' : 'Take a photo'}
                  sub={scanWaiting ? waitingLabel(scanner) : canScan ? 'Crops and flattens every page' : 'Use your camera, one page at a time'}
                  onClick={() => {
                    buzz('light')
                    void scan()
                  }}
                />
                <ActionTile
                  icon={<Images size={24} strokeWidth={2.3} />}
                  title="Choose from photos"
                  sub="Pick one or several pages at once"
                  onClick={() => {
                    buzz('light')
                    pickPhotos()
                  }}
                />
              </div>
              <ScannerCard status={scanner} onRetry={() => void prepareScanner()} />
              <ModeNote mode={mode} pages={pages} canScan={canScan} busy={busy} />
            </motion.section>
          ) : (
            <motion.section
              key="pages"
              className="scn-pages"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={spring.settle}
            >
              <div className="scn-section-head">
                <p className="kicker">Pages</p>
                <span className="scn-count">
                  {n} of {MAX_IMAGE_PAGES}
                </span>
              </div>
              <p className="scn-help">In reading order. Hold a page to move it.</p>
              <PageStrip
                stripRef={strip}
                pages={pages}
                urls={urls}
                cover={cover}
                locked={busy}
                activePage={activePage}
                canAdd={room > 0 && !busy}
                onReorder={(next) => {
                  setPhase((p) => (p.s === 'error' ? { s: 'edit' } : p))
                  setPages(next)
                }}
                onOpen={(i) => {
                  buzz('light')
                  setViewer(i)
                }}
                onRemove={removePage}
                onAdd={() => setSheet('add')}
              />

              <div className="scn-section-head scn-cover-head">
                <p className="kicker">Recipe photo</p>
              </div>
              <p className="scn-help">Shown on the recipe card. Use a page, or take a photo of the finished dish.</p>
              <CoverPicker
                pages={pages}
                urls={urls}
                cover={cover}
                dish={dish}
                locked={busy}
                onPick={(c) => {
                  buzz('selection')
                  setCover(c)
                }}
                onDish={() => setSheet('dish')}
              />

              <ScannerCard status={scanner} onRetry={() => void prepareScanner()} />
              <ModeNote mode={mode} pages={pages} canScan={canScan} busy={busy} />
            </motion.section>
          )}
        </AnimatePresence>
      </div>

      <div className="scn-bar">
        <button type="button" className="icon-btn scn-back" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <h2 className="scn-bar-title">Scan a recipe</h2>
        <span style={{ width: 44 }} />
      </div>

      <AnimatePresence>
        {n > 0 && (
          <motion.div
            key="dock"
            ref={measureDock}
            className="scn-dock"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={spring.settle}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {phase.s === 'error' ? (
                <ErrorCard
                  key="error"
                  phase={phase}
                  canScan={canScan}
                  onRetry={() => void read()}
                  onDismiss={() => setPhase({ s: 'edit' })}
                  onSettings={() => {
                    buzz('light')
                    nav.push({ name: 'settings' })
                  }}
                  onScan={() => void scan()}
                  onEditText={editText}
                  onWrite={() => void writeItUp()}
                />
              ) : phase.s === 'reading' ? (
                <Reading key="reading" progress={phase.progress} label={phase.label} mode={mode} onCancel={cancel} />
              ) : phase.s === 'done' ? (
                <Done key="done" />
              ) : (
                <motion.button
                  key="read"
                  type="button"
                  className="btn btn-primary btn-block scn-read"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={spring.settle}
                  onClick={() => void read()}
                >
                  <ScanText size={19} strokeWidth={2.4} /> {readLabel}
                </motion.button>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viewer !== null && pages.length > 0 && (
          <Viewer
            key="viewer"
            pages={pages}
            start={Math.min(viewer, pages.length - 1)}
            urls={urls}
            cover={cover}
            locked={busy}
            onClose={() => setViewer(null)}
            onMove={movePage}
            onRemove={(id) => {
              if (pages.length <= 1) setViewer(null)
              removePage(id)
            }}
            onCover={(id) => {
              buzz('selection')
              setCover((c) => (c === id ? 'none' : id))
            }}
          />
        )}
      </AnimatePresence>

      <Sheet open={sheet === 'add'} onClose={() => setSheet(null)} title="Add pages">
        <div className="menu scn-menu">
          <MenuChoice
            icon={canScan ? <ScanLine size={20} strokeWidth={2.3} /> : <Camera size={20} strokeWidth={2.3} />}
            title={canScan ? 'Scan pages' : 'Take a photo'}
            sub={canScan ? 'Crops and flattens every page' : 'Use your camera'}
            onClick={() => {
              setSheet(null)
              if (canScan) setTimeout(() => void scan(), 220)
              else cameraInput.current?.click()
            }}
          />
          <MenuChoice
            icon={<Images size={20} strokeWidth={2.3} />}
            title="Choose from photos"
            sub="Pick one or more from your gallery"
            onClick={() => {
              setSheet(null)
              photosInput.current?.click()
            }}
          />
          <p className="scn-menu-foot faint">
            New pages go at the end · {room} more {room === 1 ? 'page fits' : 'pages fit'}
          </p>
        </div>
      </Sheet>

      <Sheet open={sheet === 'dish'} onClose={() => setSheet(null)} title="Photo of the dish">
        <div className="menu scn-menu">
          <MenuChoice
            icon={<Camera size={20} strokeWidth={2.3} />}
            title="Take a photo"
            sub="Snap the finished dish"
            onClick={() => {
              setSheet(null)
              dishCamera.current?.click()
            }}
          />
          <MenuChoice
            icon={<Images size={20} strokeWidth={2.3} />}
            title="Choose from photos"
            sub="Pick one from your gallery"
            onClick={() => {
              setSheet(null)
              dishGallery.current?.click()
            }}
          />
          {dish && (
            <MenuChoice
              danger
              icon={<Trash2 size={20} strokeWidth={2.3} />}
              title="Remove the dish photo"
              onClick={() => {
                setSheet(null)
                buzz('warning')
                setDish(null)
                setCover((c) => (c === 'dish' ? 'none' : c))
              }}
            />
          )}
        </div>
      </Sheet>

      <input
        ref={photosInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          addPages(files)
        }}
      />
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          addPages(files)
        }}
      />
      {[dishCamera, dishGallery].map((ref, i) => (
        <input
          key={i}
          ref={ref}
          type="file"
          accept="image/*"
          capture={i === 0 ? 'environment' : undefined}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            buzz('success')
            setDish(file)
            setCover('dish')
          }}
        />
      ))}
    </div>
  )
}

/** Which page the progress label is on ("Reading page 2 of 3"), or 'all' while Claude reads them together. */
function readingPage(label: string, n: number): number | 'all' | null {
  const m = /page (\d+) of/i.exec(label)
  if (m) return Math.min(n - 1, parseInt(m[1], 10) - 1)
  if (/^reading the page$/i.test(label)) return 0
  if (/putting it together|done/i.test(label)) return null
  return 'all'
}

function waitingLabel(status: ScannerStatus): string {
  if (status.s === 'installing') return status.progress != null ? `Getting the scanner ready · ${Math.round(status.progress * 100)}%` : 'Getting the scanner ready…'
  return 'Opening the scanner…'
}

/* -------------------------------------------------------------------------------------------- images */

/** Object URLs for the pages: small thumbnails for the strip (decoding ten 12 MP photos at once is slow), the full
 *  image for the viewer. All revoked when the screen closes. */
class ImageUrls {
  private thumbs = new Map<Blob, { url: string | null; ready: Promise<string> }>()
  private full = new Map<Blob, string>()
  private disposed = false

  /** (Re)opened by the screen's effect, so a StrictMode remount keeps working. */
  open() {
    this.disposed = false
  }

  thumbNow(blob: Blob): string | null {
    return this.thumbs.get(blob)?.url ?? null
  }

  thumb(blob: Blob): Promise<string> {
    let hit = this.thumbs.get(blob)
    if (!hit) {
      const entry: { url: string | null; ready: Promise<string> } = { url: null, ready: Promise.resolve('') }
      entry.ready = makeThumb(blob).then((url) => {
        if (this.disposed) URL.revokeObjectURL(url)
        entry.url = url
        return url
      })
      this.thumbs.set(blob, entry)
      hit = entry
    }
    return hit.ready
  }

  fullUrl(blob: Blob): string {
    let url = this.full.get(blob)
    if (!url) {
      url = URL.createObjectURL(blob)
      this.full.set(blob, url)
    }
    return url
  }

  dispose() {
    this.disposed = true
    for (const t of this.thumbs.values()) if (t.url) URL.revokeObjectURL(t.url)
    for (const u of this.full.values()) URL.revokeObjectURL(u)
    this.thumbs.clear()
    this.full.clear()
  }
}

async function makeThumb(blob: Blob, maxSide = 420): Promise<string> {
  try {
    const bitmap = await createImageBitmap(blob)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const small = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.82))
    return URL.createObjectURL(small ?? blob)
  } catch {
    return URL.createObjectURL(blob)
  }
}

function useThumb(blob: Blob | null, urls: ImageUrls): string | null {
  const [url, setUrl] = useState(() => (blob ? urls.thumbNow(blob) : null))
  useEffect(() => {
    if (!blob) {
      setUrl(null)
      return
    }
    let live = true
    setUrl(urls.thumbNow(blob))
    void urls.thumb(blob).then((u) => live && setUrl(u))
    return () => {
      live = false
    }
  }, [blob, urls])
  return url
}

/* --------------------------------------------------------------------------------------------- empty */

function Hero() {
  return (
    <div className="scn-hero" aria-hidden>
      <div className="scn-hero-page scn-hero-back" />
      <div className="scn-hero-page scn-hero-mid" />
      <div className="scn-hero-page scn-hero-front">
        <span className="scn-hero-pic" />
        <i style={{ width: '64%' }} />
        <i style={{ width: '42%' }} />
        <i className="gap" style={{ width: '78%' }} />
        <i style={{ width: '70%' }} />
        <i style={{ width: '74%' }} />
        <i style={{ width: '50%' }} />
      </div>
      <span className="scn-hero-frame" />
      <span className="scn-hero-beam" />
    </div>
  )
}

function ActionTile({ icon, title, sub, onClick, primary }: { icon: ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean }) {
  return (
    <motion.button type="button" className={`scn-tile ${primary ? 'primary' : ''}`} whileTap={{ scale: 0.97 }} transition={spring.press} onClick={onClick}>
      <span className="scn-tile-icon">{icon}</span>
      <span className="scn-tile-text">
        <b>{title}</b>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={sub} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring.settle}>
            {sub}
          </motion.span>
        </AnimatePresence>
      </span>
      <ChevronRight size={20} strokeWidth={2.4} className="scn-tile-chev" />
    </motion.button>
  )
}

/** The scanner's first-time download (Google Play services), or why it isn't there. */
function ScannerCard({ status, onRetry }: { status: ScannerStatus; onRetry: () => void }) {
  const show = status.s === 'installing' || status.s === 'failed'
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          key={status.s}
          className={`scn-card scn-install ${status.s}`}
          initial={{ opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={spring.settle}
          role="status"
          aria-live="polite"
        >
          <span className="scn-card-icon">{status.s === 'installing' ? <CloudDownload size={20} strokeWidth={2.3} /> : <CloudOff size={20} strokeWidth={2.3} />}</span>
          <div className="scn-card-body">
            {status.s === 'installing' ? (
              <>
                <b>Getting the scanner ready</b>
                <span>A one-time download from Google Play services. You can choose photos meanwhile.</span>
                <div className={`scn-meter ${status.progress == null ? 'unknown' : ''}`}>
                  <motion.i initial={false} animate={{ scaleX: status.progress ?? 0.35 }} transition={spring.settle} />
                </div>
              </>
            ) : (
              <>
                <b>The scanner isn’t ready</b>
                <span>It needs a quick download from Google Play services. Check your connection and try again, or choose photos instead.</span>
                <button type="button" className="btn btn-soft scn-card-btn" onClick={onRetry}>
                  Try again
                </button>
              </>
            )}
          </div>
          {status.s === 'installing' && status.progress != null && <span className="scn-card-pct">{Math.round(status.progress * 100)}%</span>}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** How the pages will be read. */
function ModeNote({ mode, pages, canScan, busy }: { mode: ImageReadMode; pages: Page[]; canScan: boolean; busy: boolean }) {
  const gallery = mode === 'device' && pages.some((p) => !hasDeviceFile(p.blob))
  if (mode === 'none') {
    return (
      <div className="scn-note warn">
        <KeyRound size={17} strokeWidth={2.4} />
        <span>
          Reading photos in the browser needs an Anthropic key.{' '}
          <button
            type="button"
            className="scn-link"
            disabled={busy}
            onClick={() => {
              buzz('light')
              nav.push({ name: 'settings' })
            }}
          >
            Add a key in Settings
          </button>
        </span>
      </div>
    )
  }
  if (gallery) {
    return (
      <div className="scn-note warn">
        <TriangleAlert size={17} strokeWidth={2.4} />
        <span>
          Photos from your gallery need AI to read.{canScan ? ' Add them with Scan pages instead: the scanner can import from your gallery too.' : ''}
        </span>
      </div>
    )
  }
  return (
    <div className="scn-note">
      {mode === 'ai' ? <Sparkles size={17} strokeWidth={2.4} /> : <Smartphone size={17} strokeWidth={2.4} />}
      <span>{mode === 'ai' ? 'Read with AI, using your Anthropic key.' : 'Read on your phone. No internet needed, and nothing leaves the device.'}</span>
    </div>
  )
}

/* --------------------------------------------------------------------------------------------- strip */

function PageStrip({
  stripRef, pages, urls, cover, locked, activePage, canAdd, onReorder, onOpen, onRemove, onAdd,
}: {
  stripRef: RefObject<HTMLDivElement | null>
  pages: Page[]
  urls: ImageUrls
  cover: Cover
  locked: boolean
  activePage: number | 'all' | null
  canAdd: boolean
  onReorder: (next: Page[]) => void
  onOpen: (i: number) => void
  onRemove: (id: string) => void
  onAdd: () => void
}) {
  // Follow the page being read.
  useEffect(() => {
    if (typeof activePage !== 'number') return
    const el = stripRef.current?.querySelectorAll<HTMLElement>('.scn-page')[activePage]
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }, [activePage, stripRef])

  return (
    <motion.div ref={stripRef} className="scn-strip scroll-x" data-no-swipe layoutScroll>
      <Reorder.Group as="div" axis="x" values={pages} onReorder={(next) => {
        buzz('selection')
        onReorder(next)
      }} className="scn-strip-row">
        <AnimatePresence initial={false}>
          {pages.map((p, i) => (
            <StripPage
              key={p.id}
              page={p}
              index={i}
              urls={urls}
              isCover={cover === p.id}
              locked={locked}
              reading={activePage === 'all' || activePage === i}
              onOpen={() => onOpen(i)}
              onRemove={() => onRemove(p.id)}
            />
          ))}
        </AnimatePresence>
        <motion.button
          layout
          type="button"
          className="scn-add"
          disabled={!canAdd}
          onClick={() => {
            buzz('light')
            onAdd()
          }}
          transition={spring.settle}
        >
          <span className="scn-add-icon">
            <Plus size={22} strokeWidth={2.4} />
          </span>
          <span>Add more pages</span>
        </motion.button>
      </Reorder.Group>
    </motion.div>
  )
}

function StripPage({
  page, index, urls, isCover, locked, reading, onOpen, onRemove,
}: {
  page: Page
  index: number
  urls: ImageUrls
  isCover: boolean
  locked: boolean
  reading: boolean
  onOpen: () => void
  onRemove: () => void
}) {
  const controls = useDragControls()
  const url = useThumb(page.blob, urls)
  const [lifted, setLifted] = useState(false)
  /** set when a hold picked the page up, so the release doesn't also count as a tap */
  const held = useRef(false)

  // Hold to pick up (a quick swipe still scrolls the strip). Once lifted, the strip must not scroll under the finger.
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (locked || e.button !== 0 || (e.target as HTMLElement).closest('.scn-page-del')) return
    const el = e.currentTarget
    const native = e.nativeEvent
    const start = { x: e.clientX, y: e.clientY }
    held.current = false
    const block = (ev: TouchEvent) => {
      if (held.current && ev.cancelable) ev.preventDefault()
    }
    const end = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      el.removeEventListener('touchmove', block)
    }
    const move = (ev: PointerEvent) => {
      if (!held.current && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 8) end()
    }
    const timer = window.setTimeout(
      () => {
        held.current = true
        buzz('medium')
        setLifted(true)
        controls.start(native)
      },
      e.pointerType === 'mouse' ? 170 : 300,
    )
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    el.addEventListener('touchmove', block, { passive: false })
  }

  return (
    <Reorder.Item
      as="div"
      value={page}
      className={`scn-page ${lifted ? 'lifted' : ''} ${reading ? 'reading' : ''}`}
      dragListener={false}
      dragControls={controls}
      dragElastic={0.12}
      initial={{ opacity: 0, scale: 0.88, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.16 } }}
      whileDrag={{ scale: 1.07 }}
      transition={spring.settle}
      onPointerDown={onPointerDown}
      onContextMenu={(e) => e.preventDefault()}
      onDragEnd={() => setLifted(false)}
    >
      <button
        type="button"
        className="scn-page-img"
        aria-label={`Page ${index + 1}. Open it large`}
        onClickCapture={(e) => {
          // A hold that picked the page up isn't a tap.
          if (held.current) {
            e.preventDefault()
            e.stopPropagation()
            held.current = false
          }
        }}
        onClick={onOpen}
      >
        {url ? <img src={url} alt="" draggable={false} /> : <span className="scn-page-wait scn-shimmer" />}
        {reading && <span className="scn-page-beam" />}
        <span className="scn-page-num">{index + 1}</span>
        {isCover && (
          <span className="scn-page-cover" aria-label="Recipe photo">
            <Star size={12} strokeWidth={2.6} fill="currentColor" />
          </span>
        )}
      </button>
      {!locked && (
        <button
          type="button"
          className="scn-page-del"
          aria-label={`Remove page ${index + 1}`}
          onClick={() => {
            onRemove()
          }}
        >
          <X size={14} strokeWidth={3} />
        </button>
      )}
    </Reorder.Item>
  )
}

/* --------------------------------------------------------------------------------------------- cover */

function CoverPicker({
  pages, urls, cover, dish, locked, onPick, onDish,
}: {
  pages: Page[]
  urls: ImageUrls
  cover: Cover
  dish: Blob | null
  locked: boolean
  onPick: (c: Cover) => void
  onDish: () => void
}) {
  return (
    <div className="scn-covers scroll-x" data-no-swipe role="radiogroup" aria-label="Recipe photo">
      <CoverOption label="None" selected={cover === 'none'} disabled={locked} onClick={() => onPick('none')}>
        <ImageOff size={20} strokeWidth={2.2} />
      </CoverOption>
      {dish && <CoverThumb label="Dish" blob={dish} urls={urls} selected={cover === 'dish'} disabled={locked} onClick={() => onPick('dish')} />}
      {pages.map((p, i) => (
        <CoverThumb key={p.id} label={`Page ${i + 1}`} blob={p.blob} urls={urls} selected={cover === p.id} disabled={locked} onClick={() => onPick(p.id)} />
      ))}
      <CoverOption label={dish ? 'New photo' : 'Dish photo'} aria="Take a photo of the dish" dashed disabled={locked} onClick={onDish}>
        <Camera size={20} strokeWidth={2.2} />
      </CoverOption>
    </div>
  )
}

function CoverThumb({ blob, urls, ...rest }: { label: string; blob: Blob; urls: ImageUrls; selected: boolean; disabled: boolean; onClick: () => void }) {
  const url = useThumb(blob, urls)
  return <CoverOption {...rest}>{url ? <img src={url} alt="" draggable={false} /> : <span className="scn-shimmer scn-cover-wait" />}</CoverOption>
}

function CoverOption({
  label, aria, selected, dashed, disabled, onClick, children,
}: {
  label: string
  aria?: string
  selected?: boolean
  dashed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role={dashed ? undefined : 'radio'}
      aria-checked={dashed ? undefined : !!selected}
      aria-label={aria ?? label}
      className={`scn-cover ${selected ? 'on' : ''} ${dashed ? 'dashed' : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="scn-cover-box">
        {children}
        <AnimatePresence>
          {selected && (
            <motion.span className="scn-cover-check" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring.pop}>
              <Check size={12} strokeWidth={3.4} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      <span className="scn-cover-label">{label}</span>
    </button>
  )
}

/* ---------------------------------------------------------------------------------------------- dock */

function Reading({ progress, label, mode, onCancel }: { progress: number; label: string; mode: ImageReadMode; onCancel: () => void }) {
  return (
    <motion.div
      className="scn-reading"
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={spring.settle}
    >
      <div className="scn-reading-top">
        <LoaderCircle size={18} strokeWidth={2.6} className="scn-spin" />
        <span className="scn-reading-label">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring.settle}>
              {label}
            </motion.span>
          </AnimatePresence>
        </span>
        <button type="button" className="scn-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="scn-meter big">
        <motion.i initial={{ scaleX: 0 }} animate={{ scaleX: Math.max(0.03, Math.min(1, progress)) }} transition={spring.settle} />
      </div>
      <p className="scn-reading-sub faint">{mode === 'ai' ? 'Claude reads the pages together, in order' : 'Reading on your phone, no internet needed'}</p>
    </motion.div>
  )
}

function Done() {
  return (
    <motion.div className="scn-done" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.settle}>
      <motion.span className="scn-done-check" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={spring.pop}>
        <Check size={18} strokeWidth={3.2} />
      </motion.span>
      <span>Got it. Opening the recipe…</span>
    </motion.div>
  )
}

const ERROR_TITLES: Record<ImageReadErrorKind, string> = {
  empty: 'Add a page first',
  toomany: 'Too many pages',
  nokey: 'Add a key to read photos',
  unreadable: 'Couldn’t read much there',
  norecipe: 'No recipe found',
  nofile: 'Gallery photos need AI',
  cancelled: 'Cancelled',
  failed: 'That didn’t work',
}

function ErrorCard({
  phase, canScan, onRetry, onDismiss, onSettings, onScan, onEditText, onWrite,
}: {
  phase: Extract<Phase, { s: 'error' }>
  canScan: boolean
  onRetry: () => void
  onDismiss: () => void
  onSettings: () => void
  onScan: () => void
  onEditText: (text: string) => void
  onWrite: () => void
}) {
  const { kind, message, text } = phase
  const primary: { label: string; icon: ReactNode; run: () => void } =
    kind === 'nokey'
      ? { label: 'Open Settings', icon: <KeyRound size={18} strokeWidth={2.4} />, run: onSettings }
      : kind === 'nofile' && canScan
        ? { label: 'Scan pages', icon: <ScanLine size={18} strokeWidth={2.4} />, run: onScan }
        : kind === 'norecipe' && text
          ? { label: 'Edit the text we read', icon: <TextQuote size={18} strokeWidth={2.4} />, run: () => onEditText(text) }
          : { label: 'Try again', icon: <ScanText size={18} strokeWidth={2.4} />, run: onRetry }
  return (
    <motion.div
      className="scn-error"
      role="alert"
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6 }}
      transition={spring.settle}
    >
      <div className="scn-error-head">
        <span className="scn-error-icon">
          <TriangleAlert size={19} strokeWidth={2.4} />
        </span>
        <h3 className="display">{ERROR_TITLES[kind]}</h3>
        <button type="button" className="icon-btn scn-error-x" aria-label="Dismiss" onClick={onDismiss}>
          <X size={18} strokeWidth={2.6} />
        </button>
      </div>
      <p className="scn-error-msg">{message}</p>
      <div className="scn-error-actions">
        <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.97 }} onClick={primary.run}>
          {primary.icon} {primary.label}
        </motion.button>
        <div className="scn-error-row">
          {kind === 'unreadable' && text && (
            <button type="button" className="btn btn-soft" onClick={() => onEditText(text)}>
              <TextQuote size={17} strokeWidth={2.4} /> Edit the text
            </button>
          )}
          {kind === 'nofile' && (
            <button type="button" className="btn btn-soft" onClick={onSettings}>
              <KeyRound size={17} strokeWidth={2.4} /> Add a key
            </button>
          )}
          <button type="button" className="btn btn-soft" onClick={onWrite}>
            <PenLine size={17} strokeWidth={2.4} /> Write it up myself
          </button>
        </div>
      </div>
    </motion.div>
  )
}

/* -------------------------------------------------------------------------------------------- viewer */

function Viewer({
  pages, start, urls, cover, locked, onClose, onMove, onRemove, onCover,
}: {
  pages: Page[]
  start: number
  urls: ImageUrls
  cover: Cover
  locked: boolean
  onClose: () => void
  onMove: (from: number, to: number) => void
  onRemove: (id: string) => void
  onCover: (id: string) => void
}) {
  useBackHandler(true, onClose)
  const track = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(start)
  /** the page to keep in view after the order changes (a move, a delete) */
  const follow = useRef<string | null>(pages[start]?.id ?? null)
  const index = Math.max(0, Math.min(current, pages.length - 1))
  const page = pages[index]

  // Keep the same page in view when the list changes under it.
  useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    const i = follow.current ? pages.findIndex((p) => p.id === follow.current) : -1
    const target = i >= 0 ? i : Math.min(index, pages.length - 1)
    if (target !== current) setCurrent(target)
    el.scrollTo({ left: target * el.clientWidth, behavior: 'instant' })
  }, [pages]) // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = () => {
    const el = track.current
    if (!el || !el.clientWidth) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i < 0 || i >= pages.length) return
    if (pages[i].id !== follow.current) {
      follow.current = pages[i].id
      buzz('selection')
    }
    if (i !== current) setCurrent(i)
  }

  const go = (to: number) => {
    const el = track.current
    if (!el) return
    el.scrollTo({ left: to * el.clientWidth, behavior: 'smooth' })
  }

  if (!page) return null
  const isCover = cover === page.id
  return (
    <motion.div className="scn-viewer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
      <div className="scn-viewer-top">
        <button type="button" className="icon-btn glass" aria-label="Close" onClick={onClose}>
          <X size={22} strokeWidth={2.4} />
        </button>
        <span className="scn-viewer-count">
          Page {index + 1} of {pages.length}
        </span>
        <span style={{ width: 44 }} />
      </div>

      <div ref={track} className="scn-viewer-track scroll-x" data-no-swipe onScroll={onScroll}>
        {pages.map((p, i) => (
          <div key={p.id} className="scn-viewer-slide">
            <motion.img
              src={urls.fullUrl(p.blob)}
              alt={`Page ${i + 1}`}
              draggable={false}
              initial={i === start ? { scale: 0.92, opacity: 0 } : false}
              animate={{ scale: 1, opacity: 1 }}
              transition={spring.settle}
            />
          </div>
        ))}
      </div>

      {pages.length > 1 && (
        <>
          <button type="button" className="icon-btn glass scn-viewer-nav prev" aria-label="Previous page" disabled={index === 0} onClick={() => go(index - 1)}>
            <ChevronLeft size={22} strokeWidth={2.4} />
          </button>
          <button type="button" className="icon-btn glass scn-viewer-nav next" aria-label="Next page" disabled={index === pages.length - 1} onClick={() => go(index + 1)}>
            <ChevronRight size={22} strokeWidth={2.4} />
          </button>
        </>
      )}

      <div className="scn-viewer-actions">
        <ViewerAction
          label="Earlier"
          icon={<ChevronLeft size={20} strokeWidth={2.4} />}
          disabled={locked || index === 0}
          onClick={() => {
            follow.current = page.id
            onMove(index, index - 1)
          }}
        />
        <ViewerAction
          label={isCover ? 'Recipe photo' : 'Use as photo'}
          on={isCover}
          icon={<Star size={19} strokeWidth={2.4} fill={isCover ? 'currentColor' : 'none'} />}
          disabled={locked}
          onClick={() => onCover(page.id)}
        />
        <ViewerAction
          label="Remove"
          danger
          icon={<Trash2 size={19} strokeWidth={2.4} />}
          disabled={locked}
          onClick={() => {
            follow.current = pages[index + 1]?.id ?? pages[index - 1]?.id ?? null
            onRemove(page.id)
          }}
        />
        <ViewerAction
          label="Later"
          icon={<ChevronRight size={20} strokeWidth={2.4} />}
          disabled={locked || index === pages.length - 1}
          onClick={() => {
            follow.current = page.id
            onMove(index, index + 1)
          }}
        />
      </div>
    </motion.div>
  )
}

function ViewerAction({ label, icon, onClick, disabled, on, danger }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; on?: boolean; danger?: boolean }) {
  return (
    <button type="button" className={`scn-va ${on ? 'on' : ''} ${danger ? 'danger' : ''}`} disabled={disabled} onClick={onClick}>
      <span className="scn-va-icon">{icon}</span>
      <span className="scn-va-label">{label}</span>
    </button>
  )
}

function MenuChoice({ icon, title, sub, onClick, danger }: { icon: ReactNode; title: string; sub?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      className={`menu-item scn-menu-item ${danger ? 'danger' : ''}`}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <span className="menu-icon">{icon}</span>
      <span className="scn-menu-text">
        <b>{title}</b>
        {sub && <span className="faint">{sub}</span>}
      </span>
    </button>
  )
}
