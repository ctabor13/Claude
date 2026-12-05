// Select mode: long-press something to start, tap others to add or remove them, then act on all of them at once from
// the bar at the bottom (components/SelectionBar.tsx). One store per kind of thing: recipes, planned meals and
// shopping-list items. Recipes can be selected in more than one place (the library, inside a cookbook), so a
// selection also says where it lives (its scope); cards elsewhere don't show as selected.
import { create } from 'zustand'
import type { ID } from '../types'

export interface SelectionState {
  /** select mode is on (it stays on with nothing selected until Done or back) */
  active: boolean
  /** where the selection lives, e.g. 'library' or 'col:<cookbook id>' */
  scope: string | null
  /** in the order they were picked */
  ids: ID[]
  /** Starts select mode in `scope` with this item picked (a long-press). A selection elsewhere is dropped. */
  start(id: ID, scope?: string): void
  /** Starts select mode in `scope` with nothing picked yet (the Select button). */
  begin(scope?: string): void
  toggle(id: ID): void
  setAll(ids: ID[]): void
  /** Ends select mode. With a scope, only if the selection lives there. */
  clear(scope?: string): void
}

export const LIBRARY = 'library'

/** `ids` with `id` added or taken out. */
export function toggleId(ids: ID[], id: ID): ID[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}

export function createSelection() {
  return create<SelectionState>()((set, get) => ({
    active: false,
    scope: null,
    ids: [],
    start(id, scope = LIBRARY) {
      set((s) => {
        const here = s.active && s.scope === scope
        return { active: true, scope, ids: here ? (s.ids.includes(id) ? s.ids : [...s.ids, id]) : [id] }
      })
    },
    begin(scope = LIBRARY) {
      set({ active: true, scope, ids: [] })
    },
    toggle(id) {
      set((s) => ({ ids: toggleId(s.ids, id) }))
    },
    setAll(ids) {
      set((s) => ({ active: true, scope: s.scope ?? LIBRARY, ids: [...ids] }))
    },
    clear(scope) {
      if (scope !== undefined && get().scope !== scope) return
      if (!get().active && !get().ids.length) return
      set({ active: false, scope: null, ids: [] })
    },
  }))
}

export type SelectionStore = ReturnType<typeof createSelection>

/** Recipes (the library, a cookbook). */
export const useSelection = createSelection()
/** Planned meals (the Plan tab). */
export const usePlanSelection = createSelection()
/** Shopping-list items. */
export const useGrocerySelection = createSelection()

/** For a card: whether this recipe is selected here (re-renders only when that changes). */
export function useIsSelected(id: ID, scope: string = LIBRARY): boolean {
  return useSelection((s) => s.active && s.scope === scope && s.ids.includes(id))
}

/** Whether select mode is on in this scope. */
export function useSelecting(store: SelectionStore, scope: string = LIBRARY): boolean {
  return store((s) => s.active && s.scope === scope)
}
