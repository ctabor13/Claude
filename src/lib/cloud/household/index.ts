// Households, as the UI sees them. Main bundle: a zustand store plus actions; the Firestore work is in ./api, loaded
// with Firebase (loadCloud) the first time it is needed, and only for someone signed in.
//
//   initHousehold()     once, from App: follows the person showing (their household from this device's memory at once,
//                       then live from the server), their invitations, the recipes the household's plan uses
//   useHousehold        the household of the person showing, invitations, the household's recipes, its sync status
//   useHouseholdUI      which household sheet is open (components/Household.tsx)
//   household.*         create, invite, accept or decline, leave, remove someone, rename
//
// The shared plan and list live in the app's store like anyone's (useData.plan / groceries); while someone is in a
// household they are the household's (useData.shared), and lib/cloud/session runs a second sync engine that keeps
// them in step with households/{hid}. Joining asks first (combine, or take the household's), an earlier copy is kept
// before anything changes, and leaving keeps a copy as the person's own. See ARCHITECTURE.md, "Households".
import { create } from 'zustand'
import { useMemo } from 'react'
import type { Firestore, Unsubscribe } from 'firebase/firestore'
import type { ID, PlanEntry, Recipe } from '../../../types'
import { setOtherRecipes, setPlanAuthor, useData, type Data, type Lists } from '../../../store/data'
import { nav, useNav } from '../../../store/nav'
import { toast } from '../../../store/toast'
import { useAuth, loadSession } from '../auth'
import { loadCloud } from '..'
import { accountEpoch, slotKey } from '../../accounts/registry'
import { load, save } from '../../persist'
import { takeSnapshot } from '../../safety'
import { todayKey } from '../../dates'
import { buzz } from '../../haptics'
import { CloudError, OFFLINE, toCloudError } from '../errors'
import { copyOf, need, portableImage, recipeSnapshot, shortName, useSocial } from '../social'
import type { SyncSnapshot } from '../sync'
import {
  HOUSEHOLD, cleanName, hasActivity, keepOnLeaving, noActivity, noteActivity, planPublish, plannedRecipesOf, publishKey, recipeFromShared,
  type Activity, type Household, type HouseholdRecipe, type Invite,
} from './model'
import { listsKey, publishedKey, readHousehold, recipesKey, writeHousehold, type CachedHousehold, type Member } from './local'

export * from './model'
export { listsKey, readHousehold, type CachedHousehold, type Member } from './local'

export interface HouseholdState {
  /** the person showing (signed in, or their session resuming) */
  uid: string | null
  /** their household: from this device's memory at once, then as the server has it */
  household: CachedHousehold | null
  /** the server has said this session which household they're in */
  confirmed: boolean
  /** invitations to them, waiting for an answer */
  invites: Invite[]
  /** invitations they sent that are still waiting */
  sent: Invite[]
  /** the recipes the household's plan uses, as their members shared them */
  recipes: Record<ID, HouseholdRecipe>
  /** how the shared plan and list are syncing (null: not in a household, or not started) */
  sync: Pick<SyncSnapshot, 'phase' | 'status' | 'pending'> | null
  /** something is changing (creating, joining, leaving) */
  busy: null | 'create' | 'join' | 'leave'
}

const EMPTY: Omit<HouseholdState, 'uid' | 'household'> = { confirmed: false, invites: [], sent: [], recipes: {}, sync: null, busy: null }

export const useHousehold = create<HouseholdState>()(() => ({ uid: null, household: null, ...EMPTY }))

const set = (patch: Partial<HouseholdState>) => useHousehold.setState(patch)
const get = () => useHousehold.getState()

export type HouseholdSheet =
  | null
  | { kind: 'manage' }
  | { kind: 'create' }
  | { kind: 'invite' }
  | { kind: 'accept'; invite: string }
  | { kind: 'leave' }

export const useHouseholdUI = create<{ sheet: HouseholdSheet }>()(() => ({ sheet: null }))

