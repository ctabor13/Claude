// "Import anything": drop or pick any files (PDF, Word, web pages, photos, emails, app exports, zips...). Each gets a
// card that shows what it turned out to be and how the reading goes; one recipe opens in the editor by itself,
// several open a chooser to add them in one go. Opened with openFileImport() (lib/fileImport).
import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react'
import {
  ArrowLeft, BookOpenText, Check, ChevronRight, DatabaseBackup, FileArchive, FileCode, FileImage, FileJson, FileQuestionMark,
  FileSpreadsheet, FileText, FileType, Files, Globe, Mail, Plus, Presentation, RotateCcw, ScrollText, Settings2, Sparkles, SquarePen,
  TriangleAlert, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { nav, useNav } from '../store/nav'
import { Sheet } from '../components/Sheet'
import { buzz } from '../lib/haptics'
import { spring } from '../lib/motion'
import { plural } from '../lib/format'
import { aiImportAvailable } from '../lib/importRecipe'
import { listenInbox, takeInboxFiles } from '../lib/fileImport'
import { createQueue, type Job, type Queue } from '../lib/fileImport/jobs'
import type { ErrorKind, FileKind, FoundRecipe } from '../lib/fileImport/types'
import './FileImport.css'

export default function FileImportScreen({ inbox }: { inbox: string }) {
  const [queue] = useState(createQueue)
  const jobs = useStore(queue.store, (s) => s.jobs)
  const used = useStore(queue.store, (s) => s.used)
  const choosing = useStore(queue.store, (s) => s.choosing)
  const input = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)

  // Files handed over by openFileImport(files), now and later (a second share while the screen is open).
  useEffect(() => {
    const take = () => queue.add(takeInboxFiles(inbox))
    take()
    return listenInbox(inbox, take)
  }, [inbox, queue])

  // Leaving the screen stops whatever is still being read.
  useEffect(
    () =>
      useNav.subscribe((s) => {
        if (!s.stack.some((i) => i.route.name === 'fileImport' && i.route.inbox === inbox)) queue.cancelAll()
      }),
    [inbox, queue],
  )

  const { scrollY } = useScroll({ container: scroller })
  const barBg = useTransform(scrollY, [40, 90], [0, 1])

  const pick = () => {
    buzz('light')
    input.current?.click()
  }
  const addFiles = (files: FileList | File[] | null | undefined) => {
    const list = files ? Array.from(files) : []
    if (!list.length) return
    buzz('medium')
    queue.add(list)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    addFiles(e.dataTransfer?.files)
  }
  const onDragOver = (e: DragEvent) => {
    if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return
    e.preventDefault()
    if (!over) setOver(true)
  }

  const pending = useMemo(() => jobs.flatMap((j) => j.found).filter((f) => !used.includes(f.key)), [jobs, used])
  const busy = jobs.some((j) => j.status === 'waiting' || j.status === 'reading')
  const compact = jobs.length > 0

  return (
    <div
      className="fi"
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(false)
      }}
      onDrop={onDrop}
    >
      <div className="fi-scroll scroll-y" ref={scroller}>
        <header className="fi-head">
          <motion.div className="kicker" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.settle, delay: 0.03 }}>
            Import
          </motion.div>
          <motion.h1 className="display fi-title" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.settle, delay: 0.05 }}>
            Import anything
          </motion.h1>
          <motion.p className="fi-sub muted" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.settle, delay: 0.08 }}>
            PDFs, Word files, saved web pages, photos, emails and other apps’ exports. We work out what each one is and pull the recipe out.
          </motion.p>
        </header>

        <motion.div
          layout
          transition={spring.settle}
          className={`fi-drop holo-ring${compact ? ' compact' : ''}`}
          data-over={over || undefined}
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
        >
          {compact ? (
            <button type="button" className="fi-more press" onClick={pick}>
              <span className="fi-more-icon">
                <Plus size={20} strokeWidth={2.5} />
              </span>
              <span className="fi-more-text">
                <b>Add more files</b>
                <span className="faint">Any kind, as many as you like</span>
              </span>
              <ChevronRight size={19} strokeWidth={2.4} className="faint" />
            </button>
          ) : (
            <>
              <div className="fi-orb" aria-hidden>
                <span className="fi-orb-ring" />
                <Files size={34} strokeWidth={1.9} />
                <Sparkles size={15} strokeWidth={2.4} className="fi-orb-spark" />
              </div>
              <h2 className="display fi-drop-title">Drop it here</h2>
              <p className="fi-drop-sub muted">A cookbook PDF, a recipe card photo, a Paprika export, an old Word file. One file or a whole pile.</p>
              <button type="button" className="btn btn-primary fi-choose-btn" onClick={pick}>
                <Files size={18} strokeWidth={2.4} />
                Choose files
              </button>
            </>
          )}
        </motion.div>

        {!compact && <Kinds />}

        <ul className="fi-list" aria-live="polite">
          <AnimatePresence initial={false}>
            {jobs.map((job) => (
              <FileCard key={job.id} job={job} queue={queue} used={used} />
            ))}
          </AnimatePresence>
        </ul>

        {!compact && <AiNote />}
        <div style={{ height: pending.length && !busy ? 110 : 30 }} />
      </div>

      <div className="fi-bar">
        <motion.div className="fi-bar-bg" style={{ opacity: barBg }} />
        <button type="button" className="icon-btn fi-back" aria-label="Back" onClick={() => nav.pop()}>
          <ArrowLeft size={22} strokeWidth={2.4} />
        </button>
        <motion.h2 className="fi-bar-title" style={{ opacity: barBg }}>
          Import anything
        </motion.h2>
        <span style={{ width: 44 }} />
      </div>

      <AnimatePresence>
        {pending.length > 0 && !busy && (
          <motion.div
            className="fi-foot"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 30 }}
            transition={spring.settle}
          >
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => {
                buzz('light')
                if (pending.length === 1) void queue.open(pending[0])
                else queue.setChoosing(true)
              }}
            >
              {pending.length === 1 ? (
                <>
                  <SquarePen size={18} strokeWidth={2.4} /> Open the recipe
                </>
              ) : (
                <>
                  <Check size={18} strokeWidth={2.6} /> Review {pending.length} recipes
                </>
              )}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <Chooser open={choosing && pending.length > 1} onClose={() => queue.setChoosing(false)} found={pending} queue={queue} />
    </div>
  )
}

