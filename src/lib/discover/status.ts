// How each source did in a search, for the "Where we look" list: found some, found none, blocked, too slow, or not
// reachable. Kept in memory for the last few searches only, so the owner can screenshot which sites work on a phone.

export type SourceState = 'pending' | 'found' | 'none' | 'blocked' | 'slow' | 'unreachable'
export type FailState = 'blocked' | 'slow' | 'unreachable'

export interface SourceStatus {
  /** the site's host, or "themealdb" */
  id: string
  name: string
  state: SourceState
  /** results it added to the list */
  count: number
  /** results it answered with that were left out (off-topic, roundups, another protein) */
  hidden: number
  /** what went wrong, briefly: "HTTP 403", "captcha page", "no answer in 8 s"; or a note on an answer */
  detail?: string
  /** how long it took, all its requests together */
  ms?: number
  /** requests sent: the search, a retry, the simpler searches */
  requests: number
}

/** A source's failure, with whether asking again differently (without `_fields`) might help. */
export class SourceError extends Error {
  readonly state: FailState
  readonly detail: string
  readonly retry: boolean
  constructor(state: FailState, detail: string, retry = false) {
    super(detail)
    this.name = 'SourceError'
    this.state = state
    this.detail = detail
    this.retry = retry
  }
}

/** Pages a firewall or bot check answers with instead of the API. */
const CHALLENGE = /captcha|cf-chl|challenge-platform|just a moment|attention required|cf-browser-verification|sucuri|wordfence|access denied|are you a robot|verify you are human|perimeterx|px-captcha|datadome|incapsula|ddos-guard|security check/i

/** An HTML answer where JSON was expected: a bot check, a login wall, or the site's normal page (API not routed). */
export function htmlAnswer(body: string): SourceError {
  return new SourceError('blocked', CHALLENGE.test(body.slice(0, 20_000)) ? 'captcha page' : 'web page, not results')
}

/** A WordPress REST error object ({ code, message, data: { status } }) as a failure. */
export function wpErrorAnswer(body: Record<string, unknown>): SourceError {
  const code = typeof body.code === 'string' ? body.code : ''
  const data = body.data
  const status = typeof data === 'object' && data !== null ? Number((data as { status?: unknown }).status) : NaN
  if ([401, 403, 407, 429].includes(status) || /forbidden|cannot|disabled|unauthori[sz]ed|not_logged|auth|jwt|restricted/i.test(code)) {
    return new SourceError('blocked', code ? `API closed (${code})` : `HTTP ${status}`)
  }
  return new SourceError('unreachable', code || 'unexpected answer', status === 400 || status >= 500)
}

const short = (s: string, max = 42) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s)

/** A low-level network reason as a few plain words. */
function networkReason(reason: string): string {
  if (/resolve host|ENOTFOUND|getaddrinfo|UnknownHost|name not resolved/i.test(reason)) return 'site not found (DNS)'
  if (/SSL|certificate|handshake|TLS/i.test(reason)) return 'secure connection failed'
  if (/refused/i.test(reason)) return 'connection refused'
  if (/reset|closed|EOF|aborted/i.test(reason)) return 'connection dropped'
  if (/failed to connect|unreachable|network/i.test(reason)) return 'no connection'
  return short(reason)
}

/**
 * What a failed request means for the status list. Reads the errors lib/platform's fetchText throws ("x refused the
 * request (HTTP 403).", "Couldn't reach x (...)", "Couldn't load x from the browser ..."), withTimeout's "timed out",
 * and SourceErrors from reading the answer.
 */
export function classifyFailure(err: unknown, timeoutMs = 8000): SourceError {
  if (err instanceof SourceError) return err
  const msg = err instanceof Error ? err.message : String(err)
  if (/timed out|timeout|time-out/i.test(msg)) return new SourceError('slow', `no answer in ${Math.round(timeoutMs / 1000)} s`)
  const http = /HTTP (\d{3})/.exec(msg)
  if (http) {
    const code = Number(http[1])
    if ([401, 403, 407, 429, 451].includes(code)) return new SourceError('blocked', `HTTP ${code}`)
    return new SourceError('unreachable', `HTTP ${code}`, code === 400 || code === 500)
  }
  if (/from the browser|many sites block/i.test(msg)) return new SourceError('blocked', 'browser blocked (CORS)')
  if (/offline/i.test(msg)) return new SourceError('unreachable', 'offline')
  const inner = /\(([^)]*)\)/.exec(msg)?.[1]
  if (/CORS proxy/i.test(msg)) return new SourceError('unreachable', short(`proxy: ${inner ?? msg}`))
  return new SourceError('unreachable', networkReason(inner ?? msg))
}

export const STATE_LABEL: Record<SourceState, string> = {
  pending: 'Searching…',
  found: 'found',
  none: 'found',
  blocked: 'Blocked',
  slow: 'Too slow',
  unreachable: 'Not reachable',
}

/** "4 found", "0 found", "Blocked", "Too slow", "Not reachable". */
export function statusLabel(s: Pick<SourceStatus, 'state' | 'count'>): string {
  return s.state === 'found' || s.state === 'none' ? `${s.count} found` : STATE_LABEL[s.state]
}

export const isFailure = (s: SourceState): s is FailState => s === 'blocked' || s === 'slow' || s === 'unreachable'

/* ------------------------------------------------------------------ history */

export interface SearchLogEntry {
  query: string
  at: number
  statuses: SourceStatus[]
  /** results shown */
  results: number
  ms: number
}

const LOG_MAX = 6
let log: SearchLogEntry[] = []

/** Notes how every source did in a finished search (newest first, the last few only, in memory). */
export function logSearch(entry: SearchLogEntry) {
  log = [entry, ...log].slice(0, LOG_MAX)
}

/** The last few searches' statuses, newest first. */
export function searchLog(): SearchLogEntry[] {
  return log
}

export function clearSearchLog() {
  log = []
}

/** One source's states in earlier searches, newest first (for the little history dots). */
export function historyFor(id: string, entries: SearchLogEntry[]): SourceState[] {
  return entries.map((e) => e.statuses.find((s) => s.id === id)?.state).filter((s): s is SourceState => !!s)
}

/** "11 answered · 3 blocked · 2 too slow · 2 not reachable" */
export function tally(statuses: SourceStatus[]): { answered: number; blocked: number; slow: number; unreachable: number; pending: number } {
  const n = (st: SourceState[]) => statuses.filter((s) => st.includes(s.state)).length
  return { answered: n(['found', 'none']), blocked: n(['blocked']), slow: n(['slow']), unreachable: n(['unreachable']), pending: n(['pending']) }
}
