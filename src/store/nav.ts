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
  /** a cookbook someone sent me (or I sent): its recipes, the note, Save cookbook (screens/SharedCookbook.tsx) */
  | { name: 'cookbookShare'; id: string }
  /** someone's profile (screens/Profile.tsx): what you've shared, their favourites and ratings; mine is a preview */
  | { name: 'profile'; uid: string }
  /** one recipe from someone's profile, read-only, with Save to my recipes; `origin` is the card's morph prefix */
  | { name: 'showcase'; uid: string; id: string; origin?: string }
  /** another household member's recipe that the shared plan uses, read-only, with Save to my recipes */
  | { name: 'householdRecipe'; hid: string; id: ID; origin?: string }
  /** online recipe search (lib/discover), starting from `query`; with `open`, that result's preview */
  | { name: 'discover'; query?: string; open?: DiscoverResult }
  /**
   * Importing a recipe (screens/Import.tsx): with `url`, reads that link (the full-screen "Importing" scan) and then
   * shows it for review; with `draft`, goes straight to the review ("Add to your recipes"). `text` is what came with a
   * shared link (offered if the link can't be read), `favicon` the site's icon, `from: 'browser'` the recipe browser.
   */
  | { name: 'import'; url?: string; draft?: ParsedRecipe; text?: string; favicon?: string; from?: 'link' | 'browser' }
  /** Scan a recipe (screens/ScanImport.tsx): scan or pick the pages of one recipe; `pages` start it with images. Open with openPhotoImport() (lib/photoImport.ts). */
  | { name: 'scan'; pages?: Blob[] }
  /** "Import anything" (screens/FileImport.tsx): read any files into recipes. Open with openFileImport() (lib/fileImport). */
  | { name: 'fileImport'; inbox: string }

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
  /** text to open the import sheet's text pane with, and the page it came from */
  importAsText: { text: string; sourceUrl: string | null } | null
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
  /** Opens the import sheet's text pane on `text` (e.g. a caption, after a link couldn't be read), with its source. */
  openTextImport(text: string, sourceUrl?: string | null): void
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
  importAsText: null,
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
  setAddOpen: (addOpen) => set(addOpen ? { addOpen } : { addOpen, importText: null, importImage: null, importAsText: null }),
  openImport: (importText) => set({ addOpen: true, importText, importImage: null, importAsText: null }),
  openImportImage: (importImage, text) => set({ addOpen: true, importImage, importText: text?.trim() || null, importAsText: null }),
  openTextImport: (text, sourceUrl) =>
    set({ addOpen: true, importText: null, importImage: null, importAsText: { text, sourceUrl: sourceUrl ?? null } }),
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
