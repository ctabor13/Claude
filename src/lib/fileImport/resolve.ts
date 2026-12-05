// From what a file holds to recipes: structured recipes as they are; text split into several recipes when it holds
// several, otherwise read by Claude (when an AI key is saved) or by the recipe parser; scans and photos through
// readRecipeFromImages. Then importFile() runs the whole thing for one file, with progress.
import type { ParsedRecipe } from '../parse'
import { aiImportAvailable, aiImportHandler, importFromText, recipeFromHtml } from '../importRecipe'
import { ImageReadError, readRecipeFromImages } from '../imageImport'
import { uid } from '../id'
import { KIND_LABEL, detectKind } from './detect'
import { extractMaterial, MAX_FILE_BYTES } from './extract'
import { isMasterCook, isMealMaster, parseMasterCook, parseMealMaster } from './mealmaster'
import { splitRecipes } from './split'
import { FileImportError, throwIfAborted, type FileKind, type FoundRecipe, type Material, type ProgressFn, type TextMaterial } from './types'

/** Text sent to Claude in one call (a recipe is a few thousand characters; this leaves room for a long blog post). */
const AI_TEXT_LIMIT = 30_000
/** Longer texts than this are read by the parser: Claude would only see the beginning. */
const AI_MAX_SOURCE = 60_000
/** Claude reads at most this many separate texts per file (a zip of recipes); the rest go to the parser. */
const AI_CALLS_PER_FILE = 5

export interface ResolveOptions {
  /** the file's name, shown as where each recipe came from */
  origin: string
  /** what the file was (scanned PDF pages are called pages, not photos, in progress labels) */
  kind?: FileKind
  onProgress: ProgressFn
  signal?: AbortSignal
}

/** A recipe good enough to show: a couple of ingredients, or an ingredient and a step. */
export function usable(r: ParsedRecipe | null | undefined): r is ParsedRecipe {
  if (!r) return false
  const i = r.ingredients?.length ?? 0
  const s = r.steps?.length ?? 0
  return i >= 2 || (i >= 1 && s >= 1)
}

const found = (recipe: ParsedRecipe, origin: string, via: FoundRecipe['via'], cover?: Blob): FoundRecipe => ({
  key: uid('f'),
  recipe: { ...recipe, ingredients: recipe.ingredients ?? [], steps: recipe.steps ?? [] },
  cover,
  origin,
  via,
})

export async function findRecipes(material: Material, opts: ResolveOptions): Promise<FoundRecipe[]> {
  const out: FoundRecipe[] = []
  const { origin } = opts
  for (const r of material.recipes) if ((r.recipe.steps?.length ?? 0) > 0 || usable(r.recipe)) out.push(found(r.recipe, origin, 'structured', r.cover))

  let aiCalls = 0
  let aiError: string | null = null
  let leftover: string | null = null
  const texts = material.texts.filter((t) => t.text.trim() || t.html)
  for (let k = 0; k < texts.length; k++) {
    throwIfAborted(opts.signal)
    const t = texts[k]
    const before = out.length
    // Classic recipe-program formats pasted inside another file (an email, a .txt in a zip).
    if (isMealMaster(t.text) || isMasterCook(t.text)) {
      const recipes = isMealMaster(t.text) ? parseMealMaster(t.text) : parseMasterCook(t.text)
      for (const r of recipes) out.push(found(r, origin, 'structured'))
      if (out.length > before) continue
    }
    // Several recipes: split on their repeated structure and parse each.
    const chunks = splitRecipes(t.text)
    if (chunks.length >= 2) {
      opts.onProgress(0.7, `Found ${chunks.length} recipes, reading each`)
      for (const chunk of chunks) {
        const r = parse(chunk, t)
        if (usable(r)) out.push(found(r, origin, 'parser'))
      }
      if (out.length - before >= 2) continue
      out.length = before
    }
    // One recipe: Claude when there's a key, else the parser.
    let recipe: ParsedRecipe | null = null
    let via: FoundRecipe['via'] = 'parser'
    const handler = aiImportHandler()
    if (aiImportAvailable() && handler && aiCalls < AI_CALLS_PER_FILE && t.text.length <= AI_MAX_SOURCE && t.text.trim().length >= 40) {
      aiCalls++
      opts.onProgress(0.72, 'Finding the recipe with AI')
      try {
        const r = await abortable(handler({ text: [t.title, t.text.slice(0, AI_TEXT_LIMIT)].filter(Boolean).join('\n\n'), sourceUrl: t.sourceUrl ?? null }), opts.signal)
        if (usable(r)) {
          recipe = { ...r, sourceUrl: r.sourceUrl || t.sourceUrl }
          via = 'ai'
        }
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError') throw e
        aiError = e instanceof Error ? e.message : null
      }
    }
    if (!recipe) {
      opts.onProgress(0.8, 'Finding the recipe')
      const r = parse(t.text, t)
      if (usable(r)) recipe = r
    }
    if (recipe) {
      if (!recipe.title && t.title) recipe.title = t.title
      out.push(found(recipe, origin, via, t.cover))
    } else if (t.text.trim().length >= 20) leftover ??= t.text
  }

  // Photos and scanned pages.
  let photoError: unknown = null
  for (const pages of material.scans) {
    throwIfAborted(opts.signal)
    try {
      const r = await readRecipeFromImages(pages, {
        onProgress: (p, label) => opts.onProgress(0.6 + 0.38 * p, opts.kind === 'pdf' ? label.replace(/\bthe photo\b/i, 'the scanned page') : label),
        signal: opts.signal,
      })
      if (r.ingredients?.length || r.steps?.length) out.push(found(r, origin, 'photo'))
    } catch (e) {
      if (e instanceof ImageReadError && e.kind === 'cancelled') throw new DOMException('Cancelled', 'AbortError')
      photoError ??= e
    }
  }

  // A picture from inside the file becomes the cover of a lone recipe.
  if (out.length === 1 && !out[0].cover && !out[0].recipe.image && material.pictures.length) {
    out[0].cover = [...material.pictures].sort((a, b) => b.size - a.size)[0]
  }

  if (!out.length) {
    if (photoError) throw photoFailure(photoError)
    const hint = aiImportAvailable()
      ? aiError
        ? `AI couldn’t read it either: ${aiError}`
        : 'You can paste the text and tidy it up by hand.'
      : 'Adding an Anthropic key in Settings lets AI read trickier files.'
    throw new FileImportError('norecipe', 'We read the file but couldn’t spot a recipe in it.', hint, leftover ?? undefined)
  }
  return out
}

