// The library's select mode: long-press a recipe to start, tap others to add or remove them, then act on all of
// them at once from the selection bar (components/SelectionBar.tsx).
import { create } from 'zustand'
import type { ID } from '../types'

interface SelectionState {
  /** select mode is on (it stays on with nothing selected until Done or back) */
  active: boolean
  /** in the order they were picked */
  ids: ID[]
  start(id: ID): void
  toggle(id: ID): void
  setAll(ids: ID[]): void
  clear(): void
}

export const useSelection = create<SelectionState>()((set) => ({
  active: false,
  ids: [],
  start(id) {
    set((s) => ({ active: true, ids: s.ids.includes(id) ? s.ids : [...s.ids, id] }))
  },
  toggle(id) {
    set((s) => ({ ids: s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id] }))
  },
  setAll(ids) {
    set({ active: true, ids: [...ids] })
  },
  clear() {
    set({ active: false, ids: [] })
  },
}))

/** For a card: whether this recipe is selected (re-renders only when that changes). */
export function useIsSelected(id: ID): boolean {
  return useSelection((s) => s.active && s.ids.includes(id))
}
