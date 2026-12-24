// Cloud sync engine (local-first). Lazy-loaded with the Firebase SDK.
//
// The device's store (useData) stays the source of truth for the UI. This engine mirrors it into Firestore and
// back, one document per entity (see core.ts for the document model):
//
//   push  local store changes -> detectLocal() marks changed entities pending (dated now) -> once every listener
//         is in step with the server and we're online, pending entities go out in batches -> the server's
//         confirmation clears them. Pending entries are persisted, so a change made offline survives a restart.
//   pull  onSnapshot listeners, one per kind, resume from the newest server commit time seen (syncedAt), so a
//         launch only reads what changed. Each remote version is judged last-writer-wins against the local one;
//         winners are applied with useData.applyRemote(), and their entries updated first, so they never echo.
//   photos recipes' "img:<id>" photos go to users/{uid}/images before the recipe that uses them; a pulled recipe
//         waits (briefly) for its photo so it appears with it. Photos nobody uses any more are removed.
//   join  the first time a device syncs with an account: read the account once, then merge or take the
//         account's data (planJoin() decides when to ask the person).
//   scope the same engine keeps a household's shared plan and list in step (households/{hid}: lib/cloud/household),
//         and an account in a household syncs everything but those (SyncScope).
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type QuerySnapshot,
} from 'firebase/firestore'
import type { Data, RemotePatch } from '../../store/data'
import type { Recipe } from '../../types'
import * as core from './core'
import { syncStateKey as stateKey } from '../accounts/registry'
import { toCloudError } from './errors'
import { encodePhoto, type CloudPhoto, type PhotoIO } from './images'

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error'
export type SyncPhase = 'idle' | 'joining' | 'choose' | 'running' | 'stopped'

export interface SyncSnapshot {
  phase: SyncPhase
  status: SyncStatus
  /** local changes not yet confirmed by the server */
  pending: number
  /** a sentence to show, when status is 'error' */
  error: string | null
  lastSyncedAt: number | null
  /** set while phase is 'choose': what this device and the account hold */
  join: core.JoinPlan | null
}

/** The device's data, as the engine sees it. The app passes useData; tests pass a second store. */
export interface LocalSide {
  /**
   * False once this data is no longer the engine's account's (someone else's recipes are showing: lib/accounts). The
   * engine then stops on the spot and touches nothing more, so one person's recipes never reach another's account.
   */
  live?(): boolean
  get(): Data
  subscribe(fn: () => void): () => void
  apply(patch: RemotePatch): void
  replace(data: Data): void
}

export interface KV {
  load<T>(key: string): Promise<T | undefined>
  save(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}

export interface SyncDeps {
  db: Firestore
  uid: string
  local: LocalSide
  kv: KV
  photos: PhotoIO
  now?: () => number
  online?: () => boolean
  /** quiet time after a local change before it is pushed */
  debounceMs?: number
  /** how long a pulled recipe waits for its photo before it is shown without it */
  photoWaitMs?: number
  /** how long a photo nobody uses stays on the server (Undo can still bring it back) */
  photoGcMs?: number
  /** What this engine keeps in step, and where (an account's own data unless said otherwise). */
  scope?: Partial<SyncScope>
}

/**
 * What one engine keeps in step. An account (the default): everything, under users/{uid}. An account in a household:
 * the same without the plan and list, which a second engine keeps in step under households/{hid}, shared with the
 * other members (lib/cloud/household).
 */
export interface SyncScope {
  /** whose bookkeeping it is (SyncState.uid): the account's uid, or the household's id */
  id: string
  /** the document the kinds' collections live under */
  root: readonly [string, string]
  /** the entity kinds it syncs */
  kinds: readonly core.Kind[]
  /** the account's settings document (users/{uid}/meta/settings) */
  settings: boolean
  /** recipe photos (users/{uid}/images) */
  photos: boolean
  /** where the bookkeeping is kept on this device */
  stateKey: string
  /** documents per batched write (the household's rules look one document up per write) */
  batchDocs: number
  /** the first sync: ask the person, or what to do */
  planJoin(local: Data, remote: Data): core.JoinPlan
  /** the data to continue with after the first sync */
  resolveJoin(local: Data, remote: Data, settings: core.SyncedSettings | null, mode: 'merge' | 'account'): Data
}

function scopeOf(uid: string, s: Partial<SyncScope> = {}): SyncScope {
  return {
    id: uid,
    root: ['users', uid],
    kinds: core.KINDS,
    settings: true,
    photos: true,
    stateKey: stateKey(s.id ?? uid),
    batchDocs: BATCH_DOCS,
    planJoin: core.planJoin,
    resolveJoin: core.resolveJoin,
    ...s,
  }
}

type Held = { t: number; data: Recipe }
type State = core.SyncState & { hold: Record<string, Held> }

const COLLECTION: Record<core.SyncKind, string> = {
  recipes: 'recipes',
  collections: 'collections',
  plan: 'plan',
  groceries: 'groceries',
  settings: 'meta',
}
/** Write order: cookbooks before the recipes filed in them, recipes before the plan and list that use them. */
const PUSH_ORDER: core.SyncKind[] = ['collections', 'recipes', 'plan', 'groceries', 'settings']
const BATCH_DOCS = 200
const BATCH_BYTES = 3_500_000
/** re-read a little behind the cursor: cheap insurance, applying is idempotent */
const CURSOR_SLACK_MS = 60_000
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000]
const PHOTO_GC_MS = 20_000
const MAX_DOWNLOADS = 4

