// Where every importer hands over a finished draft (photos, files, browser, links). One place, so the
// screen that presents an imported recipe can change without touching the importers.
import type { ParsedRecipe } from './parse'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'

/** Shows an imported recipe so the user can check it and add it to their recipes. */
export function presentImportedRecipe(draft: ParsedRecipe) {
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  nav.push({ name: 'edit', draft })
  const note = draft.note
  if (note) setTimeout(() => toast({ text: note, icon: 'info' }, 6500), 650)
}
