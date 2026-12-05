// YouTube's official embedded player, driven by its IFrame Player API, on youtube-nocookie.com.
//
// The app makes the <iframe> itself (so its attributes are right from the first request) and hands it to YT.Player
// for play/pause/seek/speed. Since July 2025 YouTube refuses embeds that don't say who is embedding them (error 153;
// 152 is a related player configuration error): the request must carry an HTTP Referer. So:
//   referrerpolicy="strict-origin-when-cross-origin"  sends our origin as the Referer (never "no-referrer")
//   origin=<location.origin>                           the IFrame API's own check of who is talking to the player
//   widget_referrer=<location.href>                    the embedding page, for YouTube's own records
// In the Android app the page is https://localhost (Capacitor's androidScheme https), a real https origin, so a
// Referer goes out. When YouTube still refuses (or the player never loads), the app shows its own "This video can't
// play here" card with "Open in YouTube". Nothing here downloads or extracts the stream, and nothing covers the
// player: our controls sit outside it.

/** The bits of the IFrame API the app uses. */
export interface YTPlayer {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  setPlaybackRate(rate: number): void
  getPlaybackRate(): number
  getAvailablePlaybackRates(): number[]
  destroy(): void
}

interface YTNamespace {
  Player: new (el: HTMLElement | string, opts: Record<string, unknown>) => YTPlayer
  PlayerState: { UNSTARTED: -1; ENDED: 0; PLAYING: 1; PAUSED: 2; BUFFERING: 3; CUED: 5 }
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

export const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const

const API_SRC = 'https://www.youtube.com/iframe_api'
export const EMBED_HOST = 'https://www.youtube-nocookie.com'

let loading: Promise<YTNamespace> | null = null

/** Loads the IFrame Player API once. Rejects after `timeout` ms (offline, blocked), and can be tried again. */
export function loadYouTubeApi(timeout = 12_000): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  loading ??= new Promise<YTNamespace>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady
    const timer = window.setTimeout(() => {
      loading = null
      reject(new Error('player API timed out'))
    }, timeout)
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      window.clearTimeout(timer)
      if (window.YT?.Player) resolve(window.YT)
      else {
        loading = null
        reject(new Error('player API missing'))
      }
    }
    if (!document.querySelector(`script[src="${API_SRC}"]`)) {
      const s = document.createElement('script')
      s.src = API_SRC
      s.async = true
      s.onerror = () => {
        window.clearTimeout(timer)
        s.remove()
        loading = null
        reject(new Error('player API failed to load'))
      }
      document.head.appendChild(s)
    }
  })
  return loading
}

/** The embed address for a video, with everything the API and YouTube's identification rules need. */
export function embedUrl(id: string, opts: { start?: number; autoplay?: boolean } = {}): string {
  const origin = typeof location !== 'undefined' ? location.origin : ''
  const p = new URLSearchParams({
    enablejsapi: '1',
    playsinline: '1',
    rel: '0',
    iv_load_policy: '3',
    controls: '1',
    fs: '1',
    autoplay: opts.autoplay === false ? '0' : '1',
  })
  if (origin && /^https?:/.test(origin)) {
    p.set('origin', origin)
    p.set('widget_referrer', location.href.split('#')[0])
  }
  if (opts.start && opts.start > 1) p.set('start', String(Math.floor(opts.start)))
  return `${EMBED_HOST}/embed/${id}?${p}`
}

/** The <iframe> for a video, built with the right attributes before it starts loading. */
export function makeEmbedFrame(id: string, title: string, opts: { start?: number; autoplay?: boolean } = {}): HTMLIFrameElement {
  const f = document.createElement('iframe')
  f.referrerPolicy = 'strict-origin-when-cross-origin'
  f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
  f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen; web-share'
  f.allowFullscreen = true
  f.title = `YouTube video player: ${title}`
  f.src = embedUrl(id, opts)
  return f
}

export type PlayerFailure = 'unavailable' | 'embed' | 'config' | 'load'

/**
 * What an onError code means for the viewer:
 *   2 bad id, 5 HTML5 player error, 100 removed or private      -> unavailable
 *   101, 150 the owner doesn't allow embedding                    -> embed
 *   152, 153 player configuration / missing Referer (see above)   -> config
 */
export function failureOf(code: number): PlayerFailure {
  if (code === 101 || code === 150) return 'embed'
  if (code === 152 || code === 153 || (code > 150 && code < 160)) return 'config'
  return 'unavailable'
}

export const FAILURE_TEXT: Record<PlayerFailure, string> = {
  unavailable: 'This video isn’t available any more, or it’s private.',
  embed: 'Its owner only lets it play on YouTube.',
  config: 'YouTube wouldn’t start the player inside the app this time.',
  load: 'The YouTube player didn’t load. Check your connection.',
}