/** Opens the household: its sheet when in one, else the sheet that starts one. */
export function openHousehold(): void {
  useHouseholdUI.setState({ sheet: get().household ? { kind: 'manage' } : { kind: 'create' } })
}
/** Opens an invitation (from the inbox, a notification, the plan's banner). */
export function openInvite(id: string): void {
  useHouseholdUI.setState({ sheet: { kind: 'accept', invite: id } })
}
export function openHouseholdSheet(sheet: HouseholdSheet): void {
  useHouseholdUI.setState({ sheet })
}
export function closeHouseholdSheet(): void {
  useHouseholdUI.setState({ sheet: null })
}

// ---------------------------------------------------------------------------
// What the plan and list screens ask
// ---------------------------------------------------------------------------

/** The plan and list showing are this household's (and not someone's own, mid-switch). */
export function sharing(s: Pick<Data, never> & { slot: string; shared: string | null } = useData.getState()): boolean {
  const h = get()
  return !!h.household && !!h.uid && s.slot === slotKey(h.uid) && s.shared === listsKey(h.household.hid)
}

const recipeCache = new WeakMap<HouseholdRecipe, Recipe>()
/** Another member's recipe, as the household's plan uses it. */
export function otherRecipe(id: ID): Recipe | undefined {
  const h = get().recipes[id]
  if (!h) return undefined
  let r = recipeCache.get(h)
  if (!r) {
    r = recipeFromShared(h)
    recipeCache.set(h, r)
  }
  return r
}

/** Are the plan and list on screen a household's? (A hook: follows switching, joining and leaving.) */
export function useSharing(): boolean {
  const slot = useData((s) => s.slot)
  const shared = useData((s) => s.shared)
  const uid = useHousehold((s) => s.uid)
  const hid = useHousehold((s) => s.household?.hid ?? null)
  return !!uid && !!hid && slot === slotKey(uid) && shared === listsKey(hid)
}

/** The recipes the plan on screen can show: mine, plus, in a household, the others' that it uses. */
export function usePlanRecipes(): Record<ID, Recipe> {
  const mine = useData((s) => s.recipes)
  const theirs = useHousehold((s) => s.recipes)
  const on = useSharing()
  return useMemo(() => (on ? plannable(mine, theirs) : mine), [mine, theirs, on])
}

/** My recipes, plus the other members' that the shared plan uses (mine win: a sample recipe we both have is mine). */
export function plannable(mine: Record<ID, Recipe>, theirs: Record<ID, HouseholdRecipe>): Record<ID, Recipe> {
  const ids = Object.keys(theirs).filter((id) => !mine[id])
  if (!ids.length) return mine
  const out = { ...mine }
  for (const id of ids) out[id] = otherRecipe(id)!
  return out
}

/** A member as the UI shows them: their profile when it's loaded, else what this device remembers. */
export function memberOf(uid: string | null | undefined): Member | null {
  if (!uid) return null
  const p = useSocial.getState().people[uid]
  const m = get().household?.members.find((x) => x.uid === uid)
  if (!p && !m) return null
  return { uid, name: p?.displayName ?? m?.name ?? null, handle: p?.handle ?? m?.handle ?? null, photo: p?.photoURL ?? m?.photo ?? null }
}

// ---------------------------------------------------------------------------
// Firebase, loaded on demand
// ---------------------------------------------------------------------------

type Api = typeof import('./api')
interface Cloud {
  db: Firestore
  api: Api
}

let cloudEpoch = -1
let cloudP: Promise<Cloud> | null = null
function cloud(): Promise<Cloud> {
  if (cloudEpoch !== accountEpoch()) {
    cloudEpoch = accountEpoch()
    cloudP = null
  }
  cloudP ??= Promise.all([loadCloud(), import('./api')])
    .then(([c, api]) => ({ db: c.db, api }))
    .catch((err: unknown) => {
      cloudP = null
      throw err
    })
  return cloudP
}

function myUid(): string {
  const s = useAuth.getState()
  const uid = s.status === 'signedIn' ? s.user?.uid : null
  if (!uid) throw new CloudError('Sign in first.', 'unauthenticated')
  return uid
}

/** Server work the person waits for (creating, joining, leaving): offline, it says so instead of hanging. */
async function online<T>(p: Promise<T>, ms = 12_000): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    void p.catch(() => {})
    throw new CloudError('You’re offline. Try again when you’re back online.', OFFLINE)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CloudError('Couldn’t reach the server. Check the connection and try again.', OFFLINE)), ms)
  })
  try {
    return await Promise.race([p, late])
  } finally {
    clearTimeout(timer)
  }
}