/* -------------------------------------------------------------------- pieces */

const KINDS = ['PDF', 'Word', 'Web page', 'Photo', 'Email', 'Text', 'CSV', 'Paprika', 'Meal-Master', 'MasterCook', 'EPUB', 'Zip']

function Kinds() {
  return (
    <motion.div className="fi-kinds" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.12, duration: 0.3 }}>
      {KINDS.map((k) => (
        <span key={k} className="fi-kind">
          {k}
        </span>
      ))}
    </motion.div>
  )
}

function AiNote() {
  const ai = aiImportAvailable()
  return (
    <p className="fi-ai faint">
      <Sparkles size={14} strokeWidth={2.4} />
      {ai ? (
        <span>AI reading is on: messy files and scans come out cleanest.</span>
      ) : (
        <span>
          Tip: with an Anthropic key in{' '}
          <button type="button" className="fi-link" onClick={() => nav.push({ name: 'settings' })}>
            Settings
          </button>
          , AI reads messy files and scans too.
        </span>
      )}
    </p>
  )
}

const KIND_ICON: Record<FileKind, { icon: typeof FileText; tint: string }> = {
  pdf: { icon: FileText, tint: 'var(--heart)' },
  docx: { icon: FileType, tint: '#7fb6ff' },
  doc: { icon: FileType, tint: '#7fb6ff' },
  odt: { icon: FileType, tint: '#7fb6ff' },
  rtf: { icon: FileType, tint: '#7fb6ff' },
  epub: { icon: BookOpenText, tint: 'var(--gold)' },
  html: { icon: Globe, tint: '#7fd6ff' },
  mhtml: { icon: Globe, tint: '#7fd6ff' },
  email: { icon: Mail, tint: 'var(--violet)' },
  text: { icon: FileText, tint: 'var(--ink-2)' },
  markdown: { icon: FileText, tint: 'var(--ink-2)' },
  json: { icon: FileJson, tint: 'var(--gold)' },
  csv: { icon: FileSpreadsheet, tint: 'var(--basil)' },
  xlsx: { icon: FileSpreadsheet, tint: 'var(--basil)' },
  spreadsheet: { icon: FileSpreadsheet, tint: 'var(--basil)' },
  mealmaster: { icon: ScrollText, tint: 'var(--gold)' },
  mastercook: { icon: ScrollText, tint: 'var(--gold)' },
  paprika: { icon: FileArchive, tint: '#ff9a7a' },
  gzip: { icon: FileArchive, tint: 'var(--violet)' },
  zip: { icon: FileArchive, tint: 'var(--violet)' },
  xml: { icon: FileCode, tint: 'var(--ink-2)' },
  image: { icon: FileImage, tint: 'var(--heart)' },
  presentation: { icon: Presentation, tint: 'var(--gold)' },
  pages: { icon: FileText, tint: 'var(--gold)' },
  unknown: { icon: FileQuestionMark, tint: 'var(--ink-3)' },
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

function FileCard({ job, queue, used }: { job: Job; queue: Queue; used: string[] }) {
  const meta = job.status === 'backup' ? { icon: DatabaseBackup, tint: 'var(--basil)' } : KIND_ICON[job.kind ?? 'unknown']
  const Icon = meta.icon
  const reading = job.status === 'reading' || job.status === 'waiting'
  const tint = job.status === 'error' ? 'var(--danger)' : meta.tint
  return (
    <motion.li
      layout
      className="fi-card"
      data-status={job.status}
      style={{ '--t': tint } as CSSProperties}
      initial={{ opacity: 0, y: 16, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.16 } }}
      transition={spring.settle}
    >
      <div className="fi-card-top">
        <span className="fi-tile" data-scan={reading || undefined}>
          <Icon size={21} strokeWidth={2.1} />
          {job.status === 'done' && (
            <motion.span className="fi-tile-badge" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.pop}>
              <Check size={11} strokeWidth={3.4} />
            </motion.span>
          )}
          {job.status === 'error' && (
            <motion.span className="fi-tile-badge bad" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring.pop}>
              <TriangleAlert size={10} strokeWidth={3} />
            </motion.span>
          )}
        </span>
        <span className="fi-card-text">
          <b className="fi-name">{job.name}</b>
          <span className="fi-type faint">
            {job.label} · {size(job.size)}
          </span>
        </span>
        <button
          type="button"
          className="icon-btn fi-x"
          aria-label={reading ? `Stop reading ${job.name}` : `Remove ${job.name}`}
          onClick={() => {
            buzz('selection')
            queue.remove(job.id)
          }}
        >
          <X size={18} strokeWidth={2.4} />
        </button>
      </div>

      {reading && (
        <div className="fi-progress">
          <div className="fi-track">
            <div className="fi-fill" style={{ transform: `scaleX(${Math.max(0.04, job.progress)})` }} />
          </div>
          <div className="fi-stage muted">{job.stage}</div>
        </div>
      )}

      {job.status === 'done' && <Found job={job} queue={queue} used={used} />}
      {job.status === 'backup' && job.backup && (
        <Outcome
          tone="ok"
          text={`An Igloo Eats backup with ${plural(job.backup.recipes, 'recipe')}.`}
          hint="Restore it in Settings, under Backup, to merge it with what’s here."
          actions={
            <button type="button" className="btn btn-soft fi-act" onClick={() => nav.push({ name: 'settings' })}>
              <Settings2 size={16} strokeWidth={2.4} /> Open Settings
            </button>
          }
        />
      )}
      {job.status === 'error' && job.error && (
        <Outcome
          tone="bad"
          text={job.error.message}
          hint={job.error.hint}
          actions={
            <>
              {job.error.kind === 'nokey' && (
                <button
                  type="button"
                  className="btn btn-soft fi-act"
                  onClick={() => {
                    buzz('light')
                    nav.push({ name: 'settings' })
                  }}
                >
                  <Settings2 size={16} strokeWidth={2.4} /> Open Settings
                </button>
              )}
              {job.error.text && (
                <button
                  type="button"
                  className="btn btn-soft fi-act"
                  onClick={() => {
                    buzz('light')
                    useNav.getState().openTextImport(job.error!.text!, null)
                  }}
                >
                  <SquarePen size={16} strokeWidth={2.4} /> Edit as text
                </button>
              )}
              {retryable(job.error.kind) && (
                <button
                  type="button"
                  className="btn btn-ghost fi-act"
                  onClick={() => {
                    buzz('light')
                    queue.retry(job.id)
                  }}
                >
                  <RotateCcw size={16} strokeWidth={2.4} /> Try again
                </button>
              )}
            </>
          }
        />
      )}
      {job.notes.length > 0 && job.status === 'done' && <p className="fi-note faint">{job.notes.join(' ')}</p>}
    </motion.li>
  )
}

