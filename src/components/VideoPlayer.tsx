// The in-app video player: YouTube's own embedded player (IFrame Player API on youtube-nocookie.com, lib/videos/
// player.ts) in the app's glass, with our controls around it, never over it: play/pause, a progress bar you can
// drag with the video's chapters as markers, back and forward 10 seconds, speed, and "Open in YouTube".
//
// One player element moves between three places, so the video keeps playing:
//   full  a phone's full-screen view (grows out of the card that was tapped)
//   mini  a picture-in-picture card in a corner, at least 200px tall (YouTube's minimum), that you can drag to any
//         corner; it stays while you scroll the recipe or turn cook mode's pages
//   dock  the top of the help panel beside the recipe on a wide screen
// Each move is a FLIP of the video frame (transform only). With reduced motion it simply appears in place.
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react'
import { ChevronDown, ExternalLink, Maximize2, Pause, Play, RotateCcw, RotateCw, VideoOff, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Recipe } from '../types'
import { overlayRoot } from './Sheet'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { openExternal } from '../lib/platform'
import { closeVideo, openHelp, setPlayerMode, useHelp, type PlayerMode, type PlayingVideo } from '../lib/help/store'
import {
  clock, FAILURE_TEXT, failureOf, loadYouTubeApi, makeEmbedFrame, STATE, thumbUrl, videoDetails, watchUrl, type Chapter, type PlayerFailure,
  type YTPlayer,
} from '../lib/videos'

type Corner = 'br' | 'bl' | 'tr' | 'tl'
/** where the mini player was last left, for the session */
let lastCorner: Corner = 'br'
const RATES = [0.75, 1, 1.25, 1.5, 2]

export function VideoPlayer({ recipe, wide, where }: { recipe: Recipe; wide: boolean; where: 'recipe' | 'cook' }) {
  const video = useHelp((s) => s.video)
  const raw = useHelp((s) => s.mode)
  const panelOpen = useHelp((s) => s.open)
  // A wide screen has no full-screen view: the player sits in the panel beside the recipe, or in the corner.
  let mode: PlayerMode = wide ? (raw === 'full' ? 'dock' : raw) : raw === 'dock' ? 'full' : raw
  if (mode === 'dock' && !panelOpen) mode = 'mini'
  useBackHandler(!!video && mode === 'full', () => setPlayerMode('mini'))
  return createPortal(
    <AnimatePresence>{video && <Player key={video.key} video={video} mode={mode} recipe={recipe} where={where} />}</AnimatePresence>,
    overlayRoot(),
  )
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}
const rectOf = (el: Element | null | undefined): Rect | null => {
  const r = el?.getBoundingClientRect()
  return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
}