/** A listener that comes back after errors (as social's do). Returns the stop function. */
function resilient(open: (c: Cloud, onError: (err: unknown) => void) => Unsubscribe): () => void {
  let stopped = false
  let unsub: Unsubscribe | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  const go = () => {
    if (stopped) return
    cloud()
      .then((c) => {
        if (stopped) return
        unsub = open(c, () => {
          unsub = null
          if (stopped) return
          timer = setTimeout(go, [600, 1500, 4000, 10_000, 30_000, 60_000][Math.min(attempt++, 5)])
        })
      })
      .catch(() => {
        if (stopped) return
        timer = setTimeout(go, [2000, 8000, 30_000][Math.min(attempt++, 2)])
      })
  }
  go()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsub?.()
  }
}

/** Changes of household happen one at a time. */
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

const membersOf = (h: Household, known: Member[] = []): Member[] =>
  h.members.map((uid) => {
    const p = useSocial.getState().people[uid]
    const was = known.find((m) => m.uid === uid)
    return { uid, name: p?.displayName ?? was?.name ?? null, handle: p?.handle ?? was?.handle ?? null, photo: p?.photoURL ?? was?.photo ?? null }
  })

function remember(uid: string, h: CachedHousehold | null): void {
  writeHousehold(uid, h)
  if (get().uid === uid) set({ household: h })
}

// ---------------------------------------------------------------------------
// Joining and leaving, on this device
// ---------------------------------------------------------------------------

/** The data as it is now, for an earlier copy before the household changes it (plan and list included). */
function copyNow() {
  const s = useData.getState()
  return { recipes: s.recipes, collections: s.collections, plan: s.plan, groceries: s.groceries }
}

/** This account is in `h` from now on: the plan and list showing become the household's (combined, or replaced). */
async function entered(uid: string, h: Household, mode: 'merge' | 'account'): Promise<void> {
  await takeSnapshot('household', copyNow(), uid)
  remember(uid, { hid: h.id, name: h.name, owner: h.owner, members: membersOf(h), join: mode })
  void need(h.members)
  const session = await loadSession()
  await session.applyHousehold(uid, { kind: 'enter', hid: h.id, mode })
}

/**
 * This account isn't in `cur` any more. `here`: it left on this device, which keeps the plan and list as its own copy
 * (and says so for the account's other devices). Elsewhere (left on another device, or taken out by the owner): the
 * first of its devices to hear of it keeps the copy; the others take the account's.
 */
async function left(uid: string, cur: CachedHousehold, how: 'here' | 'elsewhere'): Promise<void> {
  const c = await cloud()
  let keep: 'copy' | 'pull' = 'copy'
  if (how === 'elsewhere') keep = (await c.api.copiedFrom(c.db, uid)) === cur.hid ? 'pull' : 'copy'
  const s = useData.getState()
  const showing = s.slot === slotKey(uid) && s.shared === listsKey(cur.hid)
  // Others' recipes won't open once out: their meals stay, on my saved copy of the recipe, else as a note with its name.
  const theirs = get().recipes
  const lists = showing
    ? keepOnLeaving(
        { plan: s.plan, groceries: s.groceries },
        (id) => (s.recipes[id] ? undefined : otherRecipe(id)),
        (id) => (theirs[id] ? copyOf(s.recipes, theirs[id].from, id) : null),
      )
    : undefined
  await takeSnapshot('household', copyNow(), uid)
  if (keep === 'copy') await c.api.markCopied(c.db, uid, cur.hid).catch(() => {})
  remember(uid, null)
  set({ recipes: {}, sync: null, sent: get().sent.filter((x) => x.hid !== cur.hid) })
  const session = await loadSession()
  await session.applyHousehold(uid, { kind: 'leave', hid: cur.hid, keep, lists })
}

// ---------------------------------------------------------------------------
// The live side for the person showing
// ---------------------------------------------------------------------------

const QUIET_MS = 45_000
const MAX_WAIT_MS = 3 * 60_000
const PUBLISH_MS = 2500

