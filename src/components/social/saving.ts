// Saving a recipe someone sent: one tap, from the inbox or the recipe's page.
import type { Recipe } from '../../types'
import { nav } from '../../store/nav'
import { toast } from '../../store/toast'
import { buzz } from '../../lib/haptics'
import { friendlyMessage } from '../../lib/cloud'
import { social, type Share } from '../../lib/cloud/social'

/** The id of my copy of this share, if I saved it. */
export function savedCopyOf(recipes: Record<string, Recipe>, share: Pick<Share, 'id'>): string | null {
  for (const r of Object.values(recipes)) if (r.origin?.shareId === share.id) return r.id
  return null
}

/** Saves it to my recipes (photo and all), with a toast (and a View button unless the caller opens it). Returns the new id, or null. */
export async function saveShareNow(share: Share, opts: { opening?: boolean } = {}): Promise<string | null> {
  buzz('medium')
  try {
    const id = await social.saveShare(share)
    buzz('success')
    toast(
      { text: `Saved “${share.title}” to your recipes`, icon: 'check', action: opts.opening ? undefined : { label: 'View', run: () => nav.openRecipe(id) } },
      4500,
    )
    return id
  } catch (err) {
    buzz('error')
    toast({ text: friendlyMessage(err) ?? 'Couldn’t save it. Try again.', icon: 'info' })
    return null
  }
}
