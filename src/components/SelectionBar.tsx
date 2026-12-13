// The bar that takes the tab bar's place while things are selected: how many, select all, done, and what to do with
// all of them at once. `SelectBar` is the shell (shared by recipes, planned meals and shopping items); `SelectionBar`
// is the one for recipes, in the library or inside a cookbook.
import { AnimatePresence, motion } from 'motion/react'
import { BookPlus, CalendarPlus, CheckCheck, FolderInput, HeartOff, ListMinus, Share2, ShoppingBasket, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ID } from '../types'
import { useData } from '../store/data'
import { cookbookList, fileAllUnfiled } from '../lib/organize/autofile'
import { useNav } from '../store/nav'
import { LIBRARY, useSelection, type SelectionStore } from '../store/selection'
import { toast } from '../store/toast'
import { BatchCookbookSheet, BatchPlanSheet, BatchShareSheet } from './BatchSheets'
import { CookbookShareSheet } from './social/CookbookShareSheet'
import { canSendToFriends, shareOut } from '../lib/shareOut'
import { OnDemand } from './Sheet'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { useReduceMotion } from '../lib/motionPref'
import { flyToTab, recipeImages } from '../lib/fly'
import { recipesText } from '../lib/shareText'
import './SelectionBar.css'

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

export interface BarAction {
  key: string
  icon: ReactNode
  label: string
  onClick: () => void
  danger?: boolean
}

/** html.selecting hides the tab bar on a phone; counted, in case two bars overlap for a moment. */
let selecting = 0

/**
 * The shell: shows while `store` is selecting in `scope`. `live` are the selected ids that still exist, `all` what
 * "All" picks. Back, Escape and the X end select mode; on a big screen Ctrl/Cmd+A selects all and Delete runs the
 * danger action.
 */