export { stateKey }

export class SyncEngine {
  private readonly d: SyncDeps
  private readonly scope: SyncScope
  /** the scope's kinds, plus settings when it has them */
  private readonly kinds: readonly core.SyncKind[]
  private readonly now: () => number
  private readonly isOnline: () => boolean
  private st: State | null = null
  private snap: SyncSnapshot = { phase: 'idle', status: 'syncing', pending: 0, error: null, lastSyncedAt: null, join: null }
  private subs = new Set<(s: SyncSnapshot) => void>()
  private unsubs: (() => void)[] = []
  private listeners: (() => void)[] = []
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private inSync: Record<core.SyncKind, boolean> = { recipes: false, collections: false, plan: false, groceries: false, settings: false }
  private inflight = new Set<string>()
  private sending = false
  private again = false
  private applying = false
  private stopped = false
  private retries = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryFn: (() => void) | null = null
  private pushTimer: ReturnType<typeof setTimeout> | null = null
  private pushDeadline = 0
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private joinCtx: { state: State; data: Data; settings: core.SyncedSettings | null } | null = null
  /** recipes pulled before their photo: shown once it is stored (or after photoWaitMs) */
  private held = new Map<string, core.Remote>()
  private releases: core.Remote[] = []
  private downloads = new Map<string, Promise<boolean>>()
  private downloading = 0
  private queue: (() => void)[] = []
  private missingPhotos = new Set<string>()
  private badPhotos = new Set<string>()
  /** photo ids referenced at the last look, to spot the ones a local change let go of */
  private refs = new Set<string>()
  /** Counters for tests and diagnostics. */
  readonly stats = { docsWritten: 0, docsApplied: 0, photosUp: 0, photosDown: 0 }

  constructor(deps: SyncDeps) {
    this.d = deps
    this.scope = scopeOf(deps.uid, deps.scope)
    this.kinds = [...this.scope.kinds, ...(this.scope.settings ? (['settings'] as const) : [])]
    // Kinds outside the scope never hold the engine back.
    for (const k of core.SYNC_KINDS) this.inSync[k] = !this.kinds.includes(k)
    this.now = deps.now ?? Date.now
    this.isOnline = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
  }

  // -------------------------------------------------------------------------
  // Public
  // -------------------------------------------------------------------------

  get snapshot(): SyncSnapshot {
    return this.snap
  }

  subscribe(cb: (s: SyncSnapshot) => void): () => void {
    this.subs.add(cb)
    return () => this.subs.delete(cb)
  }

  /** Resumes where this device left off with this account, or joins it for the first time. */
  async start(): Promise<void> {
    if (typeof window !== 'undefined') {
      // Back online: whatever was waiting to retry (joining, a dropped listener, a push) goes now.
      const online = () => this.retryNow()
      window.addEventListener('online', online)
      this.unsubs.push(() => window.removeEventListener('online', online))
    }
    const saved = await this.d.kv.load<State>(this.scope.stateKey).catch(() => undefined)
    if (this.stopped) return
    if (core.isSyncState(saved, this.scope.id)) {
      this.st = { ...saved, hold: saved.hold ?? {} }
      this.run()
      return
    }
    await this.join()
  }