function parse(text: string, t: TextMaterial): ParsedRecipe | null {
  try {
    if (t.html) {
      const r = recipeFromHtml(t.html, t.sourceUrl ?? '')
      if (usable(r)) return r
    }
    return importFromText(text, { sourceUrl: t.sourceUrl ?? null })
  } catch {
    return null
  }
}

function photoFailure(e: unknown): FileImportError {
  if (e instanceof FileImportError) return e
  if (e instanceof ImageReadError) {
    if (e.kind === 'nokey') return new FileImportError('nokey', e.message)
    // The photo importer's messages already say what to do next.
    return new FileImportError('photos', e.message, undefined, e.text)
  }
  return new FileImportError('photos', 'The photo couldn’t be read.', 'Try a sharper photo, or a screenshot of the recipe.')
}

function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Cancelled', 'AbortError'))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/* ------------------------------------------------------------------ one file */

export interface FileResult {
  kind: FileKind
  /** what the file turned out to be, for its card ("PDF", "Paprika export") */
  label: string
  found: FoundRecipe[]
  notes: string[]
  backup?: { recipes: number; cookbooks: number }
}

export interface ImportFileOptions {
  onProgress: ProgressFn
  /** called as soon as the file's kind is known (before it is read) */
  onDetected?: (kind: FileKind, label: string) => void
  signal?: AbortSignal
}

/** Words in a file name that say nothing about the recipe ("IMG_2041", "document (3)", "scan"). */
const GENERIC_NAME = /^(img|image|dsc|pxl|photo|scan|scanned|document|doc|untitled|download|file|export|recipe|recipes|attachment|new|copy)?[\s_-]*[\d\s_()-]*$/i

/** "Grandmas-Lemon-Cake.pdf" -> "Grandmas Lemon Cake"; null for camera and download names. */
export function nameFromFile(name: string): string | null {
  const base = name.split('/').pop()!.replace(/\.[a-z0-9]{1,12}$/i, '').replace(/[_]+/g, ' ').replace(/\s*\(\d+\)$/, '').trim()
  if (!base || GENERIC_NAME.test(base) || /^\d/.test(base) || base.length > 80) return null
  return base.replace(/-/g, ' ').replace(/\s+/g, ' ')
}

const DOCUMENT_KINDS = new Set<FileKind>(['pdf', 'docx', 'doc', 'odt', 'rtf', 'text', 'markdown', 'epub'])

/** Reads one file all the way to the recipes in it. Throws FileImportError (message safe to show). */
export async function importFile(file: Blob, opts: ImportFileOptions): Promise<FileResult> {
  const name = (file as File).name || 'file'
  if (!file.size) throw new FileImportError('empty', 'This file is empty.', 'If it came from a cloud drive, make sure it finished downloading.')
  if (file.size > MAX_FILE_BYTES) throw new FileImportError('toobig', 'This file is too big to read here (over 150 MB).', 'If it’s a cookbook, export just the pages you need as a PDF.')
  opts.onProgress(0.02, 'Opening')
  const bytes = new Uint8Array(await file.arrayBuffer())
  throwIfAborted(opts.signal)
  const sniffed = detectKind(bytes, name, file.type)
  opts.onDetected?.(sniffed.kind, KIND_LABEL[sniffed.kind])
  const { kind, material } = await extractMaterial(
    { name, type: file.type, bytes },
    { name, depth: 0, signal: opts.signal, onProgress: (p, label) => opts.onProgress(Math.min(0.6, p), label) },
  )
  const label = material.label ?? KIND_LABEL[kind]
  if (material.backup) return { kind, label, found: [], notes: material.notes, backup: material.backup }
  opts.onProgress(0.62, material.recipes.length > 1 ? `Found ${material.recipes.length} recipes` : 'Finding the recipe')
  const recipes = await findRecipes(material, { origin: name, kind, onProgress: opts.onProgress, signal: opts.signal })
  // Recipes read from a document keep its name as their source ("Grandma's recipes"), unless they say otherwise.
  const fromName = DOCUMENT_KINDS.has(kind) ? nameFromFile(name) : null
  if (fromName && recipes.length > 1) for (const f of recipes) if (!f.recipe.sourceName && !f.recipe.sourceUrl) f.recipe.sourceName = fromName
  if (recipes.length === 1 && !recipes[0].recipe.title && fromName) recipes[0].recipe.title = fromName
  opts.onProgress(1, recipes.length === 1 ? `Found: ${recipes[0].recipe.title?.trim() || 'a recipe'}` : `Found ${recipes.length} recipes`)
  return { kind, label, found: recipes, notes: material.notes }
}
