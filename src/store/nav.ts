// Navigation: a tab root plus a stack of pushed screens. Screens animate in/out; every push registers a back entry.
import { create } from 'zustand'
import type { ID, UnitSystem } from '../types'
import type { ParsedRecipe } from '../lib/parse'
import type { DiscoverResult } from '../lib/discover/types'
import { uid } from '../lib/id'

export type Tab = 'recipes' | 'cookbooks' | 'plan' | 'groceries'

export type Route =
  | {
      name: 'recipe'
      id: ID
      /** layoutId prefix of the element that opened it, for the shared-element morph */
      origin?: string
      /** servings to open at (a planned meal's), instead of the recipe's own */
      servings?: number
    }
  | { name: 'cook'; id: ID; servings?: number; /** units chosen on the recipe page */ system?: UnitSystem }
  | { name: 'edit'; id?: ID; draft?: ParsedRecipe }
  | { name: 'collection'; id: ID | 'favorites' | 'all' }
  | { name: 'settings' }
  /** messages + recipes shared with me (lib/cloud/social) */
  | { name: 'inbox'; tab?: 'messages' | 'shared' | 'friends' }
  /** the one-to-one chat with this person */
  | { name: 'chat'; uid: string }
  /** a recipe someone sent me (a share), before or after saving it */
  | { name: 'shared'; id: string }
  /** online recipe search (lib/discover), starting from `query`; with `open`, that result's preview */
  | { name: 'discover'; query?: string; open?: DiscoverResult }

export interface StackItem {
  key: string
  route: Route
}

interface Nav {
  tab: Tab
  stack: StackItem[]
  /** set while the add/import sheet is open */
  addOpen: boolean
  /** text or link shared into the app, waiting in the import sheet */
  importText: string | null
  /** an image shared into the app (JPEG data URL), waiting to be read with AI in the import sheet */
  importImage: string | null
  /** a tag the Library should filter by (set by tapping a tag on a recipe); the Library clears it once applied */
  libraryTag: string | null
  setTab(t: Tab): void
  push(r: Route): void
  pop(): void
  popTo(key: string): void
  replaceTop(r: Route): void
  setAddOpen(open: boolean): void
  openImport(text: string): void
  /** Opens the import sheet on an image to read with AI; `text` is anything shared along with it. */
  openImportImage(image: string, text?: string | null): void
  /** Closes pushed screens and shows the Library filtered to one tag. */
  showTag(tag: string): void
  clearLibraryTag(): void
}

export const useNav = create<Nav>()((set) => ({
  tab: 'recipes',
  stack: [],
  addOpen: false,
  importText: null,
  importImage: null,
  libraryTag: null,
  setTab: (tab) => set({ tab }),
  push: (route) => set((s) => ({ stack: [...s.stack, { key: uid('k'), route }] })),
  pop: () => set((s) => ({ stack: s.stack.slice(0, -1) })),
  popTo: (key) =>
    set((s) => {
      const i = s.stack.findIndex((x) => x.key === key)
      return i === -1 ? {} : { stack: s.stack.slice(0, i) }
    }),
  replaceTop: (route) =>
    set((s) => ({ stack: [...s.stack.slice(0, -1), { key: uid('k'), route }] })),
  setAddOpen: (addOpen) => set(addOpen ? { addOpen } : { addOpen, importText: null, importImage: null }),
  openImport: (importText) => set({ addOpen: true, importText, importImage: null }),
  openImportImage: (importImage, text) => set({ addOpen: true, importImage, importText: text?.trim() || null }),
  showTag: (libraryTag) => set({ tab: 'recipes', stack: [], libraryTag }),
  clearLibraryTag: () => set({ libraryTag: null }),
}))

export const nav = {
  push: (r: Route) => useNav.getState().push(r),
  pop: () => useNav.getState().pop(),
  openRecipe: (id: ID, origin?: string, servings?: number | null) =>
    useNav.getState().push({ name: 'recipe', id, origin, servings: servings || undefined }),
  replaceTop: (r: Route) => useNav.getState().replaceTop(r),
}
