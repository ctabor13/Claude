// One photo search: every source at once, the first screenful shown when the quick ones have answered, later finds
// added after it, and "More" asking the sources that page for their next page.
//
//   source         where it works                               first page         More
//   recipe page    the app; the web only if the site allows it    its photos         -
//   Bing           the app (or the web through a CORS proxy)      35 pictures        the next 35
//   DuckDuckGo     the same, when Bing gives nothing usable       up to 100          the next 100
//   recipe sites   the app, and the web for sites allowing it     Discover's search  -
//   Commons,       the web (they allow cross-origin requests);    24 + 20            next pages
//   Openverse      in the app only when the web search failed
//
// Every source fails on its own: one that is blocked, slow or offline just adds nothing. Never rejects.
import type { DiscoverResult } from '../discover/types'
import { withTimeout } from '../discover/search'
import type { PhotoCandidate, PhotoQuery, PhotoSourceId } from './types'
import { appendFound, cleanTitle, photoQuery, prepare, queryWords, rankAll } from './rank'
import { pagePhotos } from './page'
import { bingUrl, parseBing } from './bing'
import { DDG_HEADERS, ddgImagesUrl, ddgTokenUrl, parseDdg, readVqd } from './duckduckgo'
import { commonsUrl, openverseUrl, parseCommons, parseOpenverse } from './libraries'
import { discoverPhotos } from './recipeSites'

export interface FetchTextOptions {
  headers?: Record<string, string>
  desktop?: boolean
}

export interface PhotoSearchDeps {
  /** GET as text: lib/platform's fetchText in the app (native HTTP, no CORS), a fake in tests */
  fetchText: (url: string, opts?: FetchTextOptions) => Promise<string>
  /** running as the Android app: every source can be asked */
  native: boolean
  /** a web browser with a CORS proxy set in Settings: the web search can be asked through it */
  proxied?: boolean
  /** Discover's search across recipe sites; `onPartial` gets the results so far as sites answer */
  recipeSites?: (query: string, onPartial: (results: DiscoverResult[]) => void) => Promise<DiscoverResult[]>
  /** per request (default 10 s) */
  timeoutMs?: number
  /** how long the first screenful waits for the quick sources before showing what has come (default 1.6 s) */
  firstWaitMs?: number
}

export interface PhotoUpdate {
  query: string
  items: PhotoCandidate[]
  /** sources still working (the first page, or a "More") */
  loading: boolean
  /** another page can be asked for */
  more: boolean
  /** a web browser without a CORS proxy: only the sources that allow cross-origin requests */
  limited: boolean
  /** every source failed (offline, all blocked) and nothing was found */
  failed: boolean
}

/** fewer usable pictures than this from the web search means it didn't work: try the next source */
const ENOUGH = 8

interface Pager {
  id: PhotoSourceId
  /** next page to ask for */
  page: number
  /** offset-paged sources (Commons) say where the next page starts */
  offset?: number
  done: boolean
  /** 1: the web search; 2: the open libraries (in the app, only once the web search ran out) */
  tier: 1 | 2
}

export class PhotoSearch {
  readonly query: string
  /** recipe sites search their own posts' words: the dish without the cuisine in front */
  private readonly siteQuery: string
  private readonly q: PhotoQuery
  private readonly deps: PhotoSearchDeps
  private readonly words: string[]
  private readonly onUpdate: (u: PhotoUpdate) => void
  private items: PhotoCandidate[] = []
  private pagers: Pager[] = []
  private pending = 0
  private answered = 0
  private released = false
  private held: Map<string, PhotoCandidate[]> = new Map()
  private stopped = false
  private vqd: string | null = null

  constructor(q: PhotoQuery, deps: PhotoSearchDeps, onUpdate: (u: PhotoUpdate) => void) {
    this.q = q
    this.deps = deps
    this.onUpdate = onUpdate
    this.query = photoQuery(q)
    this.siteQuery = q.text?.trim() || cleanTitle(q.title || '') || this.query
    this.words = queryWords(this.query)
  }

  get limited(): boolean {
    return !this.deps.native && !this.deps.proxied
  }