export function SelectBar({ store, scope, noun, live, all, actions, label }: {
  store: SelectionStore
  scope: string
  /** singular and plural, e.g. ['recipe', 'recipes'] */
  noun: [string, string]
  live: ID[]
  all: ID[]
  actions: BarAction[]
  label: string
}) {
  const active = store((s) => s.active && s.scope === scope)
  const reduce = useReduceMotion()
  const n = live.length
  const everything = n > 0 && all.length > 0 && all.every((id) => live.includes(id))

  // Back (Android, the browser, Escape) ends select mode before it does anything else; so does leaving the screen.
  useBackHandler(active, () => store.getState().clear(scope))
  useEffect(() => {
    if (!active) return
    selecting++
    document.documentElement.classList.add('selecting')
    return () => {
      if (--selecting <= 0) document.documentElement.classList.remove('selecting')
    }
  }, [active])
  useEffect(() => () => store.getState().clear(scope), [store, scope])
  // Switching tabs (the rail stays on screen on a big screen) ends it too.
  useEffect(() => {
    if (!active) return
    return useNav.subscribe((s, prev) => {
      if (s.tab !== prev.tab) store.getState().clear(scope)
    })
  }, [active, store, scope])

  // Keys on a big screen.
  const latest = useRef({ all, actions })
  useLayoutEffect(() => {
    latest.current = { all, actions }
  })
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, [contenteditable="true"], .sheet')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        store.getState().setAll(latest.current.all)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const danger = latest.current.actions.find((a) => a.danger)
        if (!danger || !store.getState().ids.length) return
        e.preventDefault()
        danger.onClick()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, store])

  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 38 }

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          className="selbar"
          role="toolbar"
          aria-label={label}
          initial={{ y: 120, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 120, opacity: 0 }}
          transition={spring}
        >
          <div className="selbar-top">
            <button type="button" className="selbar-x" aria-label="Done selecting" onClick={() => { buzz('selection'); store.getState().clear(scope) }}>
              <X size={20} strokeWidth={2.4} />
            </button>
            <div className="selbar-count" aria-live="polite">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.b key={n} initial={{ y: reduce ? 0 : 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: reduce ? 0 : -10, opacity: 0 }} transition={{ duration: 0.16 }}>
                  {n}
                </motion.b>
              </AnimatePresence>
              <span>{n === 1 ? `${noun[0]} selected` : `${noun[1]} selected`}</span>
            </div>
            <button
              type="button"
              className="selbar-all"
              onClick={() => {
                buzz('selection')
                if (everything) store.setState({ ids: [] })
                else store.getState().setAll(all)
              }}
            >
              <CheckCheck size={17} strokeWidth={2.4} />
              {everything ? 'None' : 'All'}
            </button>
          </div>
          <div className="selbar-actions" style={{ gridTemplateColumns: `repeat(${actions.length}, 1fr)` }}>
            {actions.map((a) => (
              <Action key={a.key} icon={a.icon} label={a.label} danger={a.danger} disabled={!n} onClick={a.onClick} />
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * Recipes. `scope` is where the selection lives (LIBRARY, or 'col:<id>' inside a cookbook), `origin` the cards'
 * shared-element prefix (to find their photos, which fly to where they went), `all` what "All" picks. Inside a
 * cookbook the actions are Move and Remove (from the cookbook) instead of Cookbook and Delete.
 */
export function SelectionBar({ all, scope = LIBRARY, origin = 'grid', cookbook }: {
  all: ID[]
  scope?: string
  origin?: string
  /** the cookbook it's in: its recipes move or leave it, and Share sends the picked ones as that cookbook */
  cookbook?: { id: string; name: string; color?: string; icon?: string; label?: string }
}) {
  const ids = useSelection((s) => (s.scope === scope ? s.ids : NONE))
  const [sheet, setSheetState] = useState<null | 'cookbook' | 'plan' | 'share'>(null)
  // What a sheet acts on, fixed as it opens (the selection clears as the sheet closes, and it must not empty mid-exit).
  const [picked, setPicked] = useState<ID[]>(NONE)
  const clear = () => useSelection.getState().clear(scope)

  // Recipes deleted elsewhere (another device) drop out of the selection.
  const recipes = useData((s) => s.recipes)
  const live = ids.filter((id) => recipes[id])
  const n = live.length
  const real = cookbook && cookbook.id !== 'all' && cookbook.id !== 'favorites' ? cookbook : null
  const setSheet = (kind: 'cookbook' | 'plan' | 'share' | null) => {
    if (kind) setPicked(live)
    setSheetState(kind)
  }
  const favs = cookbook?.id === 'favorites'

  const remove = () => {
    if (!n) return
    const undo = useData.getState().deleteRecipes(live)
    buzz('warning')
    clear()
    toast({ text: `Deleted ${plural(n, 'recipe')}`, icon: 'trash', action: { label: 'Undo', run: undo } }, 6000)
  }

  const takeOut = () => {
    if (!n || !real) return
    const undo = useData.getState().removeRecipesFromCollection(live, real.id)
    // Every recipe stays in a cookbook: ones left in none go to their best guess (the Undo puts them all back).
    const moved = fileAllUnfiled(live)
    buzz('warning')
    clear()
    toast(
      { text: moved.length ? `Took ${plural(n, 'recipe')} out of ${real.name} · moved to ${cookbookList(moved)}` : `Took ${plural(n, 'recipe')} out of ${real.name}`, icon: 'trash', action: { label: 'Undo', run: undo } },
      moved.length ? 8000 : 6000,
    )
  }

  const unfavourite = () => {
    if (!n) return
    const was = live.filter((id) => recipes[id]?.favorite)
    const { updateRecipe } = useData.getState()
    for (const id of was) updateRecipe(id, { favorite: false })
    buzz('warning')
    clear()
    toast({
      text: `Took ${plural(was.length, 'recipe')} out of Favourites`,
      icon: 'trash',
      action: { label: 'Undo', run: () => was.forEach((id) => useData.getState().updateRecipe(id, { favorite: true })) },
    }, 6000)
  }

  const toList = () => {
    if (!n) return
    const flying = recipeImages(live, origin)
    let touched = 0
    const undo = useData.getState().trackGroceries(() => (touched = useData.getState().addRecipesToGroceries(live)))
    buzz(touched ? 'success' : 'light')
    clear()
    if (!touched) return toast({ text: 'Those recipes have no ingredients yet', icon: 'info' })
    toast({ text: `Added ${plural(n, 'recipe')} to your list`, icon: 'cart', action: { label: 'Undo', run: undo } }, 6000)
    flyToTab(flying, 'groceries')
  }

  // Inside a cookbook (Favourites too), the picked recipes go to friends as that cookbook: one card, one notification.
  const asCookbook = cookbook && cookbook.id !== 'all' ? cookbook : null
  const shareIt = () => {
    if (!n) return
    if (canSendToFriends()) return setSheet('share')
    const list = live.map((id) => recipes[id])
    clear()
    if (asCookbook) return void shareOut(asCookbook.name, recipesText(list, asCookbook.name), 'Cookbook copied to clipboard')
    void shareOut(list.length === 1 ? list[0].title : `${list.length} recipes`, recipesText(list), 'Recipes copied to clipboard')
  }

  const actions: BarAction[] = [
    real
      ? { key: 'move', icon: <FolderInput size={20} />, label: 'Move', onClick: () => setSheet('cookbook') }
      : { key: 'cookbook', icon: <BookPlus size={20} />, label: 'Cookbook', onClick: () => setSheet('cookbook') },
    { key: 'plan', icon: <CalendarPlus size={20} />, label: 'Plan', onClick: () => setSheet('plan') },
    { key: 'list', icon: <ShoppingBasket size={20} />, label: 'List', onClick: toList },
    { key: 'share', icon: <Share2 size={20} />, label: 'Share', onClick: shareIt },
    real
      ? { key: 'remove', icon: <ListMinus size={20} />, label: 'Remove', danger: true, onClick: takeOut }
      : favs
        ? { key: 'unfav', icon: <HeartOff size={20} />, label: 'Remove', danger: true, onClick: unfavourite }
        : { key: 'delete', icon: <Trash2 size={20} />, label: 'Delete', danger: true, onClick: remove },
  ]

  return (
    <>
      <SelectBar store={useSelection} scope={scope} noun={['recipe', 'recipes']} live={live} all={all} actions={actions} label="Selected recipes" />
      <OnDemand open={sheet === 'cookbook'}>
        <BatchCookbookSheet
          open={sheet === 'cookbook'}
          onClose={() => setSheet(null)}
          ids={picked}
          onDone={clear}
          origin={origin}
          move={real ? { from: real.id, name: real.name } : undefined}
        />
      </OnDemand>
      <OnDemand open={sheet === 'plan'}>
        <BatchPlanSheet open={sheet === 'plan'} onClose={() => setSheet(null)} ids={picked} onDone={clear} origin={origin} />
      </OnDemand>
      <OnDemand open={sheet === 'share'}>
        {asCookbook ? (
          <CookbookShareSheet
            open={sheet === 'share'}
            onClose={() => setSheet(null)}
            book={{ id: asCookbook.id, name: asCookbook.name, color: asCookbook.color ?? '#9d7fff', icon: asCookbook.icon }}
            recipes={picked.map((id) => recipes[id]).filter(Boolean)}
            label={asCookbook.label}
            onDone={clear}
          />
        ) : (
          <BatchShareSheet open={sheet === 'share'} onClose={() => setSheet(null)} recipes={picked.map((id) => recipes[id]).filter(Boolean)} onDone={clear} />
        )}
      </OnDemand>
    </>
  )
}

const NONE: ID[] = []

function Action({ icon, label, onClick, disabled, danger }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <motion.button
      type="button"
      className={`selbar-act${danger ? ' danger' : ''}`}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.92 }}
      onClick={() => {
        buzz('light')
        onClick()
      }}
    >
      <span className="selbar-act-icon">{icon}</span>
      <span>{label}</span>
    </motion.button>
  )
}
