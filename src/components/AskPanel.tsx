// The Ask tab of Cooking help: a small chat about this recipe. Claude answers with the whole recipe (and, in cook
// mode, the step you're on) in mind; the answer streams in as it's written; the conversation stays for the session.
// A video Claude suggests becomes a chip that plays it here. Without a key: the step's glossary (for "Explain") and
// a friendly way to add one, with the glossary and videos still a tap away.
import { ArrowUp, GraduationCap, MonitorPlay, Play, Sparkles, Square, TriangleAlert, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import type { Recipe } from '../types'
import { useData } from '../store/data'
import { useNav } from '../store/nav'
import { uid } from '../lib/id'
import { buzz } from '../lib/haptics'
import { closeHelp, cookStepOf, setHelpTab, useHelp } from '../lib/help/store'
import { explainPrompt, recipeContext, suggestedQuestions, type AskContext } from '../lib/help/context'
import { answerParts, blocks, type Inline } from '../lib/help/answer'
import { watchSuggested } from '../lib/help/actions'
import { StepGlossary } from './TermCard'

interface Msg {
  id: string
  role: 'user' | 'assistant'
  /** what the bubble shows (a user's question, or the answer so far) */
  text: string
  /** what Claude was asked, when it differs from the bubble ("Explain step 3" asks for more) */
  prompt?: string
  status?: 'streaming' | 'done' | 'error' | 'stopped'
  error?: string
}

/** Conversations per recipe, for the session. */
const useChats = create<{ chats: Record<string, Msg[]> }>()(() => ({ chats: {} }))
const EMPTY: Msg[] = []
/** Requests from elsewhere (Explain, a term card) already sent. */
const handled = new Set<number>()
const running = new Map<string, AbortController>()

function update(recipeId: string, fn: (l: Msg[]) => Msg[]) {
  useChats.setState((s) => ({ chats: { ...s.chats, [recipeId]: fn(s.chats[recipeId] ?? []) } }))
}
const patch = (recipeId: string, id: string, p: Partial<Msg> | ((m: Msg) => Partial<Msg>)) =>
  update(recipeId, (l) => l.map((m) => (m.id === id ? { ...m, ...(typeof p === 'function' ? p(m) : p) } : m)))

async function send(recipe: Recipe, label: string, prompt: string | undefined, ctx: AskContext, apiKey: string) {
  if (running.has(recipe.id) || !label.trim()) return
  const before = useChats.getState().chats[recipe.id] ?? []
  const q: Msg = { id: uid(), role: 'user', text: label.trim(), prompt }
  const a: Msg = { id: uid(), role: 'assistant', text: '', status: 'streaming' }
  update(recipe.id, (l) => [...l, q, a])
  const turns = [...before.filter((m) => m.role === 'user' || m.status === 'done' || m.status === 'stopped'), q].map((m) => ({
    role: m.role,
    text: m.role === 'user' ? (m.prompt ?? m.text) : answerParts(m.text).text,
  }))
  const ctl = new AbortController()
  running.set(recipe.id, ctl)
  // Words arrive faster than the screen redraws: gather them and paint once a frame.
  let pending = ''
  let raf = 0
  const flush = () => {
    raf = 0
    if (!pending) return
    const add = pending
    pending = ''
    patch(recipe.id, a.id, (m) => ({ text: m.text + add }))
  }
  try {
    const { askClaude } = await import('../lib/help/ask')
    const { truncated } = await askClaude({
      apiKey,
      context: recipeContext(recipe, ctx),
      turns,
      signal: ctl.signal,
      onText: (d) => {
        pending += d
        raf ||= requestAnimationFrame(flush)
      },
    })
    cancelAnimationFrame(raf)
    flush()
    patch(recipe.id, a.id, (m) => ({ status: 'done', text: truncated ? m.text.trimEnd() + '…' : m.text }))
    buzz('light')
  } catch (e) {
    cancelAnimationFrame(raf)
    flush()
    if (ctl.signal.aborted) patch(recipe.id, a.id, { status: 'stopped' })
    else patch(recipe.id, a.id, { status: 'error', error: e instanceof Error ? e.message : 'Something went wrong while asking Claude.' })
  } finally {
    running.delete(recipe.id)
  }
}

export function AskPanel({ recipe, where }: { recipe: Recipe; where: 'recipe' | 'cook' }) {
  const apiKey = useData((s) => s.settings.aiKey?.trim() ?? '')
  const ask = useHelp((s) => s.ask)
  const focus = useHelp((s) => s.step)
  const msgs = useChats((s) => s.chats[recipe.id]) ?? EMPTY
  const busy = msgs.some((m) => m.status === 'streaming')
  const servings = useNav((s) => {
    const r = s.stack.at(-1)?.route
    return r && (r.name === 'cook' || r.name === 'recipe') && r.id === recipe.id ? r.servings : undefined
  })

  const ask1 = (label: string, prompt?: string, step?: number | null) => {
    if (!apiKey) return
    buzz('light')
    const s = step ?? (where === 'cook' ? (cookStepOf(recipe.id) ?? focus) : focus)
    void send(recipe, label, prompt, { step: s, where, servings }, apiKey)
  }

  // Explain, or a question from a term card: sent once, as soon as the tab is here.
  useEffect(() => {
    if (!ask || handled.has(ask.key)) return
    handled.add(ask.key)
    if (!apiKey) return
    const explain = ask.step != null && /^Explain step/.test(ask.label)
    ask1(ask.label, ask.prompt ?? (explain ? explainPrompt(recipe, ask.step!) : undefined), ask.step)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.key, apiKey])

  // Follow the answer as it grows, unless you've scrolled up to read.
  const end = useRef<HTMLDivElement>(null)
  const last = msgs.at(-1)
  useLayoutEffect(() => {
    const sc = end.current?.closest('.scroll-y')
    if (!sc) return
    if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160) sc.scrollTop = sc.scrollHeight
  }, [msgs.length, last?.text])

  if (!apiKey) return <NoKey recipe={recipe} step={focus} />

  return (
    <div className="as">
      {msgs.length === 0 ? (
        <div className="as-intro">
          <span className="as-intro-icon">
            <Sparkles size={20} strokeWidth={2.2} />
          </span>
          <div>
            <b>Ask about {recipe.title}</b>
            <p>Claude knows this recipe{where === 'cook' ? ' and the step you’re on' : ''}. Ask about swaps, timing, or what “done” looks like.</p>
          </div>
        </div>
      ) : (
        <div className="as-msgs" aria-live="polite">
          {msgs.map((m) => (
            <Bubble key={m.id} m={m} recipeId={recipe.id} />
          ))}
        </div>
      )}

      {!busy && (
        <div className={`as-suggest ${msgs.length ? 'after' : ''}`}>
          {suggestedQuestions(recipe, focus)
            .slice(0, msgs.length ? 3 : 6)
            .map((q) => (
              <button key={q} type="button" className="as-chip" onClick={() => ask1(q)}>
                {q}
              </button>
            ))}
        </div>
      )}
      <div ref={end} />
      <Composer
        busy={busy}
        step={focus}
        onClearStep={() => useHelp.setState({ step: null })}
        onSend={(t) => ask1(t)}
        onStop={() => running.get(recipe.id)?.abort()}
      />
    </div>
  )
}

