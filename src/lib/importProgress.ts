// One progress model for every recipe import: the full-screen "Importing" screen (shared and pasted links) and the
// in-page overlay of the recipe browser (lib/browser.ts) both draw what this computes.
//
// - Stages are weighted slices of the bar (PLANS). A stage that is skipped (no AI, no photo) is jumped over smoothly.
// - Inside a stage the bar creeps on its own, fast at first and then slower and slower, so a slow page never looks
//   stuck, and it never reaches the end of the stage before the stage is really over. If a stage runs long it borrows
//   room from the stages after it, and those are squeezed into what is left: the bar never moves backwards.
// - Events (a stage starting, an item found) are paced: each waits a moment after the one before it, so "Title",
//   "Ingredients 9", "Steps 6" tick in one by one even when the parser finds them all in the same millisecond.
// - The shown value follows the target with an exponential ease, so every jump glides.
//
// Pure and clock-driven (`now` is passed in), so it is tested without timers and sampled from rAF or setInterval.

export type StageId = 'page' | 'fetch' | 'video' | 'caption' | 'ai' | 'read' | 'ingredients' | 'steps' | 'photo'
export type PlanId = 'link' | 'video' | 'page' | 'ai'
export type ItemId = 'title' | 'photo' | 'ingredients' | 'steps'

/** Something the importer found (ok) or looked for and didn't find (ok: false). */
export interface FoundItem {
  id: ItemId
  ok: boolean
  count?: number
}

export interface ProgressSnapshot {
  /** 0..1, eased, never decreasing */
  value: number
  stage: StageId | 'done'
  /** what is happening now, e.g. "Reading the recipe card" (no trailing ellipsis) */
  label: string
  /** found so far, in the order they were found */
  items: FoundItem[]
  /** the bar is full and every event has been shown */
  done: boolean
}

export const STAGE_LABELS: Record<StageId | 'done', string> = {
  page: 'Reading the page',
  fetch: 'Fetching the page',
  video: 'Opening the post',
  caption: 'Reading the caption',
  ai: 'Reading it with AI',
  read: 'Reading the recipe card',
  ingredients: 'Finding ingredients',
  steps: 'Reading the steps',
  photo: 'Saving the photo',
  done: 'Got it',
}

/** How long each stage usually takes (ms): the creep reaches the end of its slice at about this time. */
const EXPECT: Record<StageId, number> = {
  page: 450,
  fetch: 2600,
  video: 2800,
  caption: 1200,
  ai: 9000,
  read: 380,
  ingredients: 320,
  steps: 320,
  photo: 1600,
}

/** Stages in order, with the share of the bar each one gets. */
export const PLANS: Record<PlanId, [StageId, number][]> = {
  // a recipe site fetched by the app
  link: [['fetch', 42], ['read', 10], ['ingredients', 12], ['steps', 12], ['photo', 20]],
  // TikTok, Instagram, YouTube: the post, its caption, maybe Claude, then the card
  video: [['video', 28], ['caption', 10], ['ai', 22], ['read', 6], ['ingredients', 8], ['steps', 8], ['photo', 14]],
  // the recipe browser: the page is already here, the app only reads it
  page: [['page', 12], ['read', 22], ['ingredients', 18], ['steps', 18], ['photo', 26]],
  // Claude reading text or screenshots
  ai: [['ai', 62], ['read', 4], ['ingredients', 9], ['steps', 9], ['photo', 12]],
}

/** Part of the bar the stages share; the rest fills when the import completes. */
const CAP = 0.96
/** The creep's ceiling: never reached before complete(). */
const HARD = 0.995
/** Pauses between events (ms), by the kind of the event before. */
const DWELL = { stage: 150, item: 190, complete: 0 }
/** Time constant of the follow ease (ms). */
const FOLLOW = 110
/** After complete(), how long until the bar reads as full. */
const FINISH_MS = 420

type Event = { kind: 'stage'; id: StageId } | { kind: 'item'; item: FoundItem } | { kind: 'complete' }

export class ImportProgress {
  readonly plan: PlanId
  private stages: { id: StageId; start: number; end: number }[]
  private queue: { ev: Event; at: number }[] = []
  /** when the last queued event is (or was) applied, and what kind it was */
  private lastAt: number
  private lastKind: Event['kind'] = 'stage'

  // live state
  private index = -1
  private stageStart = 0
  /** remapping of the planned bar after an overrun: planned v >= pivot shows as base + (v - pivot) * scale */
  private pivot = 0
  private base = 0
  private scale = 1
  private items: FoundItem[] = []
  private completeAt: number | null = null
  private shown = 0
  private sampledAt: number