function Player({ video, mode, recipe, where }: { video: PlayingVideo & { key: number }; mode: PlayerMode; recipe: Recipe; where: 'recipe' | 'cook' }) {
  const reduce = useReduceMotion()
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const yt = useRef<YTPlayer | null>(null)
  const ready = useRef(false)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [failure, setFailure] = useState<PlayerFailure>('load')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(video.seconds ?? 0)
  const [rate, setRate] = useState(1)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [corner, setCorner] = useState<Corner>(lastCorner)

  /* ---------------------------------------------------------------- the embedded player */
  useEffect(() => {
    const el = host.current
    if (!el) return
    const iframe = makeEmbedFrame(video.id, video.title)
    el.appendChild(iframe)
    let alive = true
    const fail = (f: PlayerFailure) => {
      if (!alive) return
      setFailure(f)
      setPhase('failed')
      setPlaying(false)
      try {
        yt.current?.destroy()
      } catch {
        /* already gone */
      }
      yt.current = null
      iframe.remove()
    }
    // No answer from the player in time (offline, blocked): our own card, with "Open in YouTube".
    const timer = window.setTimeout(() => !ready.current && fail('load'), 15_000)
    loadYouTubeApi().then(
      (YT) => {
        if (!alive) return
        yt.current = new YT.Player(iframe, {
          events: {
            onReady: () => {
              if (!alive) return
              ready.current = true
              window.clearTimeout(timer)
              setPhase('ready')
              const d = yt.current?.getDuration()
              if (d) setDuration(d)
              try {
                yt.current?.playVideo()
              } catch {
                /* autoplay refused: YouTube's own play button shows */
              }
            },
            onStateChange: (e: { data: number }) => {
              if (!alive) return
              setPlaying(e.data === STATE.PLAYING || e.data === STATE.BUFFERING)
              const p = yt.current
              if (p) setTime(p.getCurrentTime() || 0)
            },
            onError: (e: { data: number }) => fail(failureOf(e.data)),
            onPlaybackRateChange: (e: { data: number }) => alive && setRate(e.data),
          },
        })
      },
      () => fail('load'),
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
      try {
        yt.current?.destroy()
      } catch {
        /* already gone */
      }
      yt.current = null
      iframe.remove()
    }
  }, [video.id, video.title])

  // Where it's up to, while it plays (a few times a second is plenty for a progress bar).
  useEffect(() => {
    if (!playing) return
    const t = window.setInterval(() => {
      const p = yt.current
      if (!p) return
      setTime(p.getCurrentTime() || 0)
      const d = p.getDuration()
      if (d) setDuration(d)
    }, 250)
    return () => window.clearInterval(t)
  }, [playing])

  // Chapters from the description (the watch page in the app, the Data API with a key).
  useEffect(() => {
    let alive = true
    void videoDetails(video.id).then((d) => {
      if (!alive || !d) return
      setChapters(d.chapters)
      if (d.seconds) setDuration((cur) => cur || d.seconds!)
    })
    return () => {
      alive = false
    }
  }, [video.id])

  /* ---------------------------------------------------------------- controls */
  const toggle = () => {
    const p = yt.current
    if (!p) return
    buzz('selection')
    if (playing) p.pauseVideo()
    else p.playVideo()
  }
  const seek = (t: number) => {
    const p = yt.current
    if (!p) return
    const to = Math.max(0, duration ? Math.min(duration - 0.5, t) : t)
    p.seekTo(to, true)
    setTime(to)
  }
  const skip = (d: number) => {
    buzz('selection')
    seek((yt.current?.getCurrentTime() ?? time) + d)
  }
  const cycleRate = () => {
    const p = yt.current
    if (!p) return
    buzz('selection')
    const avail = p.getAvailablePlaybackRates?.() ?? RATES
    const list = RATES.filter((r) => avail.includes(r))
    const next = list[(list.indexOf(rate) + 1) % list.length] ?? 1
    p.setPlaybackRate(next)
    setRate(next)
  }
  const openYouTube = () => {
    buzz('light')
    try {
      yt.current?.pauseVideo()
    } catch {
      /* not ready */
    }
    openExternal(watchUrl(video.id, time))
  }
  const another = () => {
    buzz('light')
    closeVideo()
    openHelp(recipe.id, { tab: 'watch' })
  }
  const close = () => {
    buzz('light')
    closeVideo()
  }

  /* ---------------------------------------------------------------- moving between places (FLIP) */
  const fx = useMotionValue(0)
  const fy = useMotionValue(0)
  const fsx = useMotionValue(1)
  const fsy = useMotionValue(1)
  const dx = useMotionValue(0)
  const dy = useMotionValue(0)

  const flip = (from: Rect | null, opts: { fade?: boolean } = {}) => {
    const el = frame.current
    const to = rectOf(el)
    if (!el || !from || !to || reduce) return
    fx.jump(from.x + from.w / 2 - (to.x + to.w / 2))
    fy.jump(from.y + from.h / 2 - (to.y + to.h / 2))
    fsx.jump(from.w / to.w)
    fsy.jump(from.h / to.h)
    el.style.willChange = 'transform'
    const runs = [animate(fx, 0, spring.morph), animate(fy, 0, spring.morph), animate(fsx, 1, spring.morph), animate(fsy, 1, spring.morph)]
    void Promise.all(runs).then(() => {
      if (frame.current) frame.current.style.willChange = ''
    })
    if (opts.fade) animate(el, { opacity: [0.4, 1] }, { duration: 0.25 })
  }

  // Grow out of the card (or the button) that was tapped.
  useLayoutEffect(() => {
    flip(video.from ?? null, { fade: !video.from })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Between full, mini and dock: measured as the store changes (the old layout still on screen) and after React
  // has laid out the new one.
  const shown = useRef(mode)
  const before = useRef<Rect | null>(null)
  useEffect(
    () =>
      useHelp.subscribe((s, prev) => {
        if (s.mode !== prev.mode || s.open !== prev.open) before.current ??= rectOf(frame.current)
      }),
    [],
  )
  // (after every commit: a store change that didn't move the player must not leave a stale measurement behind)
  useLayoutEffect(() => {
    const from = before.current
    before.current = null
    if (shown.current === mode) return
    shown.current = mode
    dx.jump(0)
    dy.jump(0)
    flip(from)
  })

  /* ---------------------------------------------------------------- dragging the mini player to a corner */
  const drag = useRef<{ id: number; sx: number; sy: number; on: boolean; t: number } | null>(null)
  const settleFrom = useRef<Rect | null>(null)
  const onDown = (e: RPointerEvent) => {
    if (mode !== 'mini' || (e.target as Element).closest('button, iframe, a')) return
    drag.current = { id: e.pointerId, sx: e.clientX - dx.get(), sy: e.clientY - dy.get(), on: false, t: performance.now() }
  }
  const onMove = (e: RPointerEvent) => {
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    const mx = e.clientX - g.sx
    const my = e.clientY - g.sy
    if (!g.on) {
      if (Math.hypot(mx, my) < 6) return
      g.on = true
      try {
        root.current?.setPointerCapture(e.pointerId)
      } catch {
        /* gone */
      }
    }
    dx.set(mx)
    dy.set(my)
  }
  const onUp = (e: RPointerEvent) => {
    const g = drag.current
    drag.current = null
    if (!g?.on || g.id !== e.pointerId) return
    const r = rectOf(root.current)
    const layer = overlayRoot().getBoundingClientRect()
    if (!r) return
    const cx = r.x + r.w / 2 - layer.left
    const cy = r.y + r.h / 2 - layer.top
    const next = `${cy < layer.height / 2 ? 't' : 'b'}${cx < layer.width / 2 ? 'l' : 'r'}` as Corner
    lastCorner = next
    settleFrom.current = r
    buzz('selection')
    if (next === corner) {
      animate(dx, 0, { ...spring.settle, velocity: 0 })
      animate(dy, 0, { ...spring.settle, velocity: 0 })
      settleFrom.current = null
    } else setCorner(next)
  }
  useLayoutEffect(() => {
    const from = settleFrom.current
    settleFrom.current = null
    if (!from) return
    // keep it where the finger left it, then let it glide into its new corner
    dx.jump(0)
    dy.jump(0)
    const base = rectOf(root.current)
    if (!base) return
    dx.jump(from.x - base.x)
    dy.jump(from.y - base.y)
    animate(dx, 0, spring.settle)
    animate(dy, 0, spring.settle)
  }, [corner, dx, dy])

  // Docked, the help panel's content starts below the player: tell it how tall the player is.
  useLayoutEffect(() => {
    const el = root.current
    if (mode !== 'dock' || !el) return
    const set = () => document.documentElement.style.setProperty('--vp-dock-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [mode])

  /* ---------------------------------------------------------------- layout */
  const chapterNow = useMemo(() => [...chapters].reverse().find((c) => c.at <= time + 0.5), [chapters, time])
  const failed = phase === 'failed'
  const loaded = phase === 'ready'

  return (
    <motion.div
      ref={root}
      className={`vp vp-${mode} ${mode === 'full' ? 'cook-theme' : ''}`}
      data-corner={mode === 'mini' ? corner : undefined}
      data-where={where}
      role={mode === 'full' ? 'dialog' : 'region'}
      aria-label={`Video: ${video.title}`}
      style={{ x: dx, y: dy }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: reduce ? 1 : 0.94, transition: { duration: 0.18 } }}
      transition={{ duration: 0.2 }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {mode === 'full' && (
        <header className="vp-top">
          <button type="button" className="icon-btn" aria-label="Keep watching in a small player" onClick={() => (buzz('light'), setPlayerMode('mini'))}>
            <ChevronDown size={26} strokeWidth={2.4} />
          </button>
          <div className="vp-top-text">
            <span className="kicker">Watch it made</span>
            <b>{recipe.title}</b>
          </div>
          <button type="button" className="icon-btn" aria-label="Close the video" onClick={close}>
            <X size={24} strokeWidth={2.4} />
          </button>
        </header>
      )}

      <motion.div ref={frame} className="vp-frame" style={{ x: fx, y: fy, scaleX: fsx, scaleY: fsy }}>
        <div ref={host} className="vp-host" />
        <AnimatePresence>
          {!loaded && !failed && (
            <motion.div key="poster" className="vp-poster" initial={false} exit={{ opacity: 0, transition: { duration: 0.3 } }}>
              <img src={thumbUrl(video.id, 'hq')} alt="" draggable={false} />
              <span className="vp-spinner" aria-label="Loading the video" />
            </motion.div>
          )}
        </AnimatePresence>
        {failed && (
          <div className="vp-fail" role="alert">
            <VideoOff size={mode === 'mini' ? 22 : 28} strokeWidth={2} />
            <b>This video can’t play here</b>
            <p>{FAILURE_TEXT[failure]}</p>
            <div className="vp-fail-actions">
              <button type="button" className="btn btn-primary" onClick={openYouTube}>
                <ExternalLink size={16} /> Open in YouTube
              </button>
              {!video.source && mode !== 'mini' && (
                <button type="button" className="btn btn-soft" onClick={another}>
                  Choose another
                </button>
              )}
            </div>
          </div>
        )}
      </motion.div>

      {mode === 'mini' ? (
        <div className="vp-strip">
          <button type="button" className="vp-strip-btn" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle} disabled={!loaded}>
            {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
          </button>
          <span className="vp-strip-title">{chapterNow?.title ?? video.title}</span>
          <button type="button" className="vp-strip-btn" aria-label="Bigger" onClick={() => (buzz('light'), setPlayerMode(window.innerWidth >= 900 ? 'dock' : 'full'))}>
            <Maximize2 size={17} strokeWidth={2.4} />
          </button>
          <button type="button" className="vp-strip-btn" aria-label="Close the video" onClick={close}>
            <X size={18} strokeWidth={2.4} />
          </button>
        </div>
      ) : (
        <div className="vp-body">
          <div className="vp-info">
            <div className="vp-info-text">
              <b className="vp-title">{video.title}</b>
              {video.channel && <span className="vp-channel">{video.channel} · YouTube</span>}
            </div>
            {mode === 'dock' && (
              <button type="button" className="icon-btn vp-close" aria-label="Close the video" onClick={close}>
                <X size={20} strokeWidth={2.4} />
              </button>
            )}
          </div>

          <Progress time={time} duration={duration} chapters={chapters} disabled={!loaded} onSeek={seek} />

          <div className="vp-controls">
            <button type="button" className="vp-ctl" aria-label="Back 10 seconds" onClick={() => skip(-10)} disabled={!loaded}>
              <RotateCcw size={22} strokeWidth={2.3} />
              <small>10</small>
            </button>
            <motion.button type="button" className="vp-play" aria-label={playing ? 'Pause' : 'Play'} whileTap={{ scale: 0.9 }} onClick={toggle} disabled={!loaded}>
              {playing ? <Pause size={30} fill="currentColor" strokeWidth={0} /> : <Play size={30} fill="currentColor" strokeWidth={0} />}
            </motion.button>
            <button type="button" className="vp-ctl" aria-label="Forward 10 seconds" onClick={() => skip(10)} disabled={!loaded}>
              <RotateCw size={22} strokeWidth={2.3} />
              <small>10</small>
            </button>
            <button type="button" className="vp-rate" aria-label={`Speed ${rate} times`} onClick={cycleRate} disabled={!loaded}>
              {rate}×
            </button>
          </div>

          {chapters.length > 0 && (
            <div className={`vp-chapters ${mode === 'dock' ? 'scroll-x' : ''}`}>
              {chapters.map((c) => (
                <button
                  key={c.at}
                  type="button"
                  className={`vp-chapter ${chapterNow === c ? 'on' : ''}`}
                  onClick={() => (buzz('selection'), seek(c.at))}
                  disabled={!loaded}
                >
                  <span className="vp-chapter-at">{clock(c.at)}</span>
                  <span className="vp-chapter-title">{c.title}</span>
                </button>
              ))}
            </div>
          )}

          <div className="vp-actions">
            <button type="button" className="btn btn-soft vp-yt" onClick={openYouTube}>
              <ExternalLink size={16} /> Open in YouTube
            </button>
          </div>
        </div>
      )}
    </motion.div>
  )
}

/** The progress bar: drag or tap to seek; chapters are ticks you can tap. */
function Progress({ time, duration, chapters, disabled, onSeek }: { time: number; duration: number; chapters: Chapter[]; disabled: boolean; onSeek: (t: number) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const [scrub, setScrub] = useState<number | null>(null)
  const at = scrub ?? time
  const p = duration ? Math.max(0, Math.min(1, at / duration)) : 0
  const timeAt = (x: number) => {
    const r = bar.current?.getBoundingClientRect()
    return r && duration ? Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration : 0
  }
  return (
    <div className="vp-progress">
      <div
        ref={bar}
        className={`vp-bar ${scrub != null ? 'scrubbing' : ''}`}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(at)}
        aria-valuetext={clock(at)}
        aria-disabled={disabled}
        data-no-swipe=""
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            e.stopPropagation()
            onSeek(time + (e.key === 'ArrowRight' ? 5 : -5))
          }
        }}
        onPointerDown={(e) => {
          if (disabled || !duration || (e.target as Element).closest('.vp-mark')) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setScrub(timeAt(e.clientX))
        }}
        onPointerMove={(e) => scrub != null && setScrub(timeAt(e.clientX))}
        onPointerUp={(e) => {
          if (scrub == null) return
          onSeek(timeAt(e.clientX))
          setScrub(null)
        }}
        onPointerCancel={() => setScrub(null)}
      >
        <div className="vp-track">
          <div className="vp-fill" style={{ transform: `scaleX(${p})` }} />
        </div>
        {duration > 0 &&
          chapters.map((c) =>
            c.at > 0 ? (
              <button
                key={c.at}
                type="button"
                className="vp-mark"
                style={{ left: `${(c.at / duration) * 100}%` }}
                aria-label={`Chapter at ${clock(c.at)}: ${c.title}`}
                onClick={() => {
                  buzz('selection')
                  onSeek(c.at)
                }}
              />
            ) : null,
          )}
        <div className="vp-knob" style={{ left: `${p * 100}%` }} />
      </div>
      <div className="vp-times">
        <span>{clock(at)}</span>
        <span>{duration ? clock(duration) : '--:--'}</span>
      </div>
    </div>
  )
}
