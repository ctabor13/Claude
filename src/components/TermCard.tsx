// What a technique means, from the built-in glossary (works offline, no key): the small card that opens beside a
// marked word in a step, and the same explanation as a block in the Techniques tab and in "Explain" without a key.
import { AnimatePresence, motion } from 'motion/react'
import { Lightbulb, MessageCircleQuestionMark, Play, TriangleAlert, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { Recipe } from '../types'
import { overlayRoot } from './Sheet'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { useReduceMotion } from '../lib/motionPref'
import { spring } from '../lib/motion'
import { askAbout, closeTerm, useHelp } from '../lib/help/store'
import { glossary } from '../lib/help/glossary'
import { stepTerms, termById, watchLabel } from '../lib/help/terms'
import { watchTechnique } from '../lib/help/actions'

export function TermCard({ recipe }: { recipe: Recipe }) {
  const term = useHelp((s) => s.term)
  useBackHandler(!!term, closeTerm)
  return createPortal(
    <AnimatePresence>{term && term.recipeId === recipe.id && <Card key={term.key} id={term.id} rect={term.rect} recipe={recipe} />}</AnimatePresence>,
    overlayRoot(),
  )
}

function Card({ id, rect, recipe }: { id: string; rect: { x: number; y: number; w: number; h: number }; recipe: Recipe }) {
  const reduce = useReduceMotion()
  const card = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean; max?: number } | null>(null)
  const t = termById(id)
  const g = glossary(id)

  // Beside the word, never over it: below when it fits, else above; when neither fits, on the roomier side,
  // scrolling inside. Always within the app's column.
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const layer = overlayRoot().getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const x = rect.x - layer.left + rect.w / 2 - w / 2
    const left = Math.max(12, Math.min(layer.width - w - 12, x))
    const wordTop = rect.y - layer.top
    const wordBottom = wordTop + rect.h
    const roomBelow = layer.height - wordBottom - 22
    const roomAbove = wordTop - 22
    const below = h <= roomBelow || (h > roomAbove && roomBelow >= roomAbove)
    const max = Math.max(180, below ? roomBelow : roomAbove)
    const height = Math.min(h, max)
    const top = below ? Math.min(layer.height - height - 12, wordBottom + 10) : Math.max(12, wordTop - height - 10)
    setPos({ left, top, below, max: h > max ? max : undefined })
  }, [rect])

  if (!t || !g) return null
  return (
    <div className="tc-layer">
      <motion.div className="tc-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={closeTerm} />
      <motion.div
        ref={card}
        className="tc glass-blur"
        role="dialog"
        aria-label={t.label}
        style={{ left: pos?.left ?? 12, top: pos?.top ?? 0, maxHeight: pos?.max, visibility: pos ? 'visible' : 'hidden', transformOrigin: pos?.below ? '50% 0%' : '50% 100%' }}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: pos?.below === false ? 10 : -10 }}
        animate={pos ? { opacity: 1, scale: 1, y: 0 } : undefined}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.95, transition: { duration: 0.14 } }}
        transition={spring.pop}
      >
        <div className="tc-scroll">
          <div className="tc-head">
            <div>
              <p className="kicker">Technique</p>
              <h3 className="display tc-title">{t.label}</h3>
            </div>
            <button type="button" className="icon-btn tc-close" aria-label="Close" onClick={closeTerm}>
              <X size={20} strokeWidth={2.4} />
            </button>
          </div>
          <GlossaryBody id={id} />
        </div>
        {/* the actions stay in view when a short screen makes the card scroll */}
        <div className="tc-actions">
          <button
            type="button"
            className="btn btn-primary tc-watch"
            onClick={() => {
              buzz('light')
              closeTerm()
              watchTechnique(recipe.id, id)
            }}
          >
            <Play size={16} fill="currentColor" strokeWidth={0} /> {watchLabel(t)}
          </button>
          <button
            type="button"
            className="btn btn-soft tc-ask"
            aria-label={`Ask about ${t.label.toLowerCase()}`}
            onClick={() => {
              buzz('light')
              askAbout(recipe.id, t.noun ? `How do I get ${t.label.toLowerCase()} right in this recipe?` : `How do I ${t.how ?? t.label.toLowerCase()} for this recipe?`)
            }}
          >
            <MessageCircleQuestionMark size={17} />
          </button>
        </div>
      </motion.div>
    </div>
  )
}

/** What it is, why it matters, the usual mistake. */
export function GlossaryBody({ id, compact }: { id: string; compact?: boolean }) {
  const g = glossary(id)
  if (!g) return null
  return (
    <div className={`gl ${compact ? 'compact' : ''}`}>
      <p className="gl-what">{g.what}</p>
      <div className="gl-row">
        <span className="gl-icon why">
          <Lightbulb size={15} strokeWidth={2.4} />
        </span>
        <p>
          <b>Why it matters. </b>
          {g.why}
        </p>
      </div>
      <div className="gl-row">
        <span className="gl-icon warn">
          <TriangleAlert size={15} strokeWidth={2.4} />
        </span>
        <p>
          <b>Common mistake. </b>
          {g.mistake}
        </p>
      </div>
    </div>
  )
}

/** One technique as a card in a list (the Techniques tab, a step explained without a key). */
export function GlossaryCard({ id, recipeId, steps, i = 0 }: { id: string; recipeId: string; steps?: number[]; i?: number }) {
  const t = termById(id)
  if (!t) return null
  return (
    <article className="gc glass-panel" style={{ '--i': i } as CSSProperties}>
      <header className="gc-head">
        <h4 className="display">{t.label}</h4>
        {steps && steps.length > 0 && <span className="gc-steps">{steps.length === 1 ? `Step ${steps[0] + 1}` : `Steps ${steps.map((s) => s + 1).join(', ')}`}</span>}
      </header>
      <GlossaryBody id={id} compact />
      <button
        type="button"
        className="gc-watch"
        onClick={() => {
          buzz('light')
          watchTechnique(recipeId, id)
        }}
      >
        <Play size={14} fill="currentColor" strokeWidth={0} /> {watchLabel(t)}
      </button>
    </article>
  )
}

/** "Explain" without a key: the step, and what its techniques mean. */
export function StepGlossary({ recipe, step }: { recipe: Recipe; step: number }) {
  const s = recipe.steps[step]
  if (!s) return null
  const ids = stepTerms(s.text)
  return (
    <div className="sg">
      <p className="kicker">Step {step + 1}</p>
      <p className="sg-text">{s.text}</p>
      {ids.length ? (
        ids.map((id, i) => <GlossaryCard key={id} id={id} recipeId={recipe.id} i={i} />)
      ) : (
        <p className="sg-none">Nothing unusual in this step: no special techniques spotted.</p>
      )}
    </div>
  )
}
