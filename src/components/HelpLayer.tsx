// Cooking help, everything that draws it: the panel (a sheet on a phone, a docked panel on a wide screen), the
// glossary card, and the in-app video player. Loaded the first time help is used (HelpDoors.tsx: <HelpHost>); stays
// mounted after that, so a video keeps playing in its mini player while you move from the recipe into cook mode.
import { useEffect } from 'react'
import { useData } from '../store/data'
import { useNav } from '../store/nav'
import { useWide } from '../lib/useWide'
import { closeHelp, resetHelp, useHelp } from '../lib/help/store'
import { Sheet } from './Sheet'
import { HelpDock, HelpPanel } from './HelpSheet'
import { TermCard } from './TermCard'
import { VideoPlayer } from './VideoPlayer'
import './Help.css'

export default function HelpLayer() {
  const recipeId = useHelp((s) => s.recipeId)
  const open = useHelp((s) => s.open)
  const recipe = useData((s) => (recipeId ? s.recipes[recipeId] : undefined))
  const wide = useWide()
  const top = useNav((s) => s.stack.at(-1)?.route)
  const present = useNav((s) => !!recipeId && s.stack.some((i) => (i.route.name === 'recipe' || i.route.name === 'cook') && i.route.id === recipeId))
  const onTop = !!recipeId && !!top && (top.name === 'recipe' || top.name === 'cook') && top.id === recipeId
  const where = top?.name === 'cook' ? 'cook' : 'recipe'

  // The recipe's screens are gone: so is its help (and its video). Another screen on top: the panel steps aside.
  useEffect(() => {
    if (recipeId && !present) resetHelp()
  }, [recipeId, present])
  useEffect(() => {
    if (!onTop && useHelp.getState().open) closeHelp()
  }, [onTop])

  // Wide: the recipe or the steps make room for the panel instead of being covered by it.
  const docked = wide && open && onTop && !!recipe
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('help-docked', docked)
    return () => root.classList.remove('help-docked')
  }, [docked])

  if (!recipe) return null
  return (
    <>
      {wide ? (
        <HelpDock open={docked} recipe={recipe} where={where} />
      ) : (
        <Sheet open={open && onTop} onClose={closeHelp} size="full" title="Cooking help" className={`hs ${where === 'cook' ? 'cook-theme' : ''}`}>
          <HelpPanel recipe={recipe} where={where} wide={false} />
        </Sheet>
      )}
      <TermCard recipe={recipe} />
      <VideoPlayer recipe={recipe} wide={wide} where={where} />
    </>
  )
}