  /** The person's answer to the join question: add this phone's data to the account, or take the account's. */
  async choose(mode: 'merge' | 'account'): Promise<void> {
    const ctx = this.joinCtx
    if (!ctx || this.stopped) return
    this.joinCtx = null
    // Which of the account's photos this phone already has (looked up before anything changes).
    const onPhone = new Set<string>()
    for (const r of Object.values(ctx.data.recipes)) {
      const id = photoOf(r)
      if (id && !onPhone.has(id) && (await this.d.photos.read(id).catch(() => undefined))) onPhone.add(id)
    }
    if (this.gone()) return
    // From here on nothing awaits, so no local edit can slip in between reading the data and replacing it.
    const before = this.d.local.get()
    const next = this.outOfScope(this.scope.resolveJoin(before, ctx.data, ctx.settings, mode), before)
    const st = ctx.state
    // Account recipes whose photo isn't on this phone yet wait for it, rather than showing an empty cover
    // that never refreshes. They have no entry yet, so the first look at local data doesn't take them for deletions.
    const recipes = { ...next.recipes }
    for (const r of Object.values(recipes)) {
      const id = photoOf(r)
      const e = st.entries.recipes[r.id]
      if (!id || !e || e.d || e.h !== core.entityHash(r) || onPhone.has(id)) continue
      delete recipes[r.id]
      delete st.entries.recipes[r.id]
      st.hold[r.id] = { t: e.t, data: r }
    }
    this.st = st
    this.d.local.replace({ ...next, recipes })
    if (mode === 'account' && this.scope.photos) this.dropLocalPhotos(before, { ...next, recipes: next.recipes })
    this.persist(true)
    this.run()
  }

  /** Push now (skips the debounce). */
  flush(): Promise<void> {
    this.detect()
    return this.send()
  }

  /** Try again after an error. */
  retry(): void {
    if (this.stopped) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.retryFn = null
    this.retries = 0
    this.set({ error: null })
    if (this.snap.phase === 'joining') void this.join()
    else if (this.snap.phase === 'running') {
      this.relisten()
      this.schedulePush(0)
    }
  }

