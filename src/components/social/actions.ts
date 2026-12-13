// Social actions with their feedback (buzz + toast): saving a recipe or a cookbook someone sent, adding and removing
// friends.
import type { ID, Recipe } from '../../types'
import { nav } from '../../store/nav'
import { useData } from '../../store/data'
import { toast } from '../../store/toast'
import { buzz } from '../../lib/haptics'
import { friendlyMessage } from '../../lib/cloud'
import { fileNew } from '../../lib/organize/autofile'
import { openCookbookChange } from '../../lib/organize/store'
import {
  recipeCount, sameName, shortName, social, useSocial, type CookbookSaved, type CookbookShare, type Friend, type Profile, type Share,
} from '../../lib/cloud/social'

/** The id of my copy of this share, if I saved it. */
export function savedCopyOf(recipes: Record<string, Recipe>, share: Pick<Share, 'id'>): string | null {
  for (const r of Object.values(recipes)) if (r.origin?.shareId === share.id) return r.id
  return null
}

/**
 * My cookbook to put a recipe from a cookbook someone sent into, when I have one by that name (I saved the cookbook,
 * or keep one like it). Null otherwise: it goes to its best guess like any recipe.
 */
export function cookbookFor(share: Pick<Share, 'cookbook'>): ID | null {
  if (!share.cookbook) return null
  const cb = useSocial.getState().cookbooks[share.cookbook]
  if (!cb) return null
  return Object.values(useData.getState().collections).find((c) => sameName(c.name, cb.name))?.id ?? null
}

/** Saves it to my recipes (photo and all), with a toast (and a View button unless the caller opens it). Returns the new id, or null. */
export async function saveShareNow(share: Share, opts: { opening?: boolean } = {}): Promise<string | null> {
  buzz('medium')
  try {
    const id = await social.saveShare(share)
    buzz('success')
    // One of a cookbook's recipes, saved on its own: into my cookbook of that name, when I have one.
    const into = cookbookFor(share)
    if (into) {
      useData.getState().setRecipeCollections(id, [into])
      const name = useData.getState().collections[into]?.name ?? 'your cookbook'
      toast({ text: `Saved “${share.title}” to ${name}`, icon: 'check', action: { label: 'Change', run: () => openCookbookChange(id) } }, 6000)
      return id
    }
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

/**
 * Saves a cookbook someone sent (social.saveCookbook) and says so, with Undo. `onEach` hears of each recipe as it
 * lands (for the flights into the volume). Returns what was saved, or null when it failed.
 */
export async function saveCookbookNow(
  cb: CookbookShare,
  shares: Share[],
  opts: { onEach?: (share: Share, id: ID, i: number, n: number) => void; quiet?: boolean } = {},
): Promise<CookbookSaved | null> {
  buzz('medium')
  try {
    const res = await social.saveCookbook(cb, shares, opts.onEach)
    if (!opts.quiet) announceCookbook(cb, res)
    return res
  } catch (err) {
    buzz('error')
    toast({ text: friendlyMessage(err) ?? 'Couldn’t save it. Try again.', icon: 'info' })
    return null
  }
}

/** The toast for a saved cookbook: what happened, and Undo. */
export function announceCookbook(cb: Pick<CookbookShare, 'name'>, res: CookbookSaved) {
  buzz('success')
  const name = useData.getState().collections[res.into]?.name ?? cb.name
  const n = res.saved.length + res.filed.length
  const text = !n ? `${name} is saved` : res.created ? `Saved ${name} · ${recipeCount(n)}` : `Added ${recipeCount(n)} to ${name}`
  toast({ text, icon: 'check', action: { label: 'Undo', run: res.undo } }, 7000)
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