/** Reading again can help after a hiccup (AI, a photo, a half-downloaded file), not for a kind of file we can't read. */
function retryable(kind?: ErrorKind): boolean {
  return !kind || kind === 'photos' || kind === 'norecipe' || kind === 'damaged' || kind === 'nokey'
}

function Found({ job, queue, used }: { job: Job; queue: Queue; used: string[] }) {
  const left = job.found.filter((f) => !used.includes(f.key))
  if (job.found.length === 1) {
    const f = job.found[0]
    const done = used.includes(f.key)
    return (
      <div className="fi-found">
        <div className="fi-found-text">
          <b>{f.recipe.title?.trim() || 'Untitled recipe'}</b>
          <span className="faint">
            {summary(f)}
            {f.via === 'ai' ? ' · read with AI' : ''}
          </span>
        </div>
        <button
          type="button"
          className={`btn ${done ? 'btn-ghost' : 'btn-soft'} fi-act`}
          onClick={() => {
            buzz('light')
            void queue.open(f)
          }}
        >
          {done ? 'Open again' : 'Open'}
        </button>
      </div>
    )
  }
  return (
    <div className="fi-found">
      <div className="fi-found-text">
        <b>Found {job.found.length} recipes</b>
        <span className="faint">{left.length ? `${left.length} not added yet` : 'All added'}</span>
      </div>
      {left.length > 0 && (
        <button
          type="button"
          className="btn btn-soft fi-act"
          onClick={() => {
            buzz('light')
            // The last one left just opens; several open the chooser.
            if (left.length === 1 && queue.pending().length === 1) void queue.open(left[0])
            else queue.setChoosing(true)
          }}
        >
          {left.length === 1 && queue.pending().length === 1 ? 'Open' : 'Choose'}
        </button>
      )}
    </div>
  )
}

