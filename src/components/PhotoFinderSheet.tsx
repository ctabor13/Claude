// "Find a photo": a gallery of pictures of the dish from the web (lib/photoSearch), best first. Tap one to see it large,
// "Use this photo", frame it, done: it flies into the recipe's hero. Loaded on first use (PhotoFinder.tsx is the door).
//
// Thumbnails appear as they load: shimmering tiles first, each picture fading in when it arrives, each new batch in a
// short cascade of its own. A picture that doesn't load, or turns out tiny or oddly shaped, leaves quietly and the
// grid closes the gap (FLIP). "More" asks the sources for their next page. The first tile is the phone's own photos.
import { ImagePlus, RotateCcw, Search, Smartphone } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Sheet } from './Sheet'
import { PhotoStage, type StageSource } from './PhotoCropper'
import type { PhotoFinderProps } from './PhotoFinder'
import { buzz } from '../lib/haptics'
import { useImageUrl } from '../lib/images'
import { useReduceMotion } from '../lib/motionPref'
import { MIN_SIDE, photoQuery, searchPhotos, type PhotoCandidate, type PhotoSearch, type PhotoUpdate, type Size } from '../lib/photoSearch'
import './PhotoFinderSheet.css'

interface Stage {
  id: number
  source: StageSource
  from?: () => HTMLElement | null
  startCrop?: boolean
  adjust?: boolean
  /** the tile it came from */
  key?: string
  /** an object URL to free when it closes (a photo from the phone) */
  revoke?: string
  /** chosen and flying home: closing the gallery mustn't take it along */
  landing?: boolean
}

/** One search's answer as shown, with each picture's place in the batch it arrived with (for the entrance cascade). */
interface Shown {
  update: PhotoUpdate
  order: Map<string, number>
}

/** Tiles the first screenful shimmers with before anything arrives (with the phone's photos tile, a full 3 rows). */
const GHOSTS = 8
/** Tiles that reflow by more than this many pixels slide (FLIP); smaller moves just happen. */
const FLIP_MIN = 2

let stageIds = 0

