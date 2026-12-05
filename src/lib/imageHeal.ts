// A recipe whose photo is still a web address (it couldn't be kept when it was imported) and won't load in the app:
// the phone downloads it the ways image hosts allow (lib/platform fetchImage), keeps it, and points every recipe using
// that address at the kept copy, so it shows from then on, here and on every synced device.
import { useData } from '../store/data'
import { downloadFirst } from './importRecipe'
import { isNative } from './platform'

const tried = new Set<string>()

/** Called when a recipe photo's web address fails to load. Once per address per run; native only. */
export function healRemoteImage(image: string | null | undefined): void {
  if (!isNative || !image || !/^https?:/i.test(image) || tried.has(image)) return
  const owner = Object.values(useData.getState().recipes).find((r) => r.image === image)
  if (!owner) return
  tried.add(image)
  void downloadFirst([image], owner.sourceUrl, 25_000).then((kept) => {
    if (!kept) return
    const { recipes, updateRecipe } = useData.getState()
    for (const r of Object.values(recipes)) if (r.image === image) updateRecipe(r.id, { image: kept.ref, imageColor: kept.color })
  })
}