  /** Stops listening and pushing. With `save`, bookkeeping not yet written is saved first. */
  stop(save = true): void {
    if (this.stopped) return
    this.stopped = true
    for (const u of [...this.listeners.splice(0), ...this.unsubs.splice(0)]) u()
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.pushTimer) clearTimeout(this.pushTimer)
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
      if (save && this.st) void this.d.kv.save(this.scope.stateKey, this.st).catch(() => {})
    }
    this.snap = { ...this.snap, phase: 'stopped' }
    for (const cb of this.subs) cb(this.snap)
    this.subs.clear()
  }

  /** The data isn't this account's any more: stop without saving anything more (see LocalSide.live). */
  private gone(): boolean {
    if (this.stopped) return true
    if (!this.d.local.live || this.d.local.live()) return false
    this.stop(false)
    return true
  }

  /** Stops, and resolves once the bookkeeping is saved (switching accounts: the next start picks up from it). */
  async close(): Promise<void> {
    const st = this.st
    const running = !this.stopped
    this.stop(false)
    if (st && running) await this.d.kv.save(this.scope.stateKey, st).catch(() => {})
  }

  /** Forget this device's sync bookkeeping for the account (sign-out). The local data itself stays. */
  async forget(): Promise<void> {
    this.stop(false)
    await this.d.kv.remove(this.scope.stateKey).catch(() => {})
  }

  /** Resolves when nothing is pending, held or in flight and every listener is in step (tests, sign-out). */
  async settled(timeoutMs = 15_000): Promise<boolean> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      if (this.isSettled()) return true
      await new Promise((r) => setTimeout(r, 40))
    }
    return this.isSettled()
  }

  // -------------------------------------------------------------------------
  // Join
  // -------------------------------------------------------------------------

  private async join(): Promise<void> {
    this.set({ phase: 'joining', status: 'syncing', error: null })
    let account: { state: State; data: Data; settings: core.SyncedSettings | null }
    try {
      account = await this.fetchAccount()
    } catch (err) {
      if (this.stopped) return
      this.fail(err, () => void this.join())
      return
    }
    if (this.gone()) return
    this.retries = 0
    this.joinCtx = account
    const plan = this.scope.planJoin(this.inScope(this.d.local.get()), account.data)
    if (plan.ask) {
      this.set({ phase: 'choose', join: plan, status: 'syncing' })
      return
    }
    await this.choose(plan.auto)
  }

  /** Reads everything in the account once (from the server, never a cache). */
  private async fetchAccount() {
    const st: State = { ...core.emptyState(this.scope.id), hold: {} }
    const local = this.d.local.get()
    const data: Data = { version: 1, recipes: {}, collections: {}, plan: [], groceries: [], settings: local.settings }
    const kinds = this.scope.kinds
    const [snaps, settingsSnap] = await Promise.all([
      Promise.all(kinds.map((k) => getDocsFromServer(this.col(k)))),
      this.scope.settings ? getDocFromServer(this.settingsRef()) : Promise.resolve(null),
    ])
    kinds.forEach((kind, i) => {
      for (const s of snaps[i].docs) {
        const raw = s.data()
        st.cursors[kind] = Math.max(st.cursors[kind], millis(raw.syncedAt))
        const r = core.decode(kind, s.id, raw)
        if (!r) continue
        st.entries[kind][r.id] = r.del ? { h: null, t: r.t, d: 1 } : { h: r.h, t: r.t }
        if (r.del || !r.obj) continue
        if (kind === 'recipes' || kind === 'collections') (data[kind] as Record<string, core.Entity>)[r.id] = r.obj
        else (data[kind] as core.Entity[]).push(r.obj)
        // Photos of the account's recipes are on the server already.
        if (kind === 'recipes') {
          const p = photoOf(r.obj as Recipe)
          if (p) st.images[p] = 1
        }
      }
    })
    let settings: core.SyncedSettings | null = null
    if (settingsSnap?.exists()) {
      const r = core.decode('settings', 'settings', settingsSnap.data())
      if (r && !r.del && r.obj) {
        settings = r.obj as core.SyncedSettings
        st.entries.settings.settings = { h: r.h, t: r.t }
      }
    }
    return { state: st, data, settings }
  }

  // -------------------------------------------------------------------------
  // Running
  // -------------------------------------------------------------------------

  private run(): void {
    if (this.gone()) return
    const st = this.st!
    this.set({ phase: 'running', join: null })
    if (this.scope.photos) this.refs = core.imageIdsOf(this.d.local.get().recipes)
    this.unsubs.push(
      this.d.local.subscribe(() => {
        if (!this.applying) this.schedulePush()
      }),
    )
    this.listenAll()
    if (typeof window !== 'undefined') {
      const on = () => {
        this.updateStatus()
        this.schedulePush(0)
      }
      const off = () => this.updateStatus()
      window.addEventListener('online', on)
      window.addEventListener('offline', off)
      this.unsubs.push(() => {
        window.removeEventListener('online', on)
        window.removeEventListener('offline', off)
      })
    }
    for (const [id, h] of Object.entries(st.hold)) {
      const r = core.decode('recipes', id, { data: h.data, updatedAt: h.t, deleted: false })
      if (r) this.hold(r)
    }
    this.detect()
    this.updateStatus()
    this.schedulePush(0)
    if (this.scope.photos) this.later(() => void this.fetchMissingPhotos(), 1500)
  }

  private listenAll(): void {
    const st = this.st!
    for (const kind of this.scope.kinds) {
      const since = Timestamp.fromMillis(Math.max(0, st.cursors[kind] - CURSOR_SLACK_MS))
      const q = query(this.col(kind), where('syncedAt', '>', since))
      this.listeners.push(
        onSnapshot(q, { includeMetadataChanges: true }, (s) => this.onQuery(kind, s), (err) => this.onListenError(err)),
      )
    }
    if (this.scope.settings) {
      this.listeners.push(
        onSnapshot(this.settingsRef(), { includeMetadataChanges: true }, (s) => this.onSettings(s), (err) => this.onListenError(err)),
      )
    }
  }

  /** Rebuilds the listeners (after one failed), resuming from the cursors. */
  private relisten(): void {
    for (const u of this.listeners.splice(0)) u()
    for (const k of this.kinds) this.inSync[k] = false
    if (this.stopped || !this.st) return
    this.listenAll()
    this.updateStatus()
  }

  private onListenError(err: unknown): void {
    if (this.stopped) return
    // A dead listener: report, then rebuild them all after a pause.
    this.fail(err, () => this.relisten())
  }

  private onQuery(kind: core.Kind, s: QuerySnapshot<DocumentData>): void {
    if (this.stopped || !this.st) return
    const remotes: core.Remote[] = []
    for (const ch of s.docChanges({ includeMetadataChanges: true })) {
      // 'removed' only means a doc left the local view (our own pending write); nothing was deleted.
      if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue
      const raw = ch.doc.data()
      const at = millis(raw.syncedAt)
      if (at > this.st.cursors[kind]) this.st.cursors[kind] = at
      const r = core.decode(kind, ch.doc.id, raw)
      if (r) remotes.push(r)
    }
    this.inSync[kind] = !s.metadata.fromCache
    if (remotes.length) this.receive(kind, remotes)
    this.afterListen()
  }

  private onSettings(s: DocumentSnapshot<DocumentData>): void {
    if (this.stopped || !this.st) return
    if (s.exists() && !s.metadata.hasPendingWrites) {
      const r = core.decode('settings', 'settings', s.data())
      if (r && !r.del) this.receive('settings', [r])
    }
    this.inSync.settings = !s.metadata.fromCache
    this.afterListen()
  }

  private afterListen(): void {
    this.persist()
    this.updateStatus()
    if (this.allInSync()) this.schedulePush(0)
  }

  /** Remote versions in: judge each against ours, apply the winners in one store update. */
  private receive(kind: core.SyncKind, remotes: core.Remote[]): void {
    if (this.gone()) return
    const st = this.st!
    // Date our own unsynced edits first, so they are judged fairly.
    this.detect()
    const patch: RemotePatch = {}
    for (const r of remotes) {
      if (kind === 'recipes' && this.scope.photos) {
        const waiting = this.held.get(r.id)
        if (waiting && waiting.t >= r.t) continue
        if (waiting) this.unhold(r.id)
      }
      const e = st.entries[kind][r.id]
      const verdict = core.decide(e, r)
      if (verdict === 'ignore') continue
      if (verdict === 'ack') {
        if (e?.p && !this.inflight.has(kind + '/' + r.id)) delete e.p
        continue
      }
      if (kind === 'recipes' && this.scope.photos && !r.del && photoOf(r.obj as Recipe)) {
        this.hold(r)
        continue
      }
      this.put(patch, kind, r)
    }
    this.apply(patch)
  }

  /** Records a remote version as agreed and adds it to a patch. */
  private put(patch: RemotePatch, kind: core.SyncKind, r: core.Remote): void {
    const st = this.st!
    const e = st.entries[kind][r.id]
    const next: core.Entry = r.del ? { h: null, t: r.t, d: 1 } : { h: r.h, t: r.t }
    // Our older version is on its way to the server: once it lands, put this one back on top.
    if (e?.p && this.inflight.has(kind + '/' + r.id)) next.p = 1
    st.entries[kind][r.id] = next
    this.stats.docsApplied++
    if (kind === 'settings') {
      if (r.obj) patch.settings = r.obj as core.SyncedSettings
      return
    }
    const ch = (patch[kind] ??= {}) as { put?: core.Entity[]; del?: string[] }
    if (r.del) (ch.del ??= []).push(r.id)
    else (ch.put ??= []).push(r.obj!)
  }

  private apply(patch: RemotePatch): void {
    if (!Object.keys(patch).length) return
    const before = this.d.local.get().recipes
    this.applying = true
    try {
      this.d.local.apply(patch)
    } finally {
      this.applying = false
    }
    if (!this.scope.photos) {
      this.persist()
      this.updateStatus()
      return
    }
    const after = this.d.local.get().recipes
    // Photos let go of by remote changes: forget them here; the device that made the change removes them online.
    const now = core.imageIdsOf(after)
    for (const id of core.imageIdsOf(before)) {
      if (now.has(id)) continue
      delete this.st!.images[id]
      this.later(() => {
        if (!core.imageIdsOf(this.d.local.get().recipes).has(id)) void this.d.photos.remove(id).catch(() => {})
      }, 10_000)
    }
    this.refs = now
    this.persist()
    this.updateStatus()
  }

  // -------------------------------------------------------------------------
  // Photos
  // -------------------------------------------------------------------------

  private hold(r: core.Remote): void {
    const st = this.st!
    this.held.set(r.id, r)
    st.hold[r.id] = { t: r.t, data: r.obj as Recipe }
    this.persist()
    const id = photoOf(r.obj as Recipe)!
    let done = false
    const release = () => {
      if (done) return
      done = true
      if (this.held.get(r.id) === r) this.release(r)
    }
    void this.download(id).then(release, release)
    this.later(release, this.d.photoWaitMs ?? 20_000)
  }

  private unhold(id: string): void {
    this.held.delete(id)
    delete this.st!.hold[id]
  }

  private release(r: core.Remote): void {
    this.unhold(r.id)
    this.releases.push(r)
    // Photos tend to arrive together: apply them as one store update.
    if (this.releases.length === 1) this.later(() => this.applyReleases(), 60)
  }

  private applyReleases(): void {
    if (this.gone() || !this.st) return
    const batch = this.releases.splice(0)
    this.detect()
    const patch: RemotePatch = {}
    for (const r of batch) if (core.decide(this.st.entries.recipes[r.id], r) === 'apply') this.put(patch, 'recipes', r)
    this.apply(patch)
  }

  /** Makes sure a photo is on this device. Resolves true when it is. */
  private download(id: string): Promise<boolean> {
    let p = this.downloads.get(id)
    if (!p) {
      p = this.slot(async () => {
        if (await this.d.photos.read(id).catch(() => undefined)) return true
        if (this.missingPhotos.has(id)) return false
        const s = await getDocFromServer(this.photoRef(id))
        if (!s.exists()) {
          this.missingPhotos.add(id)
          return false
        }
        const v = s.data() as Partial<CloudPhoto>
        if (typeof v.data !== 'string') return false
        await this.d.photos.write(id, { data: v.data, type: v.type || 'image/jpeg', w: v.w ?? 0, h: v.h ?? 0 })
        if (this.st) this.st.images[id] = 1
        this.stats.photosDown++
        return true
      }).finally(() => this.downloads.delete(id))
      this.downloads.set(id, p)
    }
    return p
  }

  /** At most a few downloads at once. */
  private slot<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const go = () => {
        this.downloading++
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.downloading--
            this.queue.shift()?.()
          })
      }
      if (this.downloading < MAX_DOWNLOADS) go()
      else this.queue.push(go)
    })
  }

  /** Photos recipes use that this device doesn't have (an earlier download timed out): fetch them quietly. */
  private async fetchMissingPhotos(): Promise<void> {
    if (this.gone() || !this.isOnline()) return
    for (const id of core.imageIdsOf(this.d.local.get().recipes)) {
      if (this.stopped) return
      if (!(await this.d.photos.read(id).catch(() => undefined))) void this.download(id).catch(() => {})
    }
  }

  /** Uploads photos used by recipes that the server doesn't have yet. Resolves once they are confirmed. */
  private async uploadPhotos(): Promise<void> {
    if (this.gone() || !this.scope.photos) return
    const st = this.st!
    const want = [...core.imageIdsOf(this.d.local.get().recipes)].filter((id) => !st.images[id] && !this.badPhotos.has(id))
    if (!want.length) return
    const writes: Promise<void>[] = []
    for (const id of want) {
      const stored = await this.d.photos.read(id).catch(() => undefined)
      if (!stored) continue // not on this device: another device's photo, still downloading
      let photo: CloudPhoto
      try {
        photo = await encodePhoto(stored)
      } catch {
        this.badPhotos.add(id)
        continue
      }
      writes.push(
        setDoc(this.photoRef(id), { ...photo, updatedAt: this.now(), syncedAt: serverTimestamp() }).then(() => {
          st.images[id] = 1
          this.stats.photosUp++
        }),
      )
    }
    const results = await Promise.allSettled(writes)
    const failed = results.find((x): x is PromiseRejectedResult => x.status === 'rejected')
    if (failed) throw failed.reason
  }

  /** Photos a local change stopped using: delete them from the server after a grace period (Undo brings them back). */
  private collectPhotos(): void {
    const now = core.imageIdsOf(this.d.local.get().recipes)
    for (const id of this.refs) {
      if (now.has(id) || !this.st!.images[id]) continue
      this.later(() => {
        if (this.stopped || !this.st?.images[id]) return
        if (core.imageIdsOf(this.d.local.get().recipes).has(id)) return
        delete this.st.images[id]
        this.persist()
        void deleteDoc(this.photoRef(id)).catch(() => {})
      }, this.d.photoGcMs ?? PHOTO_GC_MS)
    }
    this.refs = now
  }

  // -------------------------------------------------------------------------
  // Push
  // -------------------------------------------------------------------------

  /** Dates local changes since the last look. */
  private detect(): void {
    if (!this.st || this.snap.phase !== 'running' || this.gone()) return
    if (core.detectLocal(this.st, this.d.local.get(), this.now(), this.kinds)) {
      if (this.scope.photos) this.collectPhotos()
      this.persist()
      this.updateStatus()
    }
  }

  /** Debounced push: waits for a quiet moment, but a steady stream of edits still goes out every few seconds. */
  private schedulePush(ms = this.d.debounceMs ?? 700): void {
    if (this.stopped) return
    const now = Date.now()
    if (this.pushTimer) {
      clearTimeout(this.pushTimer)
      ms = Math.max(0, Math.min(ms, this.pushDeadline - now))
    } else this.pushDeadline = now + Math.max(ms, 3000)
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      this.detect()
      void this.send()
    }, ms)
  }

  private canSend(): boolean {
    return !this.gone() && this.snap.phase === 'running' && this.isOnline() && this.allInSync()
  }

  private async send(): Promise<void> {
    if (this.sending) {
      this.again = true
      return
    }
    if (!this.canSend() || this.retryTimer) return
    this.sending = true
    try {
      do {
        this.again = false
        await this.uploadPhotos()
        for (let batch = this.collect(); batch.length; batch = this.collect()) await this.write(batch)
      } while (this.again && this.canSend())
      this.retries = 0
      if (this.snap.error) this.set({ error: null })
    } catch (err) {
      this.fail(err, () => this.schedulePush(0))
    } finally {
      this.sending = false
      this.updateStatus()
    }
  }

  private collect(): { kind: core.SyncKind; id: string; e: core.Entry; obj: core.Entity | null }[] {
    if (this.gone()) return []
    const st = this.st!
    const local = this.d.local.get()
    const out: { kind: core.SyncKind; id: string; e: core.Entry; obj: core.Entity | null }[] = []
    let bytes = 0
    for (const kind of PUSH_ORDER) {
      if (!this.kinds.includes(kind)) continue
      const have = core.entitiesOf(local, kind)
      for (const [id, e] of Object.entries(st.entries[kind])) {
        if (!e.p || this.inflight.has(kind + '/' + id)) continue
        const obj = e.d ? null : (have.get(id) ?? null)
        if (!e.d && !obj) continue
        bytes += obj ? approxSize(obj) : 64
        out.push({ kind, id, e: { ...e }, obj })
        if (out.length >= this.scope.batchDocs || bytes >= BATCH_BYTES) return out
      }
    }
    return out
  }

  private async write(items: { kind: core.SyncKind; id: string; e: core.Entry; obj: core.Entity | null }[]): Promise<void> {
    const st = this.st!
    const batch = writeBatch(this.d.db)
    for (const it of items) batch.set(this.ref(it.kind, it.id), { ...core.encode(it.obj, it.e.t), syncedAt: serverTimestamp() })
    const keys = items.map((it) => it.kind + '/' + it.id)
    keys.forEach((k) => this.inflight.add(k))
    this.updateStatus()
    try {
      await batch.commit()
    } catch (err) {
      if (toCloudError(err).code !== 'invalid-argument') throw err
      keys.forEach((k) => this.inflight.delete(k))
      // One document the server won't take (too big): find it, park it, send the rest.
      if (items.length > 1) {
        for (const it of items) await this.write([it])
        return
      }
      const e = st.entries[items[0].kind][items[0].id]
      if (e && e.t === items[0].e.t) {
        delete e.p
        e.b = 1
      }
      this.persist()
      return
    } finally {
      keys.forEach((k) => this.inflight.delete(k))
    }
    for (const it of items) {
      const e = st.entries[it.kind][it.id]
      if (!e) continue
      if (e.t === it.e.t && e.h === it.e.h && !!e.d === !!it.e.d) delete e.p
      // Changed meanwhile (a local edit, or a newer remote version): that one still has to go out.
      else e.p = 1
    }
    this.stats.docsWritten += items.length
    this.persist()
  }

  // -------------------------------------------------------------------------
  // Status, errors, persistence
  // -------------------------------------------------------------------------

  private allInSync(): boolean {
    return this.kinds.every((k) => this.inSync[k])
  }

  private pendingCount(): number {
    if (!this.st) return 0
    let n = this.held.size
    for (const k of this.kinds) for (const e of Object.values(this.st.entries[k])) if (e.p) n++
    return n
  }

  private isSettled(): boolean {
    return (
      this.snap.phase === 'running' &&
      this.allInSync() &&
      this.pendingCount() === 0 &&
      this.inflight.size === 0 &&
      this.held.size === 0 &&
      this.releases.length === 0 &&
      !this.sending &&
      !this.pushTimer
    )
  }

  private updateStatus(): void {
    if (this.stopped) return
    const pending = this.pendingCount()
    let status: SyncStatus
    if (this.snap.error) status = 'error'
    else if (!this.isOnline()) status = 'offline'
    else if (this.snap.phase !== 'running' || pending || this.inflight.size || !this.allInSync()) status = 'syncing'
    else status = 'synced'
    const lastSyncedAt = status === 'synced' && this.snap.status !== 'synced' ? this.now() : this.snap.lastSyncedAt
    if (status !== this.snap.status || pending !== this.snap.pending || lastSyncedAt !== this.snap.lastSyncedAt) {
      this.set({ status, pending, lastSyncedAt })
    }
  }

  private fail(err: unknown, retry: () => void): void {
    const e = toCloudError(err)
    const offline = !this.isOnline() || e.code === 'unavailable' || e.code === 'cloud/offline'
    this.set({ error: offline ? null : e.message })
    this.updateStatus()
    if (this.retryTimer) return
    const ms = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
    this.retryFn = retry
    this.retryTimer = setTimeout(() => this.retryNow(), ms)
  }

  private retryNow(): void {
    const fn = this.retryFn
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.retryFn = null
    if (this.stopped || !fn) return
    this.set({ error: null })
    fn()
  }

  private persist(now = false): void {
    if (!this.st || this.stopped) return
    if (this.persistTimer) clearTimeout(this.persistTimer)
    const save = () => {
      this.persistTimer = null
      if (this.st) void this.d.kv.save(this.scope.stateKey, this.st).catch(() => {})
    }
    // A little after the store's own save (250 ms), so a saved cursor never runs ahead of saved data.
    if (now) save()
    else this.persistTimer = setTimeout(save, 800)
  }

  private dropLocalPhotos(before: Data, after: Data): void {
    const keep = core.imageIdsOf(after.recipes)
    for (const id of core.imageIdsOf(before.recipes)) {
      if (!keep.has(id)) this.later(() => void this.d.photos.remove(id).catch(() => {}), 10_000)
    }
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t)
      if (!this.gone()) fn()
    }, ms)
    this.timers.add(t)
  }

  private set(patch: Partial<SyncSnapshot>): void {
    this.snap = { ...this.snap, ...patch }
    for (const cb of this.subs) cb(this.snap)
  }

  private ref(kind: core.SyncKind, id: string) {
    return kind === 'settings' ? this.settingsRef() : doc(this.col(kind), id)
  }
  private col(kind: core.Kind) {
    return collection(this.d.db, this.scope.root[0], this.scope.root[1], COLLECTION[kind])
  }
  /** The data as this engine's first sync weighs it: kinds outside the scope left out. */
  private inScope(d: Data): Data {
    const k = this.scope.kinds
    if (k.length === core.KINDS.length) return d
    return {
      ...d,
      recipes: k.includes('recipes') ? d.recipes : {},
      collections: k.includes('collections') ? d.collections : {},
      plan: k.includes('plan') ? d.plan : [],
      groceries: k.includes('groceries') ? d.groceries : [],
    }
  }
  /** After the first sync: kinds outside the scope stay as they were here (another engine keeps them). */
  private outOfScope(next: Data, before: Data): Data {
    const k = this.scope.kinds
    if (k.length === core.KINDS.length && this.scope.settings) return next
    return {
      ...next,
      recipes: k.includes('recipes') ? next.recipes : before.recipes,
      collections: k.includes('collections') ? next.collections : before.collections,
      plan: k.includes('plan') ? next.plan : before.plan,
      groceries: k.includes('groceries') ? next.groceries : before.groceries,
      settings: this.scope.settings ? next.settings : before.settings,
    }
  }
  private settingsRef() {
    return doc(this.d.db, 'users', this.d.uid, 'meta', 'settings')
  }
  private photoRef(id: string) {
    return doc(this.d.db, 'users', this.d.uid, 'images', id)
  }
}

function photoOf(r: Recipe | null | undefined): string | null {
  return r?.image?.startsWith('img:') ? r.image.slice(4) : null
}

function millis(v: unknown): number {
  return v instanceof Timestamp ? v.toMillis() : 0
}

function approxSize(obj: object): number {
  try {
    return JSON.stringify(obj).length
  } catch {
    return 4096
  }
}