export default function PhotoFinderSheet({ open, mode, recipe, target, onPick, onClose }: PhotoFinderProps) {
  const reduce = useReduceMotion()
  const finding = open && mode === 'find'
  const initialQuery = photoQuery({ title: recipe.title, cuisine: recipe.cuisine })
  const [text, setText] = useState(initialQuery)
  const [shown, setShown] = useState<Shown | null>(null)
  const [gone, setGone] = useState<Set<string>>(() => new Set())
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set())
  const [stage, setStage] = useState<Stage | null>(null)
  const [paging, setPaging] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const search = useRef<PhotoSearch | null>(null)
  const searchedFor = useRef<string | null>(null)
  const lastInitial = useRef(initialQuery)
  /** measured thumbnail sizes, for the stage to start from */
  const sizes = useRef(new Map<string, Size>())
  const grid = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const onUpdate = useCallback((u: PhotoUpdate) => {
    setShown((prev) => {
      // Each arriving batch (the first screenful, a late source, More) cascades from its own first tile.
      const order = new Map(prev?.order)
      let n = 0
      for (const c of u.items) if (!order.has(c.key)) order.set(c.key, n++)
      return { update: u, order }
    })
  }, [])

  const run = useCallback(
    (query: string) => {
      search.current?.cancel()
      searchedFor.current = query
      setGone(new Set())
      setLeaving(new Set())
      setShown(null)
      search.current = searchPhotos({ title: recipe.title, cuisine: recipe.cuisine, sourceUrl: recipe.sourceUrl, text: query }, onUpdate)
    },
    [recipe.title, recipe.cuisine, recipe.sourceUrl, onUpdate],
  )

  // Opening the finder searches: the first time, and again when the recipe's title changed since (the editor).
  useEffect(() => {
    if (!finding) return
    if (searchedFor.current === null || initialQuery !== lastInitial.current) {
      lastInitial.current = initialQuery
      setText(initialQuery)
      run(initialQuery)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding])
  useEffect(
    () => () => {
      search.current?.cancel()
      searchedFor.current = null
    },
    [],
  )

  // Adjust: the recipe's own photo goes straight to framing, growing out of the hero.
  const current = useImageUrl(mode === 'adjust' ? recipe.image : null)
  if (open && mode === 'adjust' && current && !stage && !adjusting) {
    setAdjusting(true)
    setStage({ id: ++stageIds, source: { thumb: current, urls: [current] }, from: target, startCrop: true, adjust: true })
  }
  // Closed from outside (Android back on the gallery): a stage still looking or framing goes too.
  if (!open && stage && !stage.landing && !stage.adjust) setStage(null)

  const items = useMemo(() => (shown?.update.items ?? []).filter((c) => !gone.has(c.key)), [shown, gone])

  /* ------------------------------------------------------------ FLIP on removal */

  const before = useRef<Map<string, DOMRect> | null>(null)
  const snapshot = () => {
    if (reduce || !grid.current) return
    const m = new Map<string, DOMRect>()
    for (const el of grid.current.querySelectorAll<HTMLElement>('[data-key]')) m.set(el.dataset.key!, el.getBoundingClientRect())
    before.current = m
  }
  useLayoutEffect(() => {
    const prev = before.current
    before.current = null
    if (!prev || !grid.current) return
    for (const el of grid.current.querySelectorAll<HTMLElement>('[data-key]')) {
      const a = prev.get(el.dataset.key!)
      if (!a) continue
      const b = el.getBoundingClientRect()
      const dx = a.left - b.left
      const dy = a.top - b.top
      if (Math.abs(dx) < FLIP_MIN && Math.abs(dy) < FLIP_MIN) continue
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
  }, [gone])

  /** A picture that won't do leaves: a quick fade, then the grid closes up. */
  const drop = useCallback(
    (key: string) => {
      if (reduce) {
        setGone((g) => new Set(g).add(key))
        return
      }
      setLeaving((l) => new Set(l).add(key))
      window.setTimeout(() => {
        snapshot()
        setGone((g) => new Set(g).add(key))
      }, 200)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reduce],
  )

  /* ------------------------------------------------------------ opening a picture */

  /** A tile's picture, while it is in the sheet's view (one scrolled away can't be flown back to). */
  const tile = (key: string) => () => {
    const el = grid.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"] .pf-thumb`)
    const body = grid.current?.closest('.sheet-body')?.getBoundingClientRect()
    const r = el?.getBoundingClientRect()
    if (!el || !r || !body || r.bottom < body.top || r.top > body.bottom) return null
    return el
  }

  const openPhoto = (c: PhotoCandidate) => {
    buzz('light')
    setStage({
      id: ++stageIds,
      key: c.key,
      source: {
        thumb: c.thumb,
        thumbSize: sizes.current.get(c.key),
        size: c.width && c.height ? { w: c.width, h: c.height } : undefined,
        urls: [c.url, ...(c.alt ?? []), c.thumb],
        site: c.site,
        title: c.title,
        credit: c.credit,
      },
      from: tile(c.key),
    })
  }

  const pickFile = (file?: File) => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setStage({ id: ++stageIds, key: 'device', source: { thumb: url, urls: [url], site: 'Your photo' }, from: tile('device'), startCrop: true, revoke: url })
  }

  const closeStage = (s: Stage) => {
    if (s.revoke) URL.revokeObjectURL(s.revoke)
    setStage((cur) => (cur?.id === s.id ? null : cur))
    if (s.adjust) {
      setAdjusting(false)
      onClose()
    }
  }

  const more = () => {
    if (!search.current || paging) return
    buzz('light')
    setPaging(true)
    void search.current.more().finally(() => setPaging(false))
  }

  /* ------------------------------------------------------------ render */

  const result = shown?.update
  const loading = !result || result.loading
  const empty = !loading && items.length === 0
  const lifted = stage && !stage.adjust ? stage.key : undefined

  return (
    <>
      <Sheet open={finding} onClose={onClose} title="Find a photo" size="full" className="pf-sheet">
        <form
          className="pf-search field"
          onSubmit={(e) => {
            e.preventDefault()
            const q = text.trim()
            ;(document.activeElement as HTMLElement | null)?.blur?.()
            if (q && q !== searchedFor.current) {
              buzz('light')
              run(q)
            }
          }}
        >
          <Search size={19} strokeWidth={2.4} />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="What’s the dish?"
            enterKeyHint="search"
            autoCapitalize="sentences"
            aria-label="Search for photos"
          />
        </form>

        {result && !empty && (
          <p className="pf-count" aria-live="polite">
            {loading ? `Looking… ${items.length ? `${items.length} so far` : ''}` : `${items.length} ${items.length === 1 ? 'photo' : 'photos'}`}
            {gone.size ? ` · ${gone.size} couldn’t load` : ''}
          </p>
        )}
        {result?.limited && !empty && (
          <p className="pf-note">
            <Smartphone size={16} strokeWidth={2.3} />
            <span>In the browser, photos come from open photo libraries and a few recipe sites. The Android app searches the whole web.</span>
          </p>
        )}

        {empty ? (
          <Empty result={result} onRetry={() => run(text.trim() || initialQuery)} onDevice={() => fileInput.current?.click()} />
        ) : (
          <div className="pf-grid" ref={grid}>
            <button
              type="button"
              className="pf-tile pf-device"
              data-key="device"
              data-lifted={lifted === 'device' ? '' : undefined}
              onClick={() => {
                buzz('light')
                fileInput.current?.click()
              }}
            >
              <span className="pf-thumb">
                <span className="pf-device-in">
                  <ImagePlus size={26} strokeWidth={2} />
                  <b>Your photos</b>
                </span>
              </span>
              <span className="pf-site">Camera or gallery</span>
            </button>
            {items.map((c) => (
              <Tile
                key={c.key}
                c={c}
                i={shown?.order.get(c.key) ?? 0}
                leaving={leaving.has(c.key)}
                lifted={lifted === c.key}
                onOpen={openPhoto}
                onBad={drop}
                onSize={(s) => sizes.current.set(c.key, s)}
              />
            ))}
            {(loading || paging) &&
              Array.from({ length: items.length ? (paging ? 4 : 2) : GHOSTS - 1 }, (_, i) => (
                <div key={`ghost-${i}`} className="pf-tile pf-ghost" style={{ '--i': i } as CSSProperties} aria-hidden>
                  <span className="pf-thumb" />
                  <span className="pf-site" />
                </div>
              ))}
          </div>
        )}

        {!empty && result?.more && !paging && (
          <button type="button" className="btn btn-soft btn-block pf-more" onClick={more}>
            More photos
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pickFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </Sheet>

      {stage && (
        <PhotoStage
          key={stage.id}
          source={stage.source}
          from={stage.from}
          startCrop={stage.startCrop}
          adjust={stage.adjust}
          target={target}
          onBroken={() => {
            if (stage.key && stage.key !== 'device') drop(stage.key)
          }}
          onLaunch={() => {
            setStage((cur) => (cur?.id === stage.id ? { ...cur, landing: true } : cur))
            if (!stage.adjust) onClose()
          }}
          onPicked={onPick}
          onClosed={() => closeStage(stage)}
        />
      )}
    </>
  )
}

function Tile({
  c, i, leaving, lifted, onOpen, onBad, onSize,
}: {
  c: PhotoCandidate
  i: number
  leaving: boolean
  lifted: boolean
  onOpen: (c: PhotoCandidate) => void
  onBad: (key: string) => void
  onSize: (s: Size) => void
}) {
  const [ready, setReady] = useState(false)
  const judged = useRef(false)
  const loaded = (img: HTMLImageElement) => {
    // once: onLoad and the ref (for a picture already in the cache) can both report it
    if (judged.current) return
    judged.current = true
    const w = img.naturalWidth
    const h = img.naturalHeight
    const r = w / h
    // A thumbnail keeps the picture's shape; one that is the picture itself also tells its size.
    const tiny = c.thumb === c.url && !c.width && Math.min(w, h) < MIN_SIDE * 0.9
    if (!w || !h || r < 0.5 || r > 2.3 || tiny) return onBad(c.key)
    onSize({ w, h })
    setReady(true)
  }
  return (
    <button
      type="button"
      className="pf-tile"
      data-key={c.key}
      data-leaving={leaving ? '' : undefined}
      data-lifted={lifted ? '' : undefined}
      style={{ '--i': Math.min(i, 14) } as CSSProperties}
      onClick={() => {
        if (ready) onOpen(c)
      }}
      aria-label={c.title ? `${c.title}, from ${c.site}` : `Photo from ${c.site}`}
    >
      <span className="pf-thumb" data-ready={ready ? '' : undefined}>
        <img
          src={c.thumb}
          alt=""
          draggable={false}
          decoding="async"
          loading={i < 12 ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          onLoad={(e) => loaded(e.currentTarget)}
          onError={() => onBad(c.key)}
          ref={(el) => {
            if (el?.complete && el.naturalWidth) loaded(el)
          }}
        />
      </span>
      <span className="pf-site">{c.site}</span>
    </button>
  )
}

function Empty({ result, onRetry, onDevice }: { result?: PhotoUpdate; onRetry: () => void; onDevice: () => void }) {
  if (!result?.query) {
    return (
      <div className="empty pf-empty">
        <h3>What’s the dish?</h3>
        <p>Type its name above and we’ll look for photos of it.</p>
      </div>
    )
  }
  if (result.failed && result.limited) {
    return (
      <div className="empty pf-empty">
        <div className="art pf-empty-art">
          <Smartphone size={30} strokeWidth={2} />
        </div>
        <h3>Photo search works in the Android app</h3>
        <p>Browsers keep most sites from being searched from here. Open Igloo Eats on your Android phone to find photos from across the web, or use one of yours.</p>
        <button type="button" className="btn btn-soft" onClick={onDevice}>
          <ImagePlus size={18} /> Choose a photo
        </button>
      </div>
    )
  }
  if (result.failed) {
    return (
      <div className="empty pf-empty">
        <h3>Couldn’t reach the web</h3>
        <p>Check your connection and try again.</p>
        <button type="button" className="btn btn-soft" onClick={onRetry}>
          <RotateCcw size={18} /> Try again
        </button>
      </div>
    )
  }
  return (
    <div className="empty pf-empty">
      <h3>No photos found</h3>
      <p>
        {result.limited
          ? 'Only a few places can be searched from the browser. Try other words, or the Android app, which searches the whole web.'
          : 'Try fewer words, or the dish’s best-known name.'}
      </p>
    </div>
  )
}