function Composer({ busy, step, onSend, onStop, onClearStep }: { busy: boolean; step: number | null; onSend: (t: string) => void; onStop: () => void; onClearStep: () => void }) {
  const [text, setText] = useState('')
  const submit = () => {
    const t = text.trim()
    if (!t || busy) return
    onSend(t)
    setText('')
  }
  return (
    <div className="as-composer">
      {step != null && (
        <span className="as-step">
          About step {step + 1}
          <button type="button" aria-label="Not about this step" onClick={onClearStep}>
            <X size={13} strokeWidth={2.8} />
          </button>
        </span>
      )}
      <div className="as-field field">
        <textarea
          value={text}
          rows={1}
          placeholder="Ask anything about this recipe"
          aria-label="Your question"
          enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {busy ? (
          <button type="button" className="as-send stop" aria-label="Stop the answer" onClick={onStop}>
            <Square size={14} fill="currentColor" strokeWidth={0} />
          </button>
        ) : (
          <button type="button" className="as-send" aria-label="Ask" disabled={!text.trim()} onClick={submit}>
            <ArrowUp size={19} strokeWidth={2.8} />
          </button>
        )}
      </div>
    </div>
  )
}

function Bubble({ m, recipeId }: { m: Msg; recipeId: string }) {
  if (m.role === 'user') {
    return (
      <div className="ab ab-user">
        <p>{m.text}</p>
      </div>
    )
  }
  const { text, videos } = answerParts(m.text)
  const streaming = m.status === 'streaming'
  return (
    <div className={`ab ab-ai ${streaming ? 'streaming' : ''}`}>
      {!text && streaming ? (
        <span className="ab-thinking" aria-label="Claude is writing">
          <i />
          <i />
          <i />
        </span>
      ) : (
        <Rich text={text} caret={streaming} />
      )}
      {m.status === 'stopped' && <p className="ab-note">Stopped.</p>}
      {m.status === 'error' && (
        <p className="ab-error">
          <TriangleAlert size={15} /> {m.error}
        </p>
      )}
      {!streaming &&
        videos.map((q) => (
          <button
            key={q}
            type="button"
            className="ab-video"
            onClick={() => {
              buzz('light')
              watchSuggested(recipeId, q)
            }}
          >
            <span className="ab-video-icon">
              <Play size={13} fill="currentColor" strokeWidth={0} />
            </span>
            Watch: {q}
          </button>
        ))}
    </div>
  )
}

