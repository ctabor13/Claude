// The Cooking help panel: Watch (videos of the recipe), Techniques (what the recipe's terms mean) and Ask (Claude).
// On a phone it is a full-height sheet; on a wide screen (a kitchen display) it is a panel beside the recipe or the
// steps, which make room for it rather than being covered, with the video playing at its top.
import { AnimatePresence, motion } from 'motion/react'
import { GraduationCap, MessageCircleQuestionMark, MonitorPlay, X } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Recipe } from '../types'
import { overlayRoot } from './Sheet'
import { useBackHandler } from '../lib/back'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { useReduceMotion } from '../lib/motionPref'
import { closeHelp, setHelpTab, setPlayerMode, useHelp, type HelpTab } from '../lib/help/store'
import { recipeTerms } from '../lib/help/terms'
import { VideoSheet } from './VideoSheet'
import { AskPanel } from './AskPanel'
import { GlossaryCard } from './TermCard'

const TABS: { id: HelpTab; label: string; icon: ReactNode }[] = [
  { id: 'watch', label: 'Watch', icon: <MonitorPlay size={16} strokeWidth={2.3} /> },
  { id: 'techniques', label: 'Techniques', icon: <GraduationCap size={16} strokeWidth={2.3} /> },
  { id: 'ask', label: 'Ask', icon: <MessageCircleQuestionMark size={16} strokeWidth={2.3} /> },
]

export function HelpPanel({ recipe, where, wide }: { recipe: Recipe; where: 'recipe' | 'cook'; wide: boolean }) {
  const tab = useHelp((s) => s.tab)
  return (
    <div className="hp">
      <div className="hp-tabbar">
        <div className="hp-tabs seg" role="tablist" aria-label="Cooking help">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? 'on' : ''}
              onClick={() => {
                buzz('selection')
                setHelpTab(t.id)
              }}
            >
              {tab === t.id && <motion.span layoutId="help-tab" className="seg-pill" transition={spring.pill} />}
              <span className="hp-tab-label">
                {t.icon}
                {t.label}
              </span>
            </button>
          ))}
        </div>
      </div>
      <motion.div key={tab} className="hp-pane" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
        {tab === 'watch' ? <VideoSheet recipe={recipe} wide={wide} /> : tab === 'techniques' ? <Techniques recipe={recipe} /> : <AskPanel recipe={recipe} where={where} />}
      </motion.div>
    </div>
  )
}

function Techniques({ recipe }: { recipe: Recipe }) {
  const terms = useMemo(() => recipeTerms(recipe), [recipe])
  if (!terms.length)
    return (
      <div className="ht-empty">
        <GraduationCap size={26} strokeWidth={2} />
        <b>No special techniques here</b>
        <p>Everything in this recipe is everyday cooking. If a step still isn’t clear, tap Explain under it, or ask.</p>
        <button type="button" className="btn btn-soft" onClick={() => (buzz('selection'), setHelpTab('ask'))}>
          <MessageCircleQuestionMark size={17} /> Ask about it
        </button>
      </div>
    )
  return (
    <div className="ht">
      <p className="ht-sub">
        {terms.length === 1 ? 'One technique' : `${terms.length} techniques`} in this recipe, in plain words. They’re underlined in the steps too.
      </p>
      {terms.map((t, i) => (
        <GlossaryCard key={t.id} id={t.id} recipeId={recipe.id} steps={t.steps} i={i} />
      ))}
    </div>
  )
}

/** Wide screens: the panel beside the recipe or the steps (the screen makes room: html.help-docked in Help.css). */
export function HelpDock({ open, recipe, where }: { open: boolean; recipe: Recipe; where: 'recipe' | 'cook' }) {
  const reduce = useReduceMotion()
  const video = useHelp((s) => s.video)
  const mode = useHelp((s) => s.mode)
  const docked = !!video && mode !== 'mini'
  const close = () => {
    buzz('light')
    // a video keeps playing in the corner
    if (docked) setPlayerMode('mini')
    closeHelp()
  }
  useBackHandler(open, close)
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.aside
          key="dock"
          className={`hd ${where === 'cook' ? 'cook-theme' : ''} ${docked ? 'with-video' : ''}`}
          aria-label="Cooking help"
          initial={reduce ? { opacity: 0 } : { x: '104%' }}
          animate={reduce ? { opacity: 1 } : { x: 0 }}
          exit={reduce ? { opacity: 0 } : { x: '104%', transition: { ...spring.sheet, restDelta: 2 } }}
          transition={reduce ? { duration: 0.16 } : spring.sheet}
        >
          <header className="hd-head">
            <div className="hd-head-text">
              <span className="kicker">Cooking help</span>
              <h2 className="display">{recipe.title}</h2>
            </div>
            <button type="button" className="icon-btn" aria-label="Close cooking help" onClick={close}>
              <X size={22} strokeWidth={2.4} />
            </button>
          </header>
          <div className="hd-body scroll-y">
            {docked && <div className="hd-player-space" aria-hidden />}
            <HelpPanel recipe={recipe} where={where} wide />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>,
    overlayRoot(),
  )
}
