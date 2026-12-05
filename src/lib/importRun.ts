// The import jobs behind the progress bars: a link (shared or pasted), a page from the recipe browser, and Claude
// reading text or screenshots. Each one drives an ImportProgress (lib/importProgress.ts) as it goes and resolves to
// the draft the Import Review screen shows. Errors are ImportError (or the AI's own Error), with messages that can
// be shown as they are.
import type { ParsedRecipe } from './parse'
import {
  ImportError, aiImportHandler, importFromUrl, keepImageLocally, recipeFromHtml, type AiImportInput, type ImportProgressEvent,
} from './importRecipe'
import { socialKind } from './social'
import { ImportProgress, type PlanId } from './importProgress'

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** TikTok, Instagram and YouTube posts go through the video routes (captions, descriptions, linked blogs). */
export function isVideoUrl(url: string): boolean {
  const k = socialKind(url)
  return k === 'tiktok' || k === 'instagram' || k === 'youtube'
}

export function planForUrl(url: string): PlanId {
  return isVideoUrl(url) ? 'video' : 'link'
}

/** Ticks what was read, in reading order: the title, then ingredients, then steps. */
export function revealFound(model: ImportProgress, r: ParsedRecipe) {
  const t = now()
  const ings = r.ingredients?.length ?? 0
  const steps = r.steps?.length ?? 0
  model.stage('read', t)
  model.item({ id: 'title', ok: !!r.title?.trim() }, t)
  model.stage('ingredients', t)
  model.item({ id: 'ingredients', ok: ings > 0, count: ings }, t)
  model.stage('steps', t)
  model.item({ id: 'steps', ok: steps > 0, count: steps }, t)
}

/** The photo comes last: it may still be downloading after everything else is read. */
export function revealPhoto(model: ImportProgress, r: ParsedRecipe) {
  const t = now()
  model.item({ id: 'photo', ok: !!r.image }, t)
  model.complete(t)
}

export interface RunOptions {
  corsProxy?: string
  /** The recipe as soon as it is read, and again once its photo is kept on the device. */
  onFound?: (r: ParsedRecipe) => void
}

/** A link: a recipe site, or a video post. */
export async function runLinkImport(url: string, model: ImportProgress, opts: RunOptions = {}): Promise<ParsedRecipe> {
  let found = false
  const onProgress = (e: ImportProgressEvent) => {
    const t = now()
    if (e.stage === 'found') {
      found = true
      revealFound(model, e.recipe)
      opts.onFound?.(e.recipe)
    } else {
      model.stage(e.stage, t)
    }
  }
  const recipe = await importFromUrl(url, opts.corsProxy, { onProgress })
  if (!found) revealFound(model, recipe)
  opts.onFound?.(recipe)
  revealPhoto(model, recipe)
  return recipe
}

export interface BrowserPage {
  url: string
  html: string
  title?: string
  /** the page's text as shown, for Claude */
  text?: string
  /** og:image, for an AI read that comes back without a photo */
  image?: string
  /** the site's icon */
  favicon?: string
}

/** A page from the recipe browser, read as the user sees it (sites that turn away the app's own fetch still work). */
export async function runPageImport(page: BrowserPage, model: ImportProgress, opts: RunOptions = {}): Promise<ParsedRecipe> {
  if (isVideoUrl(page.url)) return runLinkImport(page.url, model, opts)
  model.stage('page', now())
  // Let the bar move before the (synchronous) parse of a large page.
  await new Promise((r) => setTimeout(r, 30))
  model.stage('read', now())
  const read = recipeFromHtml(page.html, page.url)
  if (!read) {
    throw new ImportError('notfound', "This page doesn't have a recipe card we can read. Try the recipe's own page, or keep browsing.")
  }
  // The page's share picture, as the browser saw it, is one more to try.
  const recipe: ParsedRecipe =
    page.image && /^https?:/i.test(page.image) && page.image !== read.image && !read.images?.includes(page.image)
      ? read.image
        ? { ...read, images: [...(read.images ?? []), page.image] }
        : { ...read, image: page.image }
      : read
  revealFound(model, recipe)
  opts.onFound?.(recipe)
  const kept = await keepImageLocally(recipe, (e) => model.stage(e.stage === 'found' ? 'read' : e.stage, now()))
  opts.onFound?.(kept)
  revealPhoto(model, kept)
  return kept
}

/** Claude reads text (a caption, a page) or screenshots. `image` is a photo to fall back on (a page's og:image). */
export async function runAiImport(
  input: AiImportInput,
  model: ImportProgress,
  opts: RunOptions & { image?: string } = {},
): Promise<ParsedRecipe> {
  const handler = aiImportHandler()
  if (!handler) throw new Error('Reading with AI needs an Anthropic key in Settings > Import.')
  model.stage('ai', now())
  const parsed = await handler(input)
  const recipe: ParsedRecipe = {
    ...parsed,
    ingredients: parsed.ingredients ?? [],
    steps: parsed.steps ?? [],
    sourceUrl: parsed.sourceUrl || input.sourceUrl || undefined,
    image: parsed.image || opts.image || undefined,
  }
  if (!recipe.ingredients.length && !recipe.steps.length) throw new Error("Claude couldn't find a recipe in it.")
  revealFound(model, recipe)
  opts.onFound?.(recipe)
  const kept = await keepImageLocally(recipe, (e) => model.stage(e.stage === 'found' ? 'read' : e.stage, now()))
  opts.onFound?.(kept)
  revealPhoto(model, kept)
  return kept
}

/** Resolves once the bar is full and every found item has ticked in. */
export function settled(model: ImportProgress): Promise<void> {
  const at = model.doneAt()
  const wait = at === null ? 0 : Math.max(0, at - now())
  return new Promise((r) => setTimeout(r, wait + 20))
}
