// The recipe browser's import controller (loaded with the browser, lib/browser.ts). It answers the page overlay:
// a scan becomes an import with the shared progress model, its progress is pushed back into the page several
// times a second, and a recipe that is read opens on the Import Review screen as the browser fades away.
import type { BrowserMessage, RecipeBrowserPlugin } from './browser'
import type { ParsedRecipe } from './parse'
import { ImportProgress, type ProgressSnapshot } from './importProgress'
import { isVideoUrl, runAiImport, runPageImport, settled, type BrowserPage } from './importRun'
import { ImportError, aiImportAvailable } from './importRecipe'
import { buzz } from './haptics'
import { useData } from '../store/data'
import { useNav } from '../store/nav'

const now = () => performance.now()

let plugin: RecipeBrowserPlugin | null = null
/** bumped whenever the current import stops mattering (cancel, a new page, the browser closed) */
let job = 0
let page: BrowserPage | null = null
/** what Claude would read if the user asks for it after a miss */
let aiText = ''
/** a finished import waiting for the overlay's flourish to end */
let ready: { draft: ParsedRecipe; favicon?: string } | null = null
let pumpTimer: ReturnType<typeof setInterval> | null = null
let finishTimer: ReturnType<typeof setTimeout> | null = null

export async function attach(p: RecipeBrowserPlugin, hooks: { onClosed: () => void }) {
  plugin = p
  await p.addListener('message', (m) => void onMessage(m))
  await p.addListener('closed', () => {
    stop()
    hooks.onClosed()
  })
}

function post(message: Record<string, unknown>) {
  void plugin?.post({ message }).catch(() => {})
}

function stop() {
  job++
  if (pumpTimer) clearInterval(pumpTimer)
  if (finishTimer) clearTimeout(finishTimer)
  pumpTimer = null
  finishTimer = null
}

async function onMessage(m: BrowserMessage) {
  switch (m.type) {
    case 'scan':
      page = { url: m.url, html: m.html, title: m.title, text: m.text, image: m.image, favicon: m.favicon }
      ready = null
      buzz('light')
      return run('page')
    case 'ai':
      if (!page) return
      buzz('light')
      return run('ai')
    case 'finished':
      return present()
    case 'cancel':
    case 'dismiss':
      stop()
      return
    case 'page':
      stop()
      ready = null
      return
  }
}

/** Sends the model's state to the overlay ~11 times a second (a dialog covers this WebView, so timers, not rAF). */
function pump(model: ImportProgress, my: number) {
  if (pumpTimer) clearInterval(pumpTimer)
  let last = ''
  const tick = () => {
    if (my !== job) return
    const s = model.sample(now())
    const key = `${s.value.toFixed(3)}|${s.label}|${s.items.map((i) => `${i.id}${i.ok}${i.count ?? ''}`).join()}`
    if (key === last) return
    last = key
    post({ type: 'progress', value: s.value, label: s.label, items: s.items })
  }
  tick()
  pumpTimer = setInterval(tick, 90)
}

async function run(kind: 'page' | 'ai') {
  if (!page) return
  stop()
  const my = job
  const current = page
  const model = new ImportProgress(kind === 'ai' ? 'ai' : isVideoUrl(current.url) ? 'video' : 'page', now())
  pump(model, my)
  try {
    const corsProxy = useData.getState().settings.corsProxy || undefined
    const recipe =
      kind === 'ai'
        ? await runAiImport({ text: aiText, sourceUrl: current.url }, model, { image: current.image })
        : await runPageImport(current, model, { corsProxy })
    if (my !== job) return
    await settled(model)
    if (my !== job) return
    finish(recipe, model.sample(now()), my)
  } catch (e) {
    if (my !== job) return
    failed(e, current)
  }
}

function finish(draft: ParsedRecipe, s: ProgressSnapshot, my: number) {
  if (pumpTimer) clearInterval(pumpTimer)
  pumpTimer = null
  ready = { draft, favicon: page?.favicon }
  buzz('success')
  post({ type: 'done', title: draft.title?.trim() || 'Untitled recipe', items: s.items })
  // The overlay says 'finished' after its flourish; if it never does (a page that broke it), carry on anyway.
  finishTimer = setTimeout(() => {
    if (my === job) void present()
  }, 4600)
}

async function present() {
  const r = ready
  ready = null
  if (finishTimer) clearTimeout(finishTimer)
  finishTimer = null
  void plugin?.close({ reason: 'imported' }).catch(() => {})
  if (!r) return
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  nav.push({ name: 'import', draft: r.draft, favicon: r.favicon, from: 'browser' })
}

const TITLES: Partial<Record<string, string>> = {
  notfound: 'No recipe card here',
  nocaption: 'The recipe isn’t in the caption',
  offline: 'You’re offline',
  unreachable: 'Couldn’t open that post',
}

function failed(e: unknown, current: BrowserPage) {
  if (pumpTimer) clearInterval(pumpTimer)
  pumpTimer = null
  buzz('warning')
  const kind = e instanceof ImportError ? e.kind : 'ai'
  // Claude gets the caption of a video, or the page's text, to read.
  aiText =
    e instanceof ImportError && e.caption
      ? e.caption
      : [current.title, current.text].filter(Boolean).join('\n\n').slice(0, 30_000)
  const canAi = aiImportAvailable() && aiText.trim().length >= 60 && kind !== 'offline'
  const message =
    kind === 'notfound'
      ? "This page doesn't have a recipe card we can read. Try the recipe's own page, or keep browsing."
      : e instanceof Error && e.message
        ? e.message
        : 'Something went wrong. Try again in a moment.'
  post({ type: 'fail', title: TITLES[kind] ?? 'That didn’t work', message, ai: canAi })
}