class Session {
  readonly uid: string
  private stops: (() => void)[] = []
  private recipesStop: (() => void) | null = null
  private recipesFor: string | null = null
  private firstInvites = true
  private activity: Activity = noActivity()
  private activityTimer: ReturnType<typeof setTimeout> | undefined
  private activityFirst = 0
  private publishTimer: ReturnType<typeof setTimeout> | undefined
  private triedThumbs = new Set<string>()
  private stopped = false

  constructor(uid: string) {
    this.uid = uid
  }

  start() {
    const me = this.uid
    this.stops.push(
      resilient((c, err) => c.api.watchMine(c.db, me, (list) => void serial(() => this.onHouseholds(list)), err)),
      resilient((c, err) => c.api.watchInvitesTo(c.db, me, (list) => this.onInvites(list), err)),
      resilient((c, err) => c.api.watchInvitesFrom(c.db, me, (list) => set({ sent: list }), err)),
      this.watchActivity(),
      useData.subscribe((s, p) => {
        if (s.plan !== p.plan || s.recipes !== p.recipes || s.shared !== p.shared) this.schedulePublish()
      }),
      useHousehold.subscribe((s, p) => {
        if (s.household?.hid !== p.household?.hid) this.followRecipes()
        if (s.sync?.phase === 'running' && p.sync?.phase !== 'running') this.schedulePublish(400)
      }),
    )
    // Going to the background: what was added goes now (the app may not come back for a while).
    if (typeof document !== 'undefined') {
      const onHidden = () => {
        if (document.visibilityState === 'hidden') void this.flushActivity()
      }
      document.addEventListener('visibilitychange', onHidden)
      this.stops.push(() => document.removeEventListener('visibilitychange', onHidden))
    }
    this.followRecipes()
  }

  stop() {
    this.stopped = true
    void this.flushActivity()
    clearTimeout(this.publishTimer)
    for (const s of this.stops.splice(0)) s()
    this.recipesStop?.()
    this.recipesStop = null
  }

