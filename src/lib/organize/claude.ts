// Organizing with Claude: compact summaries of the recipes and the cookbooks (with a few titles already in each, so
// Claude learns what this cook means by "Date night"), structured assignments back, in batches of about 60. Uses the
// user's own Anthropic key, stored only on this device. Loaded only when someone organizes with a key.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Collection, ID, Recipe } from '../../types'
import { COLLECTION_ICONS } from '../../components/CollectionIcon'
import { totalMinutes } from '../format'
import { norm } from './text'

const MODEL = 'claude-opus-5-5'
/** Recipes per request. */
export const BATCH = 60
/** Requests at once. */
const PARALLEL = 3

const ICONS = Object.keys(COLLECTION_ICONS) as [string, ...string[]]

const Answer = z.object({
  assignments: z
    .array(
      z.object({
        recipe: z.string().describe('a recipe id from the list, e.g. "r12"'),
        cookbooks: z
          .array(
            z.object({
              id: z.string().describe('a cookbook id from the list, e.g. "c3"'),
              confidence: z.enum(['high', 'medium', 'low']).describe('high: clearly belongs; medium: probably; low: a best guess'),
            }),
          )
          .describe('best first, at most two; empty only when the recipe goes in a new cookbook you propose'),
      }),
    )
    .describe('one entry for every recipe in the list'),
  newCookbooks: z
    .array(
      z.object({
        name: z.string().describe('short and plain, in the style of the existing names, e.g. "Soups & stews"'),
        icon: z.enum(ICONS),
        recipes: z.array(z.string()).describe('ids of the recipes in this batch that belong in it'),
      }),
    )
    .describe('at most three; usually none'),
})

export const SYSTEM = `You sort a home cook's recipes into their cookbooks in Igloo Eats, a recipe app. The cookbooks are the cook's own collections. Learn what each one means from its name and from the example recipes already in it: "Date night", "Comfort food" or "Mum's classics" mean whatever this cook's examples show.

- For every recipe in the list, choose the cookbooks it belongs in, best first, at most two. Use only cookbook ids from the list.
- Every recipe must end up in at least one cookbook. When none fits well, give your best guess with low confidence, or put it in a new cookbook.
- Confidence: high when it clearly belongs, medium when it probably does, low for a best guess.
- Propose a new cookbook only for a group of at least three recipes in this list that fit no existing cookbook well, such as "Soups & stews" or "Drinks". At most three, never one that means the same as an existing cookbook. Short, plain names in the style of the existing ones.
- A recipe's "in" lists cookbooks it is already in: suggest only cookbooks it is not in yet.`

export class OrganizeError extends Error {}

export interface ClaudeIdea {
  name: string
  icon: string
  recipeIds: ID[]
}

export interface ClaudeBatch {
  /** recipe id -> [cookbook id, confidence 0..1] best first */
  assignments: Record<ID, { id: ID; confidence: number }[]>
  ideas: ClaudeIdea[]
}

const CONFIDENCE = { high: 0.9, medium: 0.7, low: 0.4 } as const

/** One recipe as Claude sees it: just enough to tell what it is. */
export function summary(r: Recipe, key: string, cookbookKey: (id: ID) => string | null) {
  const desc = (r.description ?? '').replace(/\s+/g, ' ').trim()
  const minutes = totalMinutes(r)
  const inBooks = r.collectionIds.map(cookbookKey).filter((x): x is string => !!x)
  return {
    id: key,
    title: r.title,
    ...(desc ? { about: desc.length > 160 ? desc.slice(0, 157).trimEnd() + '...' : desc } : {}),
    ...(r.tags?.length ? { tags: r.tags.slice(0, 8) } : {}),
    ...(r.cuisine ? { cuisine: r.cuisine } : {}),
    ...(r.course ? { course: r.course } : {}),
    ...(minutes ? { minutes } : {}),
    ingredients: (r.ingredients ?? []).slice(0, 8).map((i) => i.name || i.raw).filter(Boolean),
    ...(inBooks.length ? { in: inBooks } : {}),
  }
}

