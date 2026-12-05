// Reading a recipe out of images: photos or scans of cookbook pages, recipe cards, screenshots, scanned PDF pages.
// One entry point for every importer (photo scan, files, shares). With an AI key saved, Claude reads the images;
// without one this currently fails with a clear message (on-device text recognition is added on top of this).
import type { ParsedRecipe } from './parse'
import { aiImportAvailable, aiImportHandler } from './importRecipe'

export interface ImageReadOptions {
  /** where the images came from (a page, a file name), kept as the recipe's source when it is a link */
  sourceUrl?: string | null
  /** 0..1 progress with a short label, for progress bars */
  onProgress?: (progress: number, label: string) => void
  signal?: AbortSignal
}

/** Thrown when the images can't be read; the message is safe to show. */
export class ImageReadError extends Error {}

/** Reads one recipe from one or more images (several pages of the same recipe, in order). */
export async function readRecipeFromImages(images: Blob[], opts: ImageReadOptions = {}): Promise<ParsedRecipe> {
  if (!images.length) throw new ImageReadError('Add a photo of the recipe first.')
  const handler = aiImportHandler()
  if (aiImportAvailable() && handler) {
    opts.onProgress?.(0.15, images.length > 1 ? `Reading ${images.length} pages` : 'Reading the photo')
    const recipe = await handler({ image: images[0], images, sourceUrl: opts.sourceUrl ?? null })
    opts.onProgress?.(1, 'Done')
    return recipe
  }
  throw new ImageReadError('Reading recipes from photos needs an Anthropic key in Settings > Import.')
}