  /** Which household the server says I'm in: follow it (joined or left on another device, taken out by the owner). */
  private async onHouseholds(list: Household[]) {
    if (this.stopped) return
    const uid = this.uid
    const cur = readHousehold(uid)
    const pick = list.find((h) => h.id === cur?.hid) ?? [...list].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))[0] ?? null
    if (pick && cur?.hid === pick.id) {
      await need(pick.members)
      const next: CachedHousehold = { ...cur, name: pick.name, owner: pick.owner, members: membersOf(pick, cur.members) }
      if (JSON.stringify(next) !== JSON.stringify(cur)) remember(uid, next)
      set({ confirmed: true })
      return
    }
    try {
      const c = await cloud()
      // A snapshot taken just before a change made here (joining, leaving) is checked with the server first.
      if (cur) {
        if (await c.api.isMember(c.db, cur.hid, uid)) return
        if (this.stopped) return
        await left(uid, cur, 'elsewhere')
        toast({ text: `You’re no longer in ${cur.name}. Your plan and list are your own again.`, icon: 'info' }, 6000)
      }
      if (pick && readHousehold(uid)?.hid !== pick.id) {
        if (!(await c.api.isMember(c.db, pick.id, uid)) || this.stopped) return
        await need(pick.members)
        await entered(uid, pick, 'account')
      }
      set({ confirmed: true })
    } catch {
      /* offline for a moment: the next snapshot tries again */
    }
  }

  private onInvites(list: Invite[]) {
    const blocked = useSocial.getState().blocked
    const invites = list.filter((x) => !blocked[x.from] && x.hid !== get().household?.hid)
    const before = new Set(get().invites.map((x) => x.id))
    set({ invites })
    void need(invites.map((x) => x.from))
    const first = this.firstInvites
    this.firstInvites = false
    if (first) return
    for (const inv of invites) {
      if (before.has(inv.id)) continue
      void need([inv.from]).then(() => {
        buzz('light')
        toast({ text: `${shortName(useSocial.getState().people[inv.from])} invited you to ${inv.name}`, icon: 'sparkles', action: { label: 'View', run: () => openInvite(inv.id) } }, 7000)
      })
    }
  }

  // ---- the recipes the household's plan uses -------------------------------------------------------------------

  private followRecipes() {
    const hid = get().household?.hid ?? null
    if (hid === this.recipesFor) return
    this.recipesStop?.()
    this.recipesStop = null
    this.recipesFor = hid
    if (!hid) return
    void load<Record<ID, HouseholdRecipe>>(recipesKey(hid)).then((saved) => {
      if (saved && this.recipesFor === hid && !Object.keys(get().recipes).length) set({ recipes: saved })
    })
    let saveTimer: ReturnType<typeof setTimeout> | undefined
    const stop = resilient((c, err) =>
      c.api.watchRecipes(c.db, hid, (list) => {
        if (this.recipesFor !== hid) return
        const recipes = Object.fromEntries(list.map((r) => [r.id, r]))
        set({ recipes })
        void need([...new Set(list.map((r) => r.from))])
        clearTimeout(saveTimer)
        saveTimer = setTimeout(() => void save(recipesKey(hid), recipes), 1000)
      }, err),
    )
    this.recipesStop = () => {
      clearTimeout(saveTimer)
      stop()
    }
  }

  /** My recipes the shared plan uses go to the household (a snapshot, as shares carry them), a moment after changes. */
  private schedulePublish(ms = PUBLISH_MS) {
    clearTimeout(this.publishTimer)
    this.publishTimer = setTimeout(() => void this.publish().catch(() => this.schedulePublish(30_000)), ms)
  }

  private async publish() {
    const h = get().household
    const s = useData.getState()
    if (this.stopped || !h || !sharing(s) || get().sync?.phase !== 'running') return
    const wanted = plannedRecipesOf(s.plan, s.recipes)
    const key = publishedKey(h.hid, this.uid)
    const published = (await load<Record<ID, string>>(key)) ?? {}
    const retry = new Set(Object.keys(published).filter((id) => published[id].endsWith('~') && !this.triedThumbs.has(id)))
    const plan = planPublish(wanted, published, retry)
    if (!plan.put.length && !plan.remove.length) return
    const c = await cloud()
    const next = { ...published }
    const put: { id: string; data: Omit<HouseholdRecipe, 'id'> }[] = []
    for (const id of plan.put) {
      const r = wanted.get(id)!
      this.triedThumbs.add(id)
      const thumb = await c.api.showcaseThumb(r.image).catch(() => null)
      const fits = !!thumb && thumb.length <= HOUSEHOLD.thumb
      put.push({
        id,
        data: {
          from: this.uid,
          title: (r.title || 'Untitled recipe').slice(0, HOUSEHOLD.title),
          image: portableImage(r.image),
          imageColor: r.imageColor ?? null,
          thumb: fits ? thumb : null,
          updatedAt: r.updatedAt,
          recipe: recipeSnapshot(r),
        },
      })
      next[id] = publishKey(r, fits)
    }
    for (const id of plan.remove) delete next[id]
    if (this.stopped || get().household?.hid !== h.hid) return
    await c.api.publishRecipes(c.db, h.hid, put, plan.remove)
    await save(key, next)
  }

  // ---- what I add, for the others' notifications ---------------------------------------------------------------

  private watchActivity(): () => void {
    let prev: Lists & { view: string } = { plan: useData.getState().plan, groceries: useData.getState().groceries, view: '' }
    return useData.subscribe((s) => {
      const view = `${s.slot}|${s.shared}`
      const h = get().household
      const counted = view === prev.view && !!h && h.members.length > 1 && sharing(s) && get().sync?.phase === 'running'
      if (counted && (s.plan !== prev.plan || s.groceries !== prev.groceries)) {
        const recipes = s.recipes
        const titleOf = (p: PlanEntry) => (p.recipeId ? (recipes[p.recipeId] ?? otherRecipe(p.recipeId))?.title ?? null : p.note ?? null)
        noteActivity(this.activity, prev, s, this.uid, titleOf, todayKey())
        if (hasActivity(this.activity)) this.scheduleActivity()
      }
      prev = { plan: s.plan, groceries: s.groceries, view }
    })
  }

  private scheduleActivity() {
    const now = Date.now()
    if (!this.activityFirst) this.activityFirst = now
    clearTimeout(this.activityTimer)
    const wait = Math.max(0, Math.min(QUIET_MS, this.activityFirst + MAX_WAIT_MS - now))
    this.activityTimer = setTimeout(() => void this.flushActivity(), wait)
  }

  private async flushActivity() {
    clearTimeout(this.activityTimer)
    this.activityFirst = 0
    const a = this.activity
    this.activity = noActivity()
    const h = get().household
    if (!hasActivity(a) || !h) return
    try {
      const c = await cloud()
      await c.api.writeActivity(c.db, h.hid, this.uid, a)
    } catch {
      /* a notification missed: nothing else depends on it */
    }
  }
}

