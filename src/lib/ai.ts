// Optional AI import: Claude turns a messy caption, transcript or a photo of a cookbook page into a clean recipe.
// Uses the user's own Anthropic API key, stored only on this device (Settings > Import).
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { ParsedRecipe } from './parse'
import { parseIngredient } from './parse'

const MODEL = 'claude-opus-5-5'

const RecipeSchema = z.object({
  found: z.boolean().describe('false when the input contains no recipe'),
  title: z.string(),
  description: z.string().describe('one or two appetising sentences, or empty'),
  servings: z.number().nullable(),
  servingsLabel: z.string().nullable().describe('what a serving is, e.g. "servings", "cookies", "slices"'),
  prepMinutes: z.number().nullable(),
  cookMinutes: z.number().nullable(),
  totalMinutes: z.number().nullable(),
  ingredients: z.array(
    z.object({
      line: z.string().describe('one ingredient as a cook writes it: "2 cloves garlic, minced"'),
      group: z.string().nullable().describe('section heading such as "For the sauce", or null'),
    }),
  ),
  steps: z.array(
    z.object({
      text: z.string(),
      group: z.string().nullable(),
    }),
  ),
  tags: z.array(z.string()),
  cuisine: z.string().nullable(),
  author: z.string().nullable(),
  recipeUrl: z
    .string()
    .nullable()
    .describe('web address of the full or original recipe when the source shows one (a link in a caption, a URL printed on a page or card), in full with https://; null when there is none'),
})

const SYSTEM = `You turn messy recipe sources into one clean recipe: social media captions, video transcripts, blog text, chat messages, and photos of cookbook pages, recipe cards or handwritten notes.

Ingredients: one ingredient per line, written the way a cookbook would ("2 cloves garlic, minced", "1 (14 oz) can crushed tomatoes"). Keep the source's amounts and units. Turn emoji and shorthand into words. Never invent ingredients or quantities: if the source says "some garlic", write "garlic". Use group for section headings that the source has.

Steps: clear imperative sentences in order, one stage of work per step. Keep every time and temperature exactly as given ("Bake for 25 minutes at 400°F") because the app turns durations into timers. Drop chatter, hashtags, calls to follow or like, and links.

If several recipes appear, take the main one. If there is no recipe at all, set found to false and leave the lists empty. Tags: 3 to 6 short lowercase tags such as "vegetarian", "weeknight", "chicken", "one-pot". Leave a field null when the source does not say.`

export class AiImportError extends Error {}

/** Most photos read in one request: the pages of one recipe (a spread, a long card, ingredients and method apart). */
export const MAX_IMAGES = 10

/** What Claude is told about several photos: they are consecutive pages of one recipe, in order. */
export function pagesPrompt(n: number): string {
  return `These ${n} photos are consecutive pages of ONE recipe, in order: page 1 comes first, then page 2, and so on. Read them together as a single recipe. The ingredients may be on one page and the method on another, and a list or a sentence can run on from one page to the next: join it up in order rather than repeating or splitting it. Ignore anything on the pages that belongs to a different recipe.`
}

export interface AiInput {
  apiKey: string
  /** pasted text, caption or page text */
  text?: string
  /** photos of a cookbook page or recipe card; several are consecutive pages of one recipe, in order (up to MAX_IMAGES) */
  images?: Blob[]
  sourceUrl?: string
  signal?: AbortSignal
}

