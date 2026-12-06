// The doors into Cooking help, kept small because they ship with the recipe and cook screens. The help itself (the
// panel with Watch / Techniques / Ask, the glossary card and the in-app video player: HelpLayer.tsx) loads on first
// use. lib/help/store.ts holds what is open.
//   <HelpHost>         mounted once by App: renders nothing until help is first used, then the lazy layer
//   <CookingHelpCard>  on the recipe page: "Watch it made", "Ask about it", and the techniques the recipe uses
//   <HelpButton>       a round button for a top bar (recipe page, cook mode)
//   <WatchButton>      "Watch it made" as a round button (cook mode)
//   <ExplainButton>    under a step: explain it (Claude with a key, the glossary without)
//   <TermMark>         a technique in step text, softly underlined; a tap opens its glossary card
import { ArrowUp, CircleQuestionMark, MessageCircleQuestionMark, MonitorPlay, Play, Sparkles } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Recipe } from '../types'
import { buzz } from '../lib/haptics'
import { askAbout, explainStep, loadHelpLayer, openHelp, openTerm, ownVideo, preloadHelp, useHelp, watchItMade, type HelpTab } from '../lib/help/store'
import { recipeTerms } from '../lib/help/terms'
import { toast } from '../store/toast'
import './HelpDoors.css'

let Layer = makeLazy()
function makeLazy() {
  return lazy(() =>
    loadHelpLayer().catch(() => {
      // A web build offline, or replaced by a new release: say so, and fetch again next time.
      Layer = makeLazy()
      return { default: Unavailable }
    }),
  )
}

function Unavailable() {
  useEffect(() => {
    toast({ text: 'Cooking help couldn’t load. Check your connection.', icon: 'info' })
    useHelp.setState({ used: false, open: false, term: null, video: null })
  }, [])
  return null
}

/** Mounted once (App): the help layer, from the first time anything opens it. */
export function HelpHost() {
  const used = useHelp((s) => s.used)
  if (!used) return null
  return (
    <Suspense fallback={null}>
      <Layer />
    </Suspense>
  )
}

export function CookingHelpCard({ recipe }: { recipe: Recipe }) {
  const terms = useMemo(() => recipeTerms(recipe), [recipe])
  const own = !!ownVideo(recipe)
  return (
    <section className="hc glass-panel" aria-label="Cooking help" onPointerDown={preloadHelp}>
      <div className="hc-head">
        <span className="kicker">Cooking help</span>
        <button type="button" className="hc-more" onClick={() => open(recipe.id, 'techniques', null)}>
          All help
        </button>
      </div>
      <div className="hc-doors">
        <button type="button" className="hc-door hc-watch press" onClick={(e) => watchItMade(recipe, e.currentTarget.querySelector('.hc-door-icon'))}>
          <span className="hc-door-icon">
            <Play size={18} fill="currentColor" strokeWidth={0} />
          </span>
          <span className="hc-door-text">
            <b>Watch it made</b>
            <small>{own ? 'Its own video' : 'From YouTube'}</small>
          </span>
        </button>
        <button type="button" className="hc-door press" onClick={() => open(recipe.id, 'ask', null)}>
          <span className="hc-door-icon soft">
            <MessageCircleQuestionMark size={19} strokeWidth={2.2} />
          </span>
          <span className="hc-door-text">
            <b>Ask about it</b>
            <small>Swaps &amp; tips</small>
          </span>
        </button>
      </div>
      <AskField recipeId={recipe.id} />
      {terms.length > 0 && (
        <div className="hc-terms">
          <p className="hc-terms-title">Techniques in this recipe</p>
          <div className="hc-chips scroll-x">
            {terms.map((t) => (
              <button
                key={t.id}
                type="button"
                className="hc-chip"
                onClick={(e) => {
                  buzz('selection')
                  openTerm(recipe.id, t.id, e.currentTarget)
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

const QUICK = ['Can I make it ahead?', 'What can I swap?', 'How do I know it’s done?', 'Can I halve it?']

/** Ask about this recipe right here: type a question (or tap a common one) and Claude's answer opens beside it. */
function AskField({ recipeId }: { recipeId: string }) {
  const [text, setText] = useState('')
  const ask = (q: string) => {
    const question = q.trim()
    if (!question) return
    buzz('light')
    setText('')
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    askAbout(recipeId, question)
  }
  return (
    <div className="hc-ask">
      <form
        className="hc-ask-field"
        onSubmit={(e) => {
          e.preventDefault()
          ask(text)
        }}
      >
        <Sparkles size={17} strokeWidth={2.3} aria-hidden />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={preloadHelp}
          placeholder="Ask AI anything about this recipe"
          enterKeyHint="send"
          aria-label="Ask a question about this recipe"
        />
        <button type="submit" className="hc-ask-send" aria-label="Ask" disabled={!text.trim()}>
          <ArrowUp size={17} strokeWidth={2.6} />
        </button>
      </form>
      <div className="hc-ask-quick scroll-x">
        {QUICK.map((q) => (
          <button key={q} type="button" className="hc-chip" onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

function open(recipeId: string, tab: HelpTab, step?: number | null) {
  buzz('light')
  openHelp(recipeId, { tab, step })
}

/** A round help button for a top bar. */
export function HelpButton({ recipeId, className = 'icon-btn glass', tab = 'watch', step, label }: { recipeId: string; className?: string; tab?: HelpTab; step?: number | null; label?: ReactNode }) {
  return (
    <button type="button" className={className} aria-label="Cooking help" onPointerDown={preloadHelp} onClick={() => open(recipeId, tab, step)}>
      <CircleQuestionMark size={22} strokeWidth={2.3} />
      {label}
    </button>
  )
}

/** "Watch it made" as a round button (cook mode's top bar). */
export function WatchButton({ recipe, className, label }: { recipe: Recipe; className?: string; label?: ReactNode }) {
  return (
    <button type="button" className={className} aria-label="Watch it made" onPointerDown={preloadHelp} onClick={(e) => watchItMade(recipe, e.currentTarget)}>
      <MonitorPlay size={21} strokeWidth={2.2} />
      {label}
    </button>
  )
}

/** A light "Explain" under a step. */
export function ExplainButton({ recipeId, index, large }: { recipeId: string; index: number; large?: boolean }) {
  return (
    <button
      type="button"
      className={`help-explain ${large ? 'lg' : ''}`}
      onPointerDown={preloadHelp}
      onClick={(e) => {
        e.stopPropagation()
        buzz('light')
        explainStep(recipeId, index)
      }}
    >
      <Sparkles size={large ? 17 : 14} strokeWidth={2.3} />
      {large ? 'Explain this step' : 'Explain'}
    </button>
  )
}

/** A technique in step text: a soft dotted underline; a tap opens what it means. */
export function TermMark({ id, recipeId, children }: { id: string; recipeId: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className="term"
      data-term={id}
      onPointerDown={preloadHelp}
      onClick={(e) => {
        e.stopPropagation()
        buzz('selection')
        openTerm(recipeId, id, e.currentTarget)
      }}
    >
      {children}
    </button>
  )
}