  constructor(plan: PlanId, now: number) {
    this.plan = plan
    const total = PLANS[plan].reduce((s, [, w]) => s + w, 0)
    let at = 0
    this.stages = PLANS[plan].map(([id, w]) => {
      const start = (at / total) * CAP
      at += w
      return { id, start, end: (at / total) * CAP }
    })
    this.lastAt = now - 10_000
    this.sampledAt = now
  }

  /** A stage begins. Stages earlier than the current one (or not in the plan) are ignored. */
  stage(id: StageId, now: number) {
    this.enqueue({ kind: 'stage', id }, now)
  }

  /** Something was found (or found missing). A second report of the same item replaces the first. */
  item(item: FoundItem, now: number) {
    this.enqueue({ kind: 'item', item }, now)
  }

  /** Everything is done: the bar fills once the queued events have been shown. */
  complete(now: number) {
    this.enqueue({ kind: 'complete' }, now)
  }

  /** When the bar will be full, or null before complete() was called. */
  doneAt(): number | null {
    const c = this.queue.find((q) => q.ev.kind === 'complete')
    if (c) return c.at + FINISH_MS
    return this.completeAt === null ? null : this.completeAt + FINISH_MS
  }

  sample(now: number): ProgressSnapshot {
    while (this.queue.length && this.queue[0].at <= now) {
      const { ev, at } = this.queue.shift()!
      this.apply(ev, at)
    }
    const target = this.target(now)
    const dt = Math.max(0, now - this.sampledAt)
    this.sampledAt = Math.max(this.sampledAt, now)
    if (dt > 0 && target > this.shown) {
      this.shown += (target - this.shown) * (1 - Math.exp(-dt / FOLLOW))
    }
    const finished = this.completeAt !== null && now >= this.completeAt + FINISH_MS
    if (finished) this.shown = 1
    const stage = this.completeAt !== null ? 'done' : this.index >= 0 ? this.stages[this.index].id : this.stages[0].id
    return {
      value: Math.min(1, this.shown),
      stage,
      label: STAGE_LABELS[stage],
      items: this.items.slice(),
      done: finished && this.queue.length === 0,
    }
  }

  private enqueue(ev: Event, now: number) {
    const at = Math.max(now, this.lastAt + DWELL[this.lastKind])
    this.queue.push({ ev, at })
    this.lastAt = at
    this.lastKind = ev.kind
  }

  private apply(ev: Event, at: number) {
    if (ev.kind === 'complete') {
      this.completeAt ??= at
      return
    }
    if (ev.kind === 'item') {
      const i = this.items.findIndex((x) => x.id === ev.item.id)
      if (i === -1) this.items.push(ev.item)
      else this.items[i] = ev.item
      return
    }
    const next = this.stages.findIndex((s) => s.id === ev.id)
    if (next <= this.index || this.completeAt !== null) return
    // Never backwards: if the bar is already past where this stage was planned to start (an earlier stage ran long),
    // the rest of the plan is squeezed into the room that is left.
    const planned = this.stages[next].start
    const here = Math.max(this.shown, this.target(at))
    if (here > this.map(planned)) {
      this.pivot = planned
      this.base = here
      this.scale = (CAP - here) / Math.max(1e-6, CAP - planned)
    }
    this.index = next
    this.stageStart = at
  }

  private map(v: number) {
    return v >= this.pivot ? this.base + (v - this.pivot) * this.scale : v
  }

  private target(now: number): number {
    if (this.completeAt !== null && now >= this.completeAt) return 1
    if (this.index < 0) return 0
    const s = this.stages[this.index]
    const start = this.map(s.start)
    const end = this.map(s.end)
    const ceiling = end + (HARD - end) * 0.5
    const reach = ceiling - start
    if (reach <= 0) return start
    // 1 - e^(-t/(T*k)) reaches the end of the slice at t = T, then keeps creeping toward the ceiling.
    const k = -1 / Math.log(1 - Math.min(0.999, (end - start) / reach))
    const t = Math.max(0, now - this.stageStart)
    return start + reach * (1 - Math.exp(-t / (EXPECT[s.id] * k)))
  }
}

/** "Ingredients" / "Steps 6" / "No steps" style labels for found items (UI and overlay). */
export function itemLabel(item: FoundItem): string {
  const name = ITEM_NAMES[item.id]
  return item.ok ? name : `No ${name.toLowerCase()}`
}

export const ITEM_NAMES: Record<ItemId, string> = {
  title: 'Title',
  photo: 'Photo',
  ingredients: 'Ingredients',
  steps: 'Steps',
}

/** The four slots, in the order they are shown. */
export const ITEM_ORDER: ItemId[] = ['title', 'photo', 'ingredients', 'steps']
