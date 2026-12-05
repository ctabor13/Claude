// Send the shopping list to the user's own Walmart cart, with no Walmart API or developer account.
//
// Each grocery line is matched to a Walmart product once, by the user: they find it in the Walmart app or on
// walmart.com and share (or copy) its link back to Igloo Eats, and the match is kept on this device, keyed by
// groceryKey(name). After that one tap opens Walmart's add-to-cart link with every matched product, in the
// Walmart app or the browser where the user is signed in, and they check out there as usual.
//
// Links
//  - Product pages: https://www.walmart.com/ip/<slug>/<itemId>, also /ip/<itemId>, m./mobile. hosts, tracking
//    query strings and wrappers that carry the product link in a parameter. The number is Walmart's item id
//    (the "usItemId" in its page data): the id the cart link takes.
//  - Short links (walmrt.us/...) are resolved with platform.fetchPage, which follows redirects in the app.
//  - Cart, from Walmart I/O's "Add To Cart" docs (https://walmart.io/docs/atc/v1/add-to-cart):
//      https://www.walmart.com/sc/cart/addToCart?items=945193065,660768274_2
//    Comma-separated item ids, each with an optional _<quantity>. Used without an affiliate id. Walmart adds to
//    whatever is already in the cart, and reportedly shows an error when any one item can't be added, so the sheet
//    can also open the product pages one at a time.

import { create } from 'zustand'
import { groceryKey } from './parse'
import { debouncedSaver, load } from './persist'
import { fetchPage, type SharedContent } from './platform'
import { buzz } from './haptics'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'

export interface WalmartProduct {
  /** Walmart item id: the number at the end of a walmart.com/ip/... link. */
  itemId: string
  /** Readable product name, from the share's title or the link's slug. */
  title: string
  /** The product page, without tracking parameters. */
  url: string
}

export interface CartLine {
  itemId: string
  qty: number
}

/** Most of one product a cart line asks for (the stepper's top). */
export const MAX_QTY = 24
export const CART_BASE = 'https://www.walmart.com/sc/cart/addToCart'

const ITEM_ID = /^\d{5,15}$/
const WALMART_HOST = /(?:^|\.)walmart\.com$/i
/** Walmart's own short-link domain. */
const SHORT_HOST = /^(?:www\.)?walmrt\.us$/i

/* ------------------------------------------------------------------------------------------------
 * Reading product links
 * ---------------------------------------------------------------------------------------------- */