/** The cookbooks with up to five titles already in each (newest first). */
export function cookbookList(collections: Collection[], recipes: Recipe[]) {
  return collections.map((c, i) => ({
    id: `c${i + 1}`,
    name: c.name,
    examples: recipes
      .filter((r) => r.collectionIds.includes(c.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5)
      .map((r) => r.title),
  }))
}

export interface ClaudeInput {
  apiKey: string
  ids: ID[]
  recipes: Record<ID, Recipe>
  collections: Record<ID, Collection>
  /** after each batch: recipes done so far, and that batch's answer (null when it failed) */
  onBatch?: (done: number, total: number, batch: ClaudeBatch | null, ids: ID[], error: string | null) => void
  signal?: AbortSignal
}

/**
 * Asks Claude for every recipe in `ids`, a few batches at once. Resolves with one answer per batch (null where a
 * batch failed, with its message); throws OrganizeError only when nothing could be done at all (no key, a refused
 * key, no connection on the first batch).
 */
export async function organizeWithClaude({ apiKey, ids, recipes, collections, onBatch, signal }: ClaudeInput): Promise<{ batches: (ClaudeBatch | null)[]; errors: string[] }> {
  if (!apiKey.trim()) throw new OrganizeError('Add your Anthropic API key in Settings to organize with Claude.')
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 })
  const cols = Object.values(collections).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
  const all = Object.values(recipes)
  const books = cookbookList(cols, all)
  const keyOf = new Map(cols.map((c, i) => [c.id, `c${i + 1}`]))
  const idOf = new Map(cols.map((c, i) => [`c${i + 1}`, c.id]))
  const batches: ID[][] = []
  const list = ids.filter((id) => recipes[id])
  for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH))

  const results: (ClaudeBatch | null)[] = new Array(batches.length).fill(null)
  const errors: string[] = []
  const proposed: string[] = []
  let done = 0
  let next = 0
  let fatal: unknown = null

  const one = async (b: number) => {
    const batch = batches[b]
    const rkey = new Map(batch.map((id, i) => [`r${i + 1}`, id]))
    const lines = batch.map((id, i) => JSON.stringify(summary(recipes[id], `r${i + 1}`, (c) => keyOf.get(c) ?? null)))
    const text = [
      `Cookbooks:\n${books.map((c) => JSON.stringify(c)).join('\n')}`,
      proposed.length ? `New cookbooks proposed for other recipes so far (reuse these exact names when they fit): ${proposed.join(', ')}` : '',
      `Recipes to sort (${batch.length}):\n${lines.join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n\n')
    let message
    try {
      message = await client.beta.messages.parse(
        {
          model: MODEL,
          max_tokens: 16000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: SYSTEM,
          output_config: { effort: 'low', format: betaZodOutputFormat(Answer) },
          messages: [{ role: 'user', content: text }],
        },
        { signal },
      )
    } catch (e) {
      if (isFatal(e)) fatal ??= e
      errors.push(friendlyError(e))
      done += batch.length
      onBatch?.(done, list.length, null, batch, friendlyError(e))
      return
    }
    const out = message.parsed_output
    const answer = out && message.stop_reason !== 'refusal' ? validate(out, rkey, idOf, cols) : null
    if (!answer) errors.push(message.stop_reason === 'refusal' ? 'Claude passed on some recipes.' : 'Some answers came back garbled.')
    else for (const idea of answer.ideas) if (!proposed.some((p) => norm(p) === norm(idea.name))) proposed.push(idea.name)
    results[b] = answer
    done += batch.length
    onBatch?.(done, list.length, answer, batch, answer ? null : errors[errors.length - 1])
  }

  const worker = async () => {
    while (next < batches.length && !fatal && !signal?.aborted) await one(next++)
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, worker))
  if (signal?.aborted) throw new OrganizeError('Stopped.')
  if (fatal && results.every((r) => !r)) throw new OrganizeError(friendlyError(fatal))
  return { batches: results, errors }
}

/** Claude's answer with only real ids kept: recipes of this batch, existing cookbooks, sensible new names. */
export function validate(
  out: z.infer<typeof Answer>,
  rkey: Map<string, ID>,
  idOf: Map<string, ID>,
  cols: Collection[],
): ClaudeBatch {
  const assignments: ClaudeBatch['assignments'] = {}
  for (const a of out.assignments ?? []) {
    const rid = rkey.get(a.recipe?.trim())
    if (!rid) continue
    const seen = new Set<ID>()
    const picks: { id: ID; confidence: number }[] = []
    for (const c of a.cookbooks ?? []) {
      const cid = idOf.get(c.id?.trim())
      if (!cid || seen.has(cid) || picks.length >= 2) continue
      seen.add(cid)
      picks.push({ id: cid, confidence: CONFIDENCE[c.confidence] ?? CONFIDENCE.low })
    }
    assignments[rid] = [...(assignments[rid] ?? []), ...picks].slice(0, 2)
  }
  const names = new Map(cols.map((c) => [norm(c.name), c.id]))
  const ideas: ClaudeIdea[] = []
  for (const n of out.newCookbooks ?? []) {
    const name = n.name?.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!name) continue
    const recipeIds = [...new Set((n.recipes ?? []).map((k) => rkey.get(k?.trim())).filter((x): x is ID => !!x))]
    if (!recipeIds.length) continue
    // "New" cookbook that already exists: those recipes simply go in it.
    const existing = names.get(norm(name))
    if (existing) {
      for (const rid of recipeIds) {
        const cur = assignments[rid] ?? []
        if (!cur.some((p) => p.id === existing)) assignments[rid] = [{ id: existing, confidence: CONFIDENCE.medium }, ...cur].slice(0, 2)
      }
      continue
    }
    const same = ideas.find((i) => norm(i.name) === norm(name))
    if (same) same.recipeIds = [...new Set([...same.recipeIds, ...recipeIds])]
    else ideas.push({ name, icon: COLLECTION_ICONS[n.icon] ? n.icon : 'BookOpen', recipeIds })
  }
  return { assignments, ideas: ideas.slice(0, 3) }
}

function isFatal(e: unknown): boolean {
  return e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.APIConnectionError
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'That API key was not accepted. Check it in Settings.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'That API key is not allowed to use this model.'
  if (e instanceof Anthropic.RateLimitError) return 'Claude is busy right now. Try again in a minute.'
  if (e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError')) return 'Stopped.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Check your connection.'
  if (e instanceof Anthropic.BadRequestError) return 'Claude could not read some of those recipes.'
  if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status ?? 'unknown'}).`
  return 'Something went wrong while asking Claude.'
}
