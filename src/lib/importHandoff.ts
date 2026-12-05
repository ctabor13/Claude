// Where every importer hands over a finished draft (photos, files, browser, links). One place, so the
// screen that presents an imported recipe can change without touching the importers.
import type { ParsedRecipe } from './parse'
import { openImportReview } from '../screens/ImportEntry'

/**
 * Shows an imported recipe on the "Add to your recipes" review screen (photo, ingredients, steps, cookbooks), where
 * the user adds it or edits it first. The review shows the draft's `note` itself.
 */
export function presentImportedRecipe(draft: ParsedRecipe) {
  openImportReview(draft)
}