/** Asks Claude for a structured recipe. Throws AiImportError with a message fit to show the user. */
export async function aiExtractRecipe({ apiKey, text, images = [], sourceUrl, signal }: AiInput): Promise<ParsedRecipe> {
  if (!apiKey.trim()) throw new AiImportError('Add your Anthropic API key in Settings to use AI import.')
  if (!text?.trim() && images.length === 0) throw new AiImportError('Paste some text or add a photo first.')

  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 })

  const content: Anthropic.Beta.BetaContentBlockParam[] = []
  const pages = images.slice(0, MAX_IMAGES)
  for (const [i, img] of pages.entries()) {
    // Each page is labelled, so the order is unmistakable.
    if (pages.length > 1) content.push({ type: 'text', text: `Page ${i + 1} of ${pages.length}:` })
    const data = await toJpegBase64(img)
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })
  }
  const parts = [
    pages.length > 1 ? pagesPrompt(pages.length) : pages.length ? 'Read the recipe in this photo.' : 'Extract the recipe from this source.',
    sourceUrl ? `Source: ${sourceUrl}` : '',
    text?.trim() ? `<source>\n${text.trim().slice(0, 60000)}\n</source>` : '',
  ].filter(Boolean)
  content.push({ type: 'text', text: parts.join('\n\n') })

  let message
  try {
    message = await client.beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'low', format: betaZodOutputFormat(RecipeSchema) },
        messages: [{ role: 'user', content }],
      },
      { signal },
    )
  } catch (e) {
    throw new AiImportError(friendlyError(e))
  }

  if (message.stop_reason === 'refusal') throw new AiImportError('Claude could not read that one. Try pasting the text instead.')
  if (message.stop_reason === 'max_tokens') throw new AiImportError('That recipe was too long to read in one go.')
  const out = message.parsed_output
  if (!out) throw new AiImportError('The answer came back garbled. Please try again.')
  if (!out.found || (out.ingredients.length === 0 && out.steps.length === 0)) {
    throw new AiImportError('No recipe found in that.')
  }

  return {
    title: out.title || undefined,
    description: out.description || undefined,
    servings: out.servings ?? undefined,
    prepMinutes: out.prepMinutes ?? undefined,
    cookMinutes: out.cookMinutes ?? undefined,
    totalMinutes: out.totalMinutes ?? undefined,
    ingredients: out.ingredients.map((i) => parseIngredient(i.line, i.group)),
    steps: out.steps.map((s) => ({ text: s.text, group: s.group })),
    tags: out.tags.map((t) => t.toLowerCase().replace(/^#/, '')),
    cuisine: out.cuisine ?? undefined,
    author: out.author ?? undefined,
    sourceUrl,
    originalUrl: webAddress(out.recipeUrl) ?? undefined,
  }
}

/** "www.blog.com/pie" or "https://blog.com/pie" as a full web address; null for anything else. */
export function webAddress(v: string | null | undefined): string | null {
  const t = v?.trim()
  if (!t) return null
  const url = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t) ? 'https://' + t : null
  if (!url) return null
  try {
    return new URL(url).hostname.includes('.') ? url : null
  } catch {
    return null
  }
}

/** Checks that a key works with a free metadata call (no tokens used). Resolves to null when fine, else a message. */
export async function checkAiKey(apiKey: string): Promise<string | null> {
  if (!apiKey.trim()) return 'Paste a key first.'
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 0 })
  try {
    await client.models.retrieve(MODEL)
    return null
  } catch (e) {
    if (e instanceof Anthropic.NotFoundError) return 'That key works, but cannot use the model AI import needs.'
    return friendlyError(e)
  }
}

function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'That API key was not accepted. Check it in Settings.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'That API key is not allowed to use this model.'
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests right now. Try again in a minute.'
  if (e instanceof Anthropic.BadRequestError) return 'Claude could not process that input.'
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Check your connection.'
  if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status ?? 'unknown'}).`
  if (e instanceof DOMException && e.name === 'AbortError') return 'Cancelled.'
  return 'Something went wrong while reading the recipe.'
}

/** Downscale to at most 1568px on the long side (the size Claude reads best) and encode as JPEG base64. */
async function toJpegBase64(blob: Blob, maxSide = 1568): Promise<string> {
  let source: ImageBitmap | HTMLImageElement
  try {
    source = await createImageBitmap(blob)
  } catch {
    const img = new Image()
    img.src = URL.createObjectURL(blob)
    await img.decode()
    source = img
  }
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(source.width * scale)
  canvas.height = Math.round(source.height * scale)
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
}