function Outcome({ tone, text, hint, actions }: { tone: 'ok' | 'bad'; text: string; hint?: string; actions?: ReactNode }) {
  return (
    <div className={`fi-outcome ${tone}`}>
      <p className="fi-outcome-text">{text}</p>
      {hint && <p className="fi-outcome-hint faint">{hint}</p>}
      {actions && <div className="fi-actions">{actions}</div>}
    </div>
  )
}

function summary(f: FoundRecipe): string {
  const i = f.recipe.ingredients.length
  const s = f.recipe.steps.length
  return [i ? plural(i, 'ingredient') : 'no ingredients', s ? plural(s, 'step') : 'no steps'].join(' · ')
}

/* ------------------------------------------------------------------ chooser */

function Chooser({ open, onClose, found, queue }: { open: boolean; onClose: () => void; found: FoundRecipe[]; queue: Queue }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<number | null>(null)

  // Fresh choice each time it opens (or the list changes): everything with ingredients and steps is ticked.
  const sig = open ? found.map((f) => f.key).join('|') : ''
  const [seen, setSeen] = useState('')
  if (sig !== seen) {
    setSeen(sig)
    if (open) setPicked(new Set(found.filter((f) => f.recipe.ingredients.length && f.recipe.steps.length).map((f) => f.key)))
  }

  const all = picked.size === found.length
  const toggle = (key: string) => {
    buzz('selection')
    setPicked((p) => {
      const next = new Set(p)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const add = async () => {
    const list = found.filter((f) => picked.has(f.key))
    if (!list.length || adding != null) return
    buzz('medium')
    setAdding(0)
    try {
      await queue.addMany(list, setAdding)
    } finally {
      setAdding(null)
      onClose()
    }
  }
  const origins = new Set(found.map((f) => f.origin)).size

  return (
    <Sheet
      open={open}
      onClose={() => adding == null && onClose()}
      title={`Found ${found.length} recipes`}
      className="fi-sheet"
      action={
        <button
          type="button"
          className="fi-all"
          onClick={() => {
            buzz('selection')
            setPicked(all ? new Set() : new Set(found.map((f) => f.key)))
          }}
        >
          <span className="fi-check" data-on={all || undefined}>
            <Check size={13} strokeWidth={3.2} />
          </span>
          Select all
        </button>
      }
    >
      <ul className="fi-pick">
        {found.map((f, i) => {
          const on = picked.has(f.key)
          const thin = !f.recipe.ingredients.length || !f.recipe.steps.length
          return (
            <li key={f.key} className="fi-pick-item enter-stagger" style={{ '--i': Math.min(i, 12) } as CSSProperties}>
              <button type="button" className="fi-pick-row press" aria-pressed={on} onClick={() => toggle(f.key)}>
                <span className="fi-check" data-on={on || undefined}>
                  <Check size={13} strokeWidth={3.2} />
                </span>
                <span className="fi-pick-text">
                  <b>{f.recipe.title?.trim() || 'Untitled recipe'}</b>
                  <span className={thin ? 'fi-thin' : 'faint'}>
                    {summary(f)}
                    {origins > 1 ? ` · ${f.origin}` : ''}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="icon-btn fi-peek"
                aria-label={`Open ${f.recipe.title || 'this recipe'} to check it`}
                onClick={() => {
                  buzz('light')
                  onClose()
                  void queue.open(f)
                }}
              >
                <SquarePen size={18} strokeWidth={2.3} />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="fi-pick-foot">
        <button type="button" className="btn btn-primary btn-block fi-add" disabled={!picked.size} onClick={() => void add()}>
          {adding != null ? (
            <>
              <span className="fi-add-fill" style={{ transform: `scaleX(${adding / Math.max(1, picked.size)})` }} />
              <span className="fi-add-label">
                Adding {Math.min(adding + 1, picked.size)} of {picked.size}
              </span>
            </>
          ) : picked.size ? (
            `Add ${plural(picked.size, 'recipe')}`
          ) : (
            'Pick recipes to add'
          )}
        </button>
      </div>
    </Sheet>
  )
}
