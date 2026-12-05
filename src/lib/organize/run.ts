// One organizing run for the review sheet: suggestions on the device at once, and with an Anthropic key, Claude's
// (merged batch by batch, the device's standing in for any batch that fails). Either way every recipe leaves with at
// least one cookbook pre-selected.
import type { Collection, ID, Recipe } from '../../types'
import { suggestOffline, MAX_IDEAS, type Idea, type Pick, type Plan, type Suggestions } from './offline'
import { SURE } from './score'
import { norm } from './text'

export interface Outcome extends Suggestions {
  source: 'claude' | 'device'
  /** something to tell the cook about how it went (Claude missed some, the key was refused), or null */
  note: string | null
}

export interface RunInput {
  ids: ID[]
  recipes: Record<ID, Recipe>
  collections: Record<ID, Collection>
  apiKey?: string
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}

/** Colours for new cookbooks Claude proposes, in turn, skipping ones already on the shelf. */
const IDEA_COLORS = ['#4fc3ee', '#c879ff', '#3fcfa6', '#f2c879', '#ff7ab8', '#6f8cff', '#9ccc65', '#ff8a7a']

export const ideaKey = (from: Idea['from'], name: string) => `${from === 'claude' ? 'ai' : 'dev'}-${norm(name).replace(/ /g, '-')}`

/** Offline ideas keyed like Claude's, so the two can be merged by name. */
function keyed(s: Suggestions): Suggestions {
  const remap = new Map<string, string>()
  const ideas = s.ideas.map((i) => {
    const key = ideaKey('device', i.name)
    remap.set(`new:${i.key}`, `new:${key}`)
    return { ...i, key }
  })
  const fix = (p: Pick) => (remap.has(p.id) ? { ...p, id: remap.get(p.id)! } : p)
  const plans: Record<ID, Plan> = {}
  for (const [id, p] of Object.entries(s.plans)) plans[id] = { ...p, picks: p.picks.map(fix), alternatives: p.alternatives.map(fix) }
  return { plans, ideas }
}

export async function organize({ ids, recipes, collections, apiKey, onProgress, signal }: RunInput): Promise<Outcome> {
  const device = keyed(suggestOffline(ids, recipes, collections))
  if (!apiKey?.trim() || !ids.length) return { ...device, source: 'device', note: null }

  const { organizeWithClaude } = await import('./claude')
  let answer
  try {
    answer = await organizeWithClaude({ apiKey, ids, recipes, collections, signal, onBatch: (done, total) => onProgress?.(done, total) })
  } catch (e) {
    if (signal?.aborted) throw e
    const why = e instanceof Error ? e.message : 'Claude couldn’t be reached.'
    return { ...device, source: 'device', note: `${why} These suggestions were made on your phone.` }
  }

  // Claude's new cookbooks across batches, merged by name, the biggest first.
  const ideaMap = new Map<string, Idea>()
  const used = new Set(Object.values(collections).map((c) => c.color.toLowerCase()))
  for (const b of answer.batches) {
    for (const i of b?.ideas ?? []) {
      const key = ideaKey('claude', i.name)
      const cur = ideaMap.get(key)
      if (cur) cur.recipeIds = [...new Set([...cur.recipeIds, ...i.recipeIds])]
      else ideaMap.set(key, { key, name: i.name, icon: i.icon, color: '', recipeIds: [...i.recipeIds], from: 'claude' })
    }
  }
  const claudeIdeas = [...ideaMap.values()].sort((a, b) => b.recipeIds.length - a.recipeIds.length).slice(0, MAX_IDEAS)
  let c = 0
  for (const i of claudeIdeas) {
    const free = IDEA_COLORS.filter((x) => !used.has(x))
    i.color = (free.length ? free : IDEA_COLORS)[c++ % (free.length || IDEA_COLORS.length)]
    used.add(i.color)
  }
  const ideaOf = new Map<ID, Idea>()
  for (const i of claudeIdeas) for (const id of i.recipeIds) if (!ideaOf.has(id)) ideaOf.set(id, i)
  // a recipe sits in one proposed cookbook
  for (const i of claudeIdeas) i.recipeIds = i.recipeIds.filter((id) => ideaOf.get(id) === i)

  const assigned = new Map<ID, { id: ID; confidence: number }[]>()
  const answered = new Set<ID>()
  for (const b of answer.batches) {
    if (!b) continue
    for (const [rid, picks] of Object.entries(b.assignments)) {
      answered.add(rid)
      assigned.set(rid, picks.filter((p) => !recipes[rid]?.collectionIds.includes(p.id)))
    }
    for (const i of b.ideas) for (const rid of i.recipeIds) answered.add(rid)
  }

  const plans: Record<ID, Plan> = {}
  const ideas: Idea[] = [...claudeIdeas]
  let missed = 0
  for (const id of ids) {
    if (!recipes[id]) continue
    const fallback = device.plans[id]
    const picks = assigned.get(id) ?? []
    const idea = ideaOf.get(id)
    const offlineAlts = [...(fallback?.picks ?? []), ...(fallback?.alternatives ?? [])].filter((p) => !p.id.startsWith('new:'))
    const alts = (taken: string[]) => dedupe([...picks.map((p) => ({ id: p.id, confidence: p.confidence })), ...offlineAlts]).filter((p) => !taken.includes(p.id)).slice(0, 2)
    if (idea) {
      const also = picks.filter((p) => p.confidence >= SURE).slice(0, 1)
      const chosen = [{ id: `new:${idea.key}`, confidence: 0.75 }, ...also]
      plans[id] = { recipeId: id, picks: chosen, guess: false, alternatives: alts(chosen.map((p) => p.id)) }
      continue
    }
    const sure = picks.filter((p) => p.confidence >= SURE).slice(0, 2)
    if (sure.length) {
      plans[id] = { recipeId: id, picks: sure, guess: false, alternatives: alts(sure.map((p) => p.id)) }
      continue
    }
    if (picks.length) {
      plans[id] = { recipeId: id, picks: [picks[0]], guess: true, alternatives: alts([picks[0].id]) }
      continue
    }
    // Claude didn't answer for it (a failed batch, or left out): the device's suggestion.
    if (!answered.has(id)) missed++
    if (fallback) {
      plans[id] = fallback
      for (const p of fallback.picks) {
        if (!p.id.startsWith('new:')) continue
        const dev = device.ideas.find((i) => `new:${i.key}` === p.id)
        if (!dev) continue
        const same = ideas.find((i) => norm(i.name) === norm(dev.name))
        if (same) {
          plans[id] = { ...fallback, picks: fallback.picks.map((x) => (x.id === p.id ? { ...x, id: `new:${same.key}` } : x)) }
          if (!same.recipeIds.includes(id)) same.recipeIds.push(id)
        } else {
          let mine = ideas.find((i) => i.key === dev.key)
          if (!mine) ideas.push((mine = { ...dev, recipeIds: [] }))
          if (!mine.recipeIds.includes(id)) mine.recipeIds.push(id)
        }
      }
    }
  }
  const note = missed ? `Claude couldn’t sort ${missed === 1 ? 'one recipe' : `${missed} recipes`}, so ${missed === 1 ? 'it was' : 'those were'} sorted on your phone.${answer.errors[0] ? ' ' + answer.errors[0] : ''}` : null
  return { plans, ideas: ideas.filter((i) => i.recipeIds.length), source: 'claude', note }
}

function dedupe(list: Pick[]): Pick[] {
  const seen = new Set<string>()
  return list.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
}