// Full links (any host, plus the Walmart app's walmart:// scheme) and bare "walmart.com/ip/..." text.
const LINK_RE =
  /(?:https?|walmart):\/\/[^\s<>"'`]+|(?<![\w@./-])(?:(?:www|m|mobile|grocery)\.)?(?:walmart\.com|walmrt\.us)\/[^\s<>"'`]*/gi

function trimLink(s: string): string {
  let out = s.replace(/[.,;:!?'"»”’\]}>]+$/, '')
  while (out.endsWith(')') && (out.match(/\(/g)?.length ?? 0) < (out.match(/\)/g)?.length ?? 0)) {
    out = out.slice(0, -1).replace(/[.,;:!?'"»”’\]}>]+$/, '')
  }
  return out
}

/** Every link in a share or a paste, in order. Bare "walmart.com/ip/..." counts too. */
export function linksIn(text: string): string[] {
  return [...text.matchAll(LINK_RE)].map((m) => trimLink(m[0])).filter(Boolean)
}

function toUrl(raw: string): URL | null {
  let s = raw.trim()
  const app = /^walmart:\/\/(.*)$/i.exec(s)
  if (app) s = 'https://www.walmart.com/' + app[1].replace(/^\/+/, '')
  else if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '')
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null
  } catch {
    return null
  }
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function base64(s: string): string | null {
  try {
    return atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  } catch {
    return null
  }
}

interface Found {
  itemId: string
  slug: string | null
}

/** Reads the item id (and the slug, if any) from one Walmart product link; null when it isn't one. */
export function itemFromUrl(raw: string): Found | null {
  return findItem(toUrl(raw), 0)
}

function findItem(u: URL | null, depth: number): Found | null {
  if (!u || depth > 3) return null
  if (WALMART_HOST.test(u.hostname)) {
    const segs = u.pathname.split('/').filter(Boolean).map(decode)
    const lower = segs.map((s) => s.toLowerCase())
    // /ip/<slug>/<id>, /ip/<id>, /grocery/ip/<slug>/<id>, /reviews/product/<id>
    let at = lower.indexOf('ip')
    if (at === -1 && lower[0] === 'reviews' && lower[1] === 'product') at = 1
    if (at !== -1) {
      const rest = segs.slice(at + 1)
      for (let i = rest.length - 1; i >= 0; i--) {
        if (ITEM_ID.test(rest[i])) return { itemId: rest[i], slug: rest.slice(0, i).find(isSlug) ?? null }
      }
      return null
    }
    // Walmart's bot check redirects to /blocked?url=<base64 of the page's path>.
    if (lower[0] === 'blocked') {
      const path = base64(u.searchParams.get('url') ?? '')
      if (path?.startsWith('/')) return findItem(toUrl('https://www.walmart.com' + path), depth + 1)
    }
    for (const k of ['usItemId', 'itemId', 'product_id']) {
      const v = u.searchParams.get(k)
      if (v && ITEM_ID.test(v)) return { itemId: v, slug: null }
    }
  }
  // Tracking and affiliate wrappers carry the product link in a parameter (goto.walmart.com ?u=,
  // sponsored results ?rd=, linksynergy ?murl=, google.com/url ?q=...).
  for (const v of u.searchParams.values()) {
    const inner = /^\/ip\//i.test(v) ? 'https://www.walmart.com' + v : /walmart\.com\//i.test(v) ? v : null
    const found = inner ? findItem(toUrl(inner), depth + 1) : null
    if (found) return found
  }
  return null
}

function isSlug(s: string): boolean {
  return s.length >= 3 && /[a-z]/i.test(s)
}

function clip(s: string, max = 140): string {
  return s.length <= max ? s : s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…'
}

/** "Great-Value-Whole-Milk-1-Gallon-128-fl-oz" -> "Great Value Whole Milk 1 Gallon 128 fl oz". */
export function titleFromSlug(slug: string): string {
  let t = slug.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (t && t === t.toLowerCase()) t = t[0].toUpperCase() + t.slice(1)
  return clip(t)
}

const GENERIC = /^(?:walmart(?:\.com)?|check (?:this|it) out!?|look at this!?|shared? (?:from|via) .*|robot or human\??|access denied|product|item)$/i

/** A share's subject or text as a product name: no links, no "Check out … at Walmart" wrapping. */
export function cleanTitle(raw: string | null | undefined): string | null {
  if (!raw) return null
  let t = raw.replace(LINK_RE, ' ').split(/\n/).map((l) => l.trim()).find(Boolean) ?? ''
  t = t.replace(/\s+/g, ' ').trim()
  t = t.replace(/^(?:(?:check out|look at|take a look at|i found|found)(?: this(?: item| product| deal)?)?(?: (?:at|on|from) walmart(?:\.com)?)?|walmart(?:\.com)?)\s*[:!\-–—]\s*/i, '')
  t = t.replace(/\s*(?:[-|–—:]\s*walmart(?:\.com)?|\b(?:at|on|from) walmart(?:\.com)?)\s*[!.]?$/i, '')
  t = t.replace(/^["“'‘]+|["”'’]+$/g, '').trim()
  if (t.length < 3 || !/[a-z]/i.test(t) || GENERIC.test(t)) return null
  return clip(t)
}

function words(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9]+/g) ?? []
}

/** The share's title names the same product as the slug (most of the slug's words appear in it). */
function sameProduct(title: string, slugTitle: string): boolean {
  const have = new Set(words(title))
  const want = words(slugTitle)
  return want.length > 0 && want.filter((w) => have.has(w)).length / want.length >= 0.6
}

function toProduct(found: Found, hints: (string | null | undefined)[]): WalmartProduct {
  const fromSlug = found.slug ? titleFromSlug(found.slug) : null
  let title: string | null = null
  for (const h of hints) {
    const t = cleanTitle(h)
    // A share's own title has the product's real punctuation ("Milk, Gallon, 128 fl oz"); trust it when it agrees.
    if (t && (!fromSlug || sameProduct(t, fromSlug))) {
      title = t
      break
    }
  }
  title ??= fromSlug ?? `Walmart item ${found.itemId}`
  const url = found.slug
    ? `https://www.walmart.com/ip/${encodeURIComponent(found.slug)}/${found.itemId}`
    : `https://www.walmart.com/ip/${found.itemId}`
  return { itemId: found.itemId, title, url }
}

/** The first Walmart product link in some text, read without the network. `title` is a share's subject, if any. */
export function parseWalmartLink(text: string, title?: string | null): WalmartProduct | null {
  for (const link of linksIn(text)) {
    const found = itemFromUrl(link)
    if (found) return toProduct(found, [title, text.replace(link, ' ')])
  }
  return null
}

function htmlProduct(html: string): Found | null {
  const pointers = [
    /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i,
    /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i,
  ]
  for (const re of pointers) {
    const m = re.exec(html)
    const found = m ? itemFromUrl(m[1].replace(/&amp;/g, '&')) : null
    if (found) return found
  }
  const m = /(?:https?:\/\/)?(?:www\.)?walmart\.com\/ip\/[^\s"'<>\\]+/i.exec(html)
  return m ? itemFromUrl(m[0]) : null
}

function htmlTitle(html: string): string | null {
  const m =
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) ?? /<title[^>]*>([^<]+)<\/title>/i.exec(html)
  return m ? m[1].replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"') : null
}

/** A problem with a pasted or shared link, worded for the user. */
export class WalmartLinkError extends Error {
  override name = 'WalmartLinkError'
}

const NO_LINK = "That doesn't look like a link. In Walmart, tap Share on the product, or copy its link."
const NOT_PRODUCT = "That's a Walmart page, but not a product. Open the product itself, then share or copy its link."
const NOT_WALMART = "That isn't a Walmart product link."
const SHORT_FAILED = "Couldn't open that short link. Open it, then copy the full walmart.com link from the address bar."

/**
 * Reads a Walmart product from a share or a pasted link. Short links (walmrt.us and other redirects) are
 * followed with `fetcher` (platform.fetchPage: native HTTP in the app, which follows redirects).
 * Rejects with a WalmartLinkError whose message can be shown as is.
 */
export async function resolveWalmartLink(
  input: string | SharedContent,
  fetcher: (url: string) => Promise<{ text: string; url: string }> = fetchPage,
): Promise<WalmartProduct> {
  const share: SharedContent = typeof input === 'string' ? { text: input } : input
  const all = [share.url, share.text, share.title].filter(Boolean).join('\n')
  const links = linksIn(all)
  const hints = [share.title, share.text]
  for (const link of links) {
    const found = itemFromUrl(link)
    if (found) return toProduct(found, hints)
  }
  let walmartPage = false
  for (const link of links) {
    const u = toUrl(link)
    if (!u) continue
    if (WALMART_HOST.test(u.hostname)) {
      walmartPage = true
      continue
    }
    // Only follow what looks like a short link (walmrt.us/3xYz, bit.ly/abc): other sites' pages aren't fetched.
    if (!SHORT_HOST.test(u.hostname) && !/^\/[\w-]{3,20}\/?$/.test(u.pathname)) continue
    let page: { text: string; url: string }
    try {
      page = await fetcher(u.href)
    } catch {
      throw new WalmartLinkError(SHORT_FAILED)
    }
    const found = itemFromUrl(page.url) ?? htmlProduct(page.text)
    if (found) return toProduct(found, [...hints, htmlTitle(page.text)])
    if (WALMART_HOST.test(toUrl(page.url)?.hostname ?? '')) walmartPage = true
  }
  throw new WalmartLinkError(!links.length ? NO_LINK : walmartPage ? NOT_PRODUCT : NOT_WALMART)
}

/* ------------------------------------------------------------------------------------------------
 * Links out
 * ---------------------------------------------------------------------------------------------- */

/** Walmart's add-to-cart link for these products (same item twice adds up), or null when none is valid. */
export function cartUrl(lines: CartLine[]): string | null {
  const qty = new Map<string, number>()
  for (const l of lines) {
    const id = String(l.itemId).trim()
    if (!ITEM_ID.test(id)) continue
    qty.set(id, Math.min(MAX_QTY, (qty.get(id) ?? 0) + clampQty(l.qty)))
  }
  if (!qty.size) return null
  const items = [...qty].map(([id, q]) => (q === 1 ? id : `${id}_${q}`)).join(',')
  return `${CART_BASE}?items=${items}`
}

export function searchUrl(query: string): string {
  return `https://www.walmart.com/search?q=${encodeURIComponent(query.trim())}`
}

export function clampQty(n: number): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(MAX_QTY, Math.round(n))) : 1
}

/* ------------------------------------------------------------------------------------------------
 * Matches (persisted under 'walmart', on this device only)
 * ---------------------------------------------------------------------------------------------- */

export interface WalmartMatch extends WalmartProduct {
  /** How many to put in the cart: the last quantity used for this item. Starts at 1 (one product per line). */
  qty: number
  at: number
}

/** The grocery line whose product the user went to Walmart to find. */
export interface WalmartPick {
  key: string
  name: string
  at: number
}

interface Saved {
  version: 1
  matches: Record<string, WalmartMatch>
  pick: WalmartPick | null
}

/** A pick is forgotten after a few hours (a share the next day is a new conversation). */
const PICK_TTL = 6 * 60 * 60 * 1000

export function matchKey(name: string): string {
  return groceryKey(name) || name.trim().toLowerCase()
}

export function livePick(p: WalmartPick | null | undefined, now = Date.now()): WalmartPick | null {
  return p && now - p.at < PICK_TTL ? p : null
}

function sanitize(saved: Partial<Saved> | undefined): { matches: Record<string, WalmartMatch>; pick: WalmartPick | null } {
  const matches: Record<string, WalmartMatch> = {}
  for (const [k, m] of Object.entries(saved?.matches ?? {})) {
    if (!m || !ITEM_ID.test(String(m.itemId))) continue
    matches[k] = {
      itemId: String(m.itemId),
      title: typeof m.title === 'string' && m.title ? m.title : `Walmart item ${m.itemId}`,
      url: typeof m.url === 'string' ? m.url : `https://www.walmart.com/ip/${m.itemId}`,
      qty: clampQty(m.qty),
      at: Number(m.at) || 0,
    }
  }
  const p = saved?.pick
  const pick = p && typeof p.key === 'string' && typeof p.name === 'string' ? livePick({ key: p.key, name: p.name, at: Number(p.at) || 0 }) : null
  return { matches, pick }
}

export interface WalmartState {
  ready: boolean
  matches: Record<string, WalmartMatch>
  pick: WalmartPick | null
  /** The Send to Walmart sheet is open (not saved). */
  open: boolean
  /** A product shared in with no pick waiting: the sheet asks which item it is for. */
  incoming: WalmartProduct | null
  /** Key of the line matched a moment ago, flashed in the sheet. */
  fresh: string | null
  hydrate(): Promise<void>
  setOpen(open: boolean): void
  /** Remembers which line the user went to Walmart for; the product they share back is matched to it. */
  startPick(name: string): void
  cancelPick(): void
  match(name: string, product: WalmartProduct): void
  /** Forgets a match. Returns an undo. */
  unmatch(name: string): () => void
  setQty(name: string, qty: number): void
  setIncoming(product: WalmartProduct | null): void
}

const saveWalmart = debouncedSaver('walmart')
let hydrating: Promise<void> | null = null

export const useWalmart = create<WalmartState>()((set, get) => {
  const snapshot = (): Saved => ({ version: 1, matches: get().matches, pick: get().pick })
  const commit = (fn: (s: WalmartState) => Partial<WalmartState>) => {
    set(fn)
    // Never write before the saved copy is loaded: that would drop older matches.
    if (get().ready) saveWalmart(snapshot())
    else void get().hydrate().then(() => saveWalmart(snapshot()))
  }

  return {
    ready: false,
    matches: {},
    pick: null,
    open: false,
    incoming: null,
    fresh: null,

    hydrate() {
      hydrating ??= load<Saved>('walmart')
        .catch(() => undefined)
        .then((saved) => {
          const loaded = sanitize(saved)
          // Anything matched while loading wins over the saved copy.
          set((s) => ({ ready: true, matches: { ...loaded.matches, ...s.matches }, pick: s.pick ?? loaded.pick }))
        })
      return hydrating
    },

    setOpen(open) {
      set(open ? { open } : { open, incoming: null, fresh: null })
    },

    startPick(name) {
      commit(() => ({ pick: { key: matchKey(name), name, at: Date.now() } }))
    },

    cancelPick() {
      commit(() => ({ pick: null }))
    },

    match(name, product) {
      const key = matchKey(name)
      commit((s) => ({
        matches: { ...s.matches, [key]: { ...product, qty: s.matches[key]?.qty ?? 1, at: Date.now() } },
        pick: s.pick?.key === key ? null : s.pick,
        fresh: key,
      }))
    },

    unmatch(name) {
      const key = matchKey(name)
      const before = get().matches[key]
      if (!before) return () => {}
      commit((s) => {
        const matches = { ...s.matches }
        delete matches[key]
        return { matches }
      })
      return () => commit((s) => ({ matches: { ...s.matches, [key]: before } }))
    },

    setQty(name, qty) {
      const key = matchKey(name)
      commit((s) => (s.matches[key] ? { matches: { ...s.matches, [key]: { ...s.matches[key], qty: clampQty(qty) } } } : {}))
    },

    setIncoming(incoming) {
      set({ incoming })
    },
  }
})

/* ------------------------------------------------------------------------------------------------
 * Shares coming back from Walmart (main.tsx routes them here before the recipe import)
 * ---------------------------------------------------------------------------------------------- */

/** A share for the Walmart sheet: its first link is a Walmart page or a Walmart short link. */
export function isWalmartShare(p: SharedContent): boolean {
  if (p.image) return false
  const first = linksIn([p.url, p.text, p.title].filter(Boolean).join('\n'))[0]
  if (!first) return false
  const u = toUrl(first)
  return !!u && (WALMART_HOST.test(u.hostname) || SHORT_HOST.test(u.hostname) || !!itemFromUrl(first))
}

/**
 * Opens the Send to Walmart sheet on the shopping list and matches the shared product to the line the user
 * went to Walmart for. With no pick waiting, the sheet asks which line it is for.
 */
export async function receiveWalmartShare(p: SharedContent): Promise<void> {
  const store = useWalmart.getState()
  // On a cold start the share can arrive before the saved matches (and the waiting pick) have loaded.
  await store.hydrate()
  useNav.getState().setTab('groceries')
  store.setOpen(true)
  let product: WalmartProduct
  try {
    product = await resolveWalmartLink(p)
  } catch (err) {
    buzz('error')
    toast({ text: err instanceof WalmartLinkError ? err.message : NOT_WALMART, icon: 'info' }, 6000)
    return
  }
  const pick = livePick(useWalmart.getState().pick)
  if (pick) {
    useWalmart.getState().match(pick.name, product)
    buzz('success')
    toast({ text: `Matched ${pick.name}`, icon: 'check' })
    return
  }
  buzz('light')
  useWalmart.getState().setIncoming(product)
}