function Rich({ text, caret }: { text: string; caret?: boolean }) {
  const bs = blocks(text)
  const inl = (parts: Inline[]) => parts.map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : <span key={i}>{p.text}</span>))
  const caretEl = caret ? <span className="ab-caret" aria-hidden /> : null
  return (
    <>
      {bs.map((b, i) => {
        const tail = i === bs.length - 1 ? caretEl : null
        if (b.kind === 'p')
          return (
            <p key={i}>
              {inl(b.parts)}
              {tail}
            </p>
          )
        const items = b.items.map((it, j) => (
          <li key={j}>
            {inl(it)}
            {j === b.items.length - 1 ? tail : null}
          </li>
        ))
        return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>
      })}
    </>
  )
}

function NoKey({ recipe, step }: { recipe: Recipe; step: number | null }) {
  const settings = () => {
    buzz('light')
    closeHelp()
    useNav.getState().push({ name: 'settings' })
  }
  const meanwhile: ReactNode = (
    <div className="as-meanwhile">
      <button type="button" className="as-mw" onClick={() => (buzz('selection'), setHelpTab('techniques'))}>
        <GraduationCap size={18} /> Techniques in this recipe
      </button>
      <button type="button" className="as-mw" onClick={() => (buzz('selection'), setHelpTab('watch'))}>
        <MonitorPlay size={18} /> Watch it made
      </button>
    </div>
  )
  if (step != null && recipe.steps[step]) {
    return (
      <div className="as as-nokey">
        <StepGlossary recipe={recipe} step={step} />
        <p className="as-keynote">
          <Sparkles size={14} /> Add an Anthropic key in{' '}
          <button type="button" className="vs-link" onClick={settings}>
            Settings
          </button>{' '}
          to get a detailed explanation of any step.
        </p>
        {meanwhile}
      </div>
    )
  }
  return (
    <div className="as as-nokey">
      <div className="as-keycard glass-panel">
        <span className="as-intro-icon">
          <Sparkles size={20} strokeWidth={2.2} />
        </span>
        <b className="display">Ask Claude about this recipe</b>
        <p>
          Add your own Anthropic API key in Settings › Import, then ask anything about this recipe: swaps, timing, how to tell it’s done. The key stays on this
          device, and questions are billed to your Anthropic account.
        </p>
        <button type="button" className="btn btn-primary" onClick={settings}>
          Add a key in Settings
        </button>
      </div>
      <p className="vs-label">Meanwhile</p>
      {meanwhile}
    </div>
  )
}