  /** The first page from every source. Updates arrive through onUpdate; resolves when every source is done. */
  async start(): Promise<void> {
    if (!this.query) {
      this.emit(false)
      return
    }
    const webSearch = this.deps.native || !!this.deps.proxied
    const quick: Promise<unknown>[] = []
    const all: Promise<unknown>[] = []
    const track = <T,>(p: Promise<T>, isQuick: boolean) => {
      all.push(p)
      if (isQuick) quick.push(p)
      return p
    }
    this.pending++ // the start itself, so `loading` stays on until every task has been counted

    const page = this.q.sourceUrl && /^https?:\/\//i.test(this.q.sourceUrl) ? this.q.sourceUrl : null
    if (page) track(this.task('recipe', async () => pagePhotos(await this.get(page), page)), true)

    if (webSearch) {
      track(
        this.task('web', async () => {
          // Bing, then DuckDuckGo when Bing gave nothing usable, then the open libraries. Throws only if none answered.
          let answered = false
          const ask = async (p: Pager): Promise<PhotoCandidate[]> => {
            try {
              const photos = await this.pageOf(p)
              answered = true
              return photos
            } catch {
              return []
            }
          }
          const found = await ask(this.pager('bing', 1))
          if (prepare(found, this.words).length >= ENOUGH) return found
          this.pager('bing', 1).done = true
          found.push(...(await ask(this.pager('duckduckgo', 1))))
          if (prepare(found, this.words).length >= ENOUGH) return found
          this.pager('duckduckgo', 1).done = true
          // Blocked, a captcha, changed pages: the open libraries instead.
          const libs = await Promise.all([ask(this.pager('commons', 1)), ask(this.pager('openverse', 1))])
          found.push(...libs.flat())
          if (!answered) throw new Error('no answer')
          return found
        }),
        true,
      )
    } else {
      track(this.task('commons', () => this.pageOf(this.pager('commons', 1))), true)
      track(this.task('openverse', () => this.pageOf(this.pager('openverse', 1))), true)
    }

    const sites = this.deps.recipeSites
    if (sites) {
      track(
        this.task('discover', async () =>
          discoverPhotos(await sites(this.siteQuery, (partial) => this.arrive('discover', discoverPhotos(partial)))),
        ),
        false,
      )
    }
    // In the app the open libraries wait for "More" (after the web search's pages), if they weren't needed already.
    if (webSearch) for (const id of ['commons', 'openverse'] as const) this.pager(id, 2)

    // The first screenful: when the quick sources are in, or after a moment with whatever has come.
    const wait = this.deps.firstWaitMs ?? 1600
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.allSettled(quick), new Promise((r) => (timer = setTimeout(r, wait)))])
    clearTimeout(timer)
    this.release()
    this.pending--
    await Promise.allSettled(all)
    this.release()
    this.emit()
  }

  /** The next page of the sources that page. Resolves when they have answered. */
  async more(): Promise<void> {
    if (this.stopped || this.pending > 0) return
    const open = this.pagers.filter((p) => !p.done)
    const tier = Math.min(...open.map((p) => p.tier))
    const next = open.filter((p) => p.tier === tier)
    if (!next.length) return this.emit()
    await Promise.allSettled(
      next.map((p) =>
        this.task(p.id, () => this.pageOf(p), (added) => {
          // Nothing new on this page (the same pictures again): this source has run out.
          if (!added) p.done = true
        }),
      ),
    )
    this.emit()
  }

  cancel() {
    this.stopped = true
  }

  /* ----------------------------------------------------------------- inside */

  private get(url: string, opts?: FetchTextOptions): Promise<string> {
    return withTimeout(Promise.resolve().then(() => this.deps.fetchText(url, opts)), this.deps.timeoutMs ?? 10_000)
  }

  /** A paging source, added the first time; asked for at a better tier, it moves up. */
  private pager(id: PhotoSourceId, tier: 1 | 2): Pager {
    let p = this.pagers.find((x) => x.id === id)
    if (!p) this.pagers.push((p = { id, page: 0, done: false, tier }))
    else if (tier < p.tier) p.tier = tier
    return p
  }

  /** One page from a paging source; marks it done when it has no more. */
  private async pageOf(p: Pager): Promise<PhotoCandidate[]> {
    const n = p.page++
    try {
      switch (p.id) {
        case 'bing': {
          const photos = parseBing(await this.get(bingUrl(this.query, n), { desktop: true }))
          if (photos.length < 10) p.done = true
          return photos
        }
        case 'duckduckgo': {
          if (!this.vqd) this.vqd = readVqd(await this.get(ddgTokenUrl(this.query), { desktop: true }))
          if (!this.vqd) throw new Error('no token')
          const { photos, more } = parseDdg(await this.get(ddgImagesUrl(this.query, this.vqd, n), { headers: DDG_HEADERS, desktop: true }))
          if (!more) p.done = true
          return photos
        }
        case 'commons': {
          const { photos, next } = parseCommons(await this.get(commonsUrl(this.query, p.offset ?? 0)))
          if (next === undefined) p.done = true
          else p.offset = next
          return photos
        }
        case 'openverse': {
          const { photos, more } = parseOpenverse(await this.get(openverseUrl(this.query, n + 1)))
          if (!more) p.done = true
          return photos
        }
        default:
          p.done = true
          return []
      }
    } catch (e) {
      p.done = true
      throw e
    }
  }

  /** Runs one source: its finds arrive when it answers; a failure adds nothing. */
  private async task(id: string, run: () => Promise<PhotoCandidate[]>, after?: (added: number) => void): Promise<void> {
    this.pending++
    this.emitSoon()
    try {
      const found = await run()
      this.answered++
      const added = this.arrive(id, found)
      after?.(added)
    } catch {
      after?.(0)
    } finally {
      this.pending--
      this.emitSoon()
    }
  }

  /**
   * A source's finds. Before the first screenful they are held; after it they go after what is on screen.
   * Returns how many new pictures were added.
   */
  private arrive(id: string, found: PhotoCandidate[]): number {
    if (this.stopped) return 0
    if (!this.released) {
      // Each source answers once before the first screenful (a partial answer is replaced by the next one).
      this.held.set(id, found)
      return found.length
    }
    const { items, added } = appendFound(this.items, prepare(found, this.words))
    this.items = items
    if (added) this.emitSoon()
    return added
  }

  private release() {
    if (this.released || this.stopped) return
    this.released = true
    this.items = rankAll([...this.held.values()].map((l) => prepare(l, this.words)))
    this.held.clear()
    this.emit()
  }

  private queued = false
  private emitSoon() {
    if (!this.released || this.queued || this.stopped) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      this.emit()
    })
  }

  private emit(loading = this.pending > 0) {
    if (this.stopped) return
    const more = !loading && this.pagers.some((p) => !p.done)
    this.onUpdate({
      query: this.query,
      items: this.items,
      loading,
      more,
      limited: this.limited,
      failed: !loading && !this.items.length && this.answered === 0 && !!this.query,
    })
  }
}
