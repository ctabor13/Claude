// Social actions with their feedback (buzz + toast): saving a recipe someone sent, adding and removing friends.
import type { Recipe } from '../../types'
import { nav } from '../../store/nav'
import { toast } from '../../store/toast'
import { buzz } from '../../lib/haptics'
import { friendlyMessage } from '../../lib/cloud'
import { fileNew } from '../../lib/organize/autofile'
import { shortName, social, type Friend, type Profile, type Share } from '../../lib/cloud/social'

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
    // Into its best-guess cookbook, like every recipe (Change in the toast).
    fileNew(id, {
      filed: (cookbook) => `Saved “${share.title}” to ${cookbook}`,
      plain: `Saved “${share.title}” to your recipes`,
      action: opts.opening ? undefined : { label: 'View', run: () => nav.openRecipe(id) },
    })
    return id
  } catch (err) {
    buzz('error')
    toast({ text: friendlyMessage(err) ?? 'Couldn’t save it. Try again.', icon: 'info' })
    return null
  }
}

/** Adds someone to my friends, with a toast. */
export async function addFriendNow(p: Pick<Profile, 'uid' | 'handle' | 'displayName'>): Promise<void> {
  buzz('success')
  try {
    await social.addFriend(p)
    toast({ text: `${shortName(p)} is in your friends`, icon: 'check' })
  } catch (err) {
    buzz('error')
    toast({ text: friendlyMessage(err) ?? 'Couldn’t add them. Try again.', icon: 'info' })
  }
}

/** Removes a friend, with Undo. */
export async function removeFriendNow(f: Friend, name: string): Promise<void> {
  buzz('warning')
  try {
    await social.removeFriend(f.uid)
    toast({ text: `Removed ${name} from your friends`, icon: 'trash', action: { label: 'Undo', run: () => void social.addFriend(f).catch(() => {}) } })
  } catch (err) {
    toast({ text: friendlyMessage(err) ?? 'Couldn’t remove them. Try again.', icon: 'info' })
  }
}