let session: Session | null = null

/** Follows the person showing. Returns the stop function (App's effect cleanup). */
export function initHousehold(): () => void {
  // New meals and list lines in a household say who added them; the others' recipes feed "Shop for this week".
  setPlanAuthor(() => (sharing() ? get().uid : null))
  setOtherRecipes((id) => (sharing() ? otherRecipe(id) : undefined))
  const follow = () => {
    const a = useAuth.getState()
    const uid = a.status === 'signedIn' || a.status === 'loading' ? (a.user?.uid ?? null) : null
    if (uid !== get().uid) {
      session?.stop()
      session = null
      const household = readHousehold(uid)
      set({ ...EMPTY, uid, household })
      if (household) {
        void load<Record<ID, HouseholdRecipe>>(recipesKey(household.hid)).then((saved) => {
          if (saved && get().uid === uid && get().household?.hid === household.hid && !Object.keys(get().recipes).length) set({ recipes: saved })
        })
      }
    }
    if (a.status === 'signedIn' && uid && !session) {
      session = new Session(uid)
      session.start()
    } else if (a.status !== 'signedIn' && session) {
      session.stop()
      session = null
    }
  }
  follow()
  const unsub = useAuth.subscribe(follow)
  return () => {
    unsub()
    session?.stop()
    session = null
  }
}

