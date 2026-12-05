// Cooking help's state: which recipe it is helping with, the panel (a sheet on a phone, a panel beside the recipe on
// a wide screen) and its tab, the term card, and the video playing. Small and in the main bundle, so the recipe and
// cook screens can open things; everything that draws them (components/HelpLayer.tsx) loads on first use.
import { create } from 'zustand'
import type { Recipe } from '../../types'
import { buzz } from '../haptics'
import { youtubeId } from '../social'
import { isWide } from '../useWide'

export type HelpTab = 'watch' | 'techniques' | 'ask'
/** full: a phone's full-screen player; mini: docked in a corner; dock: at the top of the wide screen's help panel */
export type PlayerMode = 'full' | 'mini' | 'dock'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface PlayingVideo {
  id: string
  title: string
  channel?: string
  seconds?: number
  /** where it grows from (the result card's thumbnail) */
  from?: Rect | null
  /** the recipe's own video, or one found for it */
  source?: boolean
}

/** A search the Watch tab runs instead of the recipe's own: a technique, or one of the "try instead" searches. */
export interface WatchSearch {
  q: string
  label: string
  kind: 'technique' | 'search'
  /** a confident match plays at once (a technique video asked for from the Ask tab) */
  autoplay?: boolean
}

export interface AskRequest {
  /** what the bubble says ("Explain step 3") */
  label: string
  /** what Claude is asked, when it differs from the label */
  prompt?: string
  /** the step it is about */
  step?: number | null
  key: number
}

interface HelpState {
  /** set once anything has been opened: the help layer loads then */
  used: boolean
  recipeId: string | null
  open: boolean
  tab: HelpTab
  /** the step help is about (Explain, or the step the cook was on when asking) */
  step: number | null
  ask: AskRequest | null
  watch: (WatchSearch & { key: number }) | null
  term: { id: string; rect: Rect; recipeId: string; key: number } | null
  video: (PlayingVideo & { key: number }) | null
  mode: PlayerMode
}

export const useHelp = create<HelpState>()(() => ({
  used: false,
  recipeId: null,
  open: false,
  tab: 'watch',
  step: null,
  ask: null,
  watch: null,
  term: null,
  video: null,
  mode: 'full',
}))

let seq = 0
const next = () => ++seq

/** The step each recipe's cook mode is on (read when a question is asked; not state, so turning pages renders nothing). */
const cookSteps = new Map<string, number>()
export function setCookStep(recipeId: string, index: number) {
  cookSteps.set(recipeId, index)
}
export function cookStepOf(recipeId: string): number | undefined {
  return cookSteps.get(recipeId)
}
export function clearCookStep(recipeId: string) {
  cookSteps.delete(recipeId)
}

/** Switches help to another recipe: what was asked or found for the last one stays with it (see the layer). */
function forRecipe(recipeId: string): Partial<HelpState> {
  const s = useHelp.getState()
  if (s.recipeId === recipeId) return { used: true }
  return { used: true, recipeId, step: null, ask: null, watch: null, term: null, video: null, mode: 'full' }
}

/** Opens the help panel on a tab. */
export function openHelp(recipeId: string, opts: { tab?: HelpTab; step?: number | null } = {}) {
  useHelp.setState((s) => ({
    ...forRecipe(recipeId),
    open: true,
    term: null,
    tab: opts.tab ?? s.tab,
    step: opts.step !== undefined ? opts.step : s.recipeId === recipeId ? s.step : null,
  }))
}

export function closeHelp() {
  useHelp.setState({ open: false, term: null })
}

export function setHelpTab(tab: HelpTab) {
  useHelp.setState({ tab })
}

/** Explain one step: the Ask tab, with that step's question sent (or its glossary shown, without a key). */
export function explainStep(recipeId: string, index: number) {
  useHelp.setState({
    ...forRecipe(recipeId),
    open: true,
    term: null,
    tab: 'ask',
    step: index,
    ask: { label: `Explain step ${index + 1}`, step: index, key: next() },
  })
}

/** Ask a question in the Ask tab (from a suggestion or a term card). */
export function askAbout(recipeId: string, label: string, prompt?: string) {
  useHelp.setState((s) => ({ ...forRecipe(recipeId), open: true, term: null, tab: 'ask', ask: { label, prompt, step: s.step, key: next() } }))
}

/** Shows the glossary card for a term, beside the word that was tapped. */
export function openTerm(recipeId: string, id: string, el: Element | null) {
  const r = el?.getBoundingClientRect()
  const rect = r ? { x: r.left, y: r.top, w: r.width, h: r.height } : { x: window.innerWidth / 2, y: window.innerHeight / 3, w: 0, h: 0 }
  useHelp.setState((s) => ({ ...forRecipe(recipeId), term: { id, rect, recipeId, key: next() }, open: s.recipeId === recipeId ? s.open : false }))
}

export function closeTerm() {
  useHelp.setState({ term: null })
}

/** Videos for a search other than the recipe's own (a technique, a simpler name for the dish). */
export function watchSearch(recipeId: string, search: WatchSearch) {
  useHelp.setState({ ...forRecipe(recipeId), open: true, term: null, tab: 'watch', watch: { ...search, key: next() } })
}

/** Back to the videos of the recipe itself. */
export function clearWatchSearch() {
  useHelp.setState({ watch: null })
}

/** Plays a video in the app: full screen on a phone, at the top of the help panel on a wide screen. */
export function playVideo(recipeId: string, video: PlayingVideo, wide: boolean) {
  useHelp.setState((s) => ({
    ...forRecipe(recipeId),
    term: null,
    video: { ...video, key: next() },
    mode: wide ? 'dock' : 'full',
    open: wide ? true : s.open,
  }))
}

export function setPlayerMode(mode: PlayerMode) {
  useHelp.setState((s) => (s.video ? { mode, open: mode === 'dock' ? true : mode === 'mini' && s.mode === 'full' ? false : s.open } : {}))
}

export function closeVideo() {
  useHelp.setState({ video: null, mode: 'full' })
}

/** Everything closed and forgotten (the recipe's screens are gone). */
export function resetHelp() {
  useHelp.setState({ open: false, term: null, video: null, mode: 'full', ask: null, watch: null, step: null })
}

/** The recipe's own YouTube video, if it was saved from one. */
export function ownVideo(r: Pick<Recipe, 'sourceUrl' | 'originalUrl'>): string | null {
  for (const u of [r.sourceUrl, r.originalUrl]) {
    const id = u ? youtubeId(u) : null
    if (id) return id
  }
  return null
}

/**
 * "Watch it made": the recipe's own video plays at once (it was saved from YouTube); otherwise the Watch tab opens
 * and searches.
 */
export function watchItMade(r: Recipe, from?: Element | null) {
  buzz('light')
  const id = ownVideo(r)
  if (id) {
    const b = from?.getBoundingClientRect()
    playVideo(r.id, { id, title: r.title, channel: r.sourceName || r.author || undefined, source: true, from: b ? { x: b.left, y: b.top, w: b.width, h: b.height } : null }, isWide())
    return
  }
  openHelp(r.id, { tab: 'watch' })
}

/** The help layer's code: loaded on first use, or ahead of it when a finger lands on a help button. */
export const loadHelpLayer = () => import('../../components/HelpLayer')
export function preloadHelp() {
  void loadHelpLayer().catch(() => {})
}