/** The household engine's status (lib/cloud/session reports it here). */
export function reportHouseholdSync(uid: string, snap: SyncSnapshot | null): void {
  if (get().uid !== uid) return
  set({ sync: snap ? { phase: snap.phase, status: snap.status, pending: snap.pending } : null })
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

async function busy<T>(kind: NonNullable<HouseholdState['busy']>, fn: () => Promise<T>): Promise<T> {
  set({ busy: kind })
  try {
    return await fn()
  } catch (err) {
    throw toCloudError(err)
  } finally {
    set({ busy: null })
  }
}

/** Starts a household with me in it; my plan and list become its. */
function createHousehold(name: string): Promise<string> {
  return serial(() =>
    busy('create', async () => {
      const uid = myUid()
      if (readHousehold(uid)) throw new CloudError('You’re in a household already.', 'cloud/household-taken')
      const clean = cleanName(name) ?? 'Our kitchen'
      const c = await cloud()
      const hid = await online(c.api.createHousehold(c.db, uid, clean))
      // A copy kept on leaving an earlier household is no longer this account's latest word on it.
      void c.api.markCopied(c.db, uid, null).catch(() => {})
      await entered(uid, { id: hid, name: clean, owner: uid, members: [uid], createdAt: Date.now() }, 'merge')
      set({ confirmed: true })
      return hid
    }),
  )
}

export interface InviteResult {
  sent: string[]
  failed: { uid: string; message: string }[]
}

/** Invites these people into my household. */
async function invite(uids: string[]): Promise<InviteResult> {
  const uid = myUid()
  const h = readHousehold(uid)
  if (!h) throw new CloudError('Start a household first.', 'cloud/no-household')
  const c = await cloud()
  const out: InviteResult = { sent: [], failed: [] }
  for (const to of uids) {
    if (h.members.some((m) => m.uid === to)) continue
    try {
      await online(c.api.invite(c.db, { id: h.hid, name: h.name }, uid, to))
      out.sent.push(to)
    } catch (err) {
      out.failed.push({ uid: to, message: toCloudError(err).message })
    }
  }
  return out
}

/** Takes back an invitation I sent. */
async function cancelInvite(inv: Invite): Promise<void> {
  const c = await cloud()
  set({ sent: get().sent.filter((x) => x.id !== inv.id) })
  await online(c.api.dropInvite(c.db, inv.id))
}

/** Turns an invitation down. */
async function declineInvite(inv: Invite): Promise<void> {
  const c = await cloud()
  set({ invites: get().invites.filter((x) => x.id !== inv.id) })
  await online(c.api.dropInvite(c.db, inv.id))
}

/**
 * Joins the household an invitation is for. `merge`: my plan and list are combined with the household's; `account`:
 * I take the household's. A household I'm in already is left first (keeping its plan and list as my own copy).
 */
function acceptInvite(inv: Invite, mode: 'merge' | 'account'): Promise<void> {
  return serial(() =>
    busy('join', async () => {
      const uid = myUid()
      const c = await cloud()
      const cur = readHousehold(uid)
      if (cur && cur.hid !== inv.hid) {
        await online(c.api.leaveHousehold(c.db, cur.hid, uid))
        await left(uid, cur, 'here')
      }
      // A full household (or one that's gone) says so, rather than a refusal.
      let before: Household | null = null
      try {
        before = await online(c.api.getHousehold(c.db, inv.hid))
      } catch (err) {
        // Refused: it's gone (or the invitation is). Offline or anything else: say so, and change nothing.
        if (toCloudError(err).code !== 'permission-denied') throw err
      }
      if (!before) {
        void c.api.dropInvite(c.db, inv.id).catch(() => {})
        set({ invites: get().invites.filter((x) => x.id !== inv.id) })
        throw new CloudError(`${inv.name} isn’t there any more.`, 'cloud/household-gone')
      }
      if (before.members.length >= HOUSEHOLD.members) throw new CloudError(`${inv.name} is full (${HOUSEHOLD.members} people).`, 'cloud/household-full')
      await online(c.api.acceptInvite(c.db, inv, uid))
      void c.api.markCopied(c.db, uid, null).catch(() => {})
      set({ invites: get().invites.filter((x) => x.id !== inv.id) })
      const h = (await c.api.getHousehold(c.db, inv.hid).catch(() => null)) ?? { id: inv.hid, name: inv.name, owner: inv.from, members: [inv.from, uid], createdAt: null }
      await need(h.members)
      await entered(uid, h, mode)
      set({ confirmed: true })
    }),
  )
}

/** Leaves my household; its plan and list stay with me as my own. */
function leaveHousehold(): Promise<void> {
  return serial(() =>
    busy('leave', async () => {
      const uid = myUid()
      const cur = readHousehold(uid)
      if (!cur) return
      const c = await cloud()
      await online(c.api.leaveHousehold(c.db, cur.hid, uid))
      await left(uid, cur, 'here')
    }),
  )
}

/** The owner takes someone out of the household. */
async function removeMember(member: string): Promise<void> {
  const uid = myUid()
  const cur = readHousehold(uid)
  if (!cur || cur.owner !== uid || member === uid) return
  const c = await cloud()
  await online(c.api.removeMember(c.db, cur.hid, member))
  remember(uid, { ...cur, members: cur.members.filter((m) => m.uid !== member) })
}

async function renameHousehold(name: string): Promise<void> {
  const uid = myUid()
  const cur = readHousehold(uid)
  const clean = cleanName(name)
  if (!cur || !clean || clean === cur.name) return
  const c = await cloud()
  remember(uid, { ...cur, name: clean })
  await online(c.api.renameHousehold(c.db, cur.hid, clean))
}

/** A household I'm invited to, as it is now (who's in it), or null when it can't be read. */
async function peek(hid: string): Promise<Household | null> {
  const c = await cloud()
  return c.api.getHousehold(c.db, hid).catch(() => null)
}

async function getRecipe(hid: string, id: string): Promise<HouseholdRecipe | null> {
  const have = get().recipes[id]
  if (have) return have
  const c = await cloud()
  return c.api.getHouseholdRecipe(c.db, hid, id)
}

/** Opens a planned meal: my recipe as usual, else the household's copy of another member's (read-only). */
export function openPlanned(recipeId: ID, origin?: string, servings?: number | null): void {
  if (useData.getState().recipes[recipeId]) return nav.openRecipe(recipeId, origin, servings)
  const h = get().household
  if (!h) return
  useNav.getState().push({ name: 'householdRecipe', hid: h.hid, id: recipeId, origin })
}

export const household = {
  create: createHousehold,
  invite,
  cancelInvite,
  declineInvite,
  accept: acceptInvite,
  leave: leaveHousehold,
  removeMember,
  rename: renameHousehold,
  getRecipe,
  peek,
  warm: () => void cloud().catch(() => {}),
}
