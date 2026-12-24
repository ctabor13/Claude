import { AnimatePresence, motion } from 'motion/react'
import { BookOpenText, Camera, Check, ImagePlus, Link2, LoaderCircle, Minus, Plus, Quote, Sparkles, Timer, Trash2, X } from 'lucide-react'
import {
  useDeferredValue, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode,
  type TextareaHTMLAttributes,
} from 'react'
import type { Course, Ingredient, Recipe, Step } from '../types'
import { useData, type RecipeDraft } from '../store/data'
import { useNav } from '../store/nav'
import { toast } from '../store/toast'
import { Sheet } from '../components/Sheet'
import { RecipeImage } from '../components/RecipeImage'
import { COLLECTION_COLORS } from '../components/CollectionIcon'
import { PhotoActions, PhotoFinder } from '../components/PhotoFinder'
import { pushBack } from '../lib/back'
import { buzz } from '../lib/haptics'
import { noteSuffix, plural } from '../lib/format'
import { deleteImage, storeImage } from '../lib/images'
import { findTimers, formatIngredient, type ParsedRecipe } from '../lib/parse'
import { draftToRecipe, ingredientsToText, stepsToText, textToIngredients, textToSteps } from '../lib/importRecipe'
import { autoFile, guessFor } from '../lib/organize/autofile'
import './Editor.css'

const spring = { type: 'spring', stiffness: 460, damping: 36 } as const

const COURSES: [Course, string][] = [
  ['breakfast', 'Breakfast'],
  ['lunch', 'Lunch'],
  ['dinner', 'Dinner'],
  ['side', 'Side'],
  ['snack', 'Snack'],
  ['dessert', 'Dessert'],
  ['drink', 'Drink'],
]

interface Form {
  title: string
  description: string
  image: string | null
  imageColor: string | undefined
  servings: number
  servingsLabel: string
  prep: string
  cook: string
  total: string
  sourceName: string
  sourceUrl: string
  originalUrl: string
  cuisine: string
  course: Course | null
  tags: string[]
  ingredients: string
  steps: string
  collectionIds: string[]
  notes: string
}

const numStr = (n?: number | null) => (n && n > 0 ? String(Math.round(n)) : '')
const toNum = (s: string) => {
  const n = parseInt(s, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

function toForm(r: RecipeDraft, title: string): Form {
  const prep = r.prepMinutes ?? null
  const cook = r.cookMinutes ?? null
  // A total that is just prep + cook is shown as automatic, so it follows edits to either.
  const total = r.totalMinutes && r.totalMinutes !== (prep ?? 0) + (cook ?? 0) ? r.totalMinutes : null
  return {
    title,
    description: r.description ?? '',
    image: r.image ?? null,
    imageColor: r.imageColor,
    servings: r.servings && r.servings > 0 ? r.servings : 4,
    servingsLabel: r.servingsLabel && r.servingsLabel !== 'servings' ? r.servingsLabel : '',
    prep: numStr(prep),
    cook: numStr(cook),
    total: numStr(total),
    sourceName: r.sourceName ?? '',
    sourceUrl: r.sourceUrl ?? '',
    originalUrl: r.originalUrl ?? '',
    cuisine: r.cuisine ?? '',
    course: r.course ?? null,
    tags: r.tags ?? [],
    ingredients: ingredientsToText(r.ingredients ?? []),
    steps: stepsToText(r.steps ?? []),
    collectionIds: r.collectionIds ?? [],
    notes: r.notes ?? '',
  }
}

export function Editor({ id, draft }: { id?: string; draft?: ParsedRecipe }) {
  // Snapshot once: edits happen locally until Save.
  const [recipe] = useState<Recipe | undefined>(() => (id ? useData.getState().recipes[id] : undefined))
  if (id && !recipe) {
    return (
      <div className="ed">
        <div className="ed-bar">
          <button type="button" className="btn btn-ghost ed-cancel" onClick={() => useNav.getState().pop()}>
            Close
          </button>
        </div>
        <div className="empty" style={{ paddingTop: 120 }}>
          <h3>This recipe is gone</h3>
          <p>It may have been deleted.</p>
        </div>
      </div>
    )
  }
  return <EditorForm id={id} recipe={recipe} draft={draft} />
}

function EditorForm({ id, recipe, draft }: { id?: string; recipe?: Recipe; draft?: ParsedRecipe }) {
  const isNew = !recipe
  const [init] = useState(() => {
    const base: RecipeDraft = recipe ?? draftToRecipe(draft ?? { ingredients: [], steps: [] })
    const form = toForm(base, recipe ? recipe.title : (draft?.title?.trim() ?? ''))
    return { base, form, json: JSON.stringify(form) }
  })
  const base = init.base
  const [form, setForm] = useState<Form>(init.form)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))
  // Calories and cost are per serving: a new recipe whose source didn't say how many it makes asks.
  const [servingsSure, setServingsSure] = useState(() => (!!recipe && !recipe.servingsGuessed) || !!(draft?.servings && draft.servings > 0))

  const collections = useData((s) => s.collections)
  const recipes = useData((s) => s.recipes)

  const [confirm, setConfirm] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [finder, setFinder] = useState<null | 'find' | 'adjust'>(null)
  const [scrolled, setScrolled] = useState(false)

  const scroller = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLTextAreaElement | null>(null)
  const descRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // Photos stored during this edit; the ones not kept are deleted when leaving.
  const created = useRef<Set<string>>(new Set(isNew && draft?.image?.startsWith('img:') ? [draft.image] : []))

  const hasContent = !!(init.form.title || init.form.ingredients || init.form.steps || init.form.image)
  const changed = JSON.stringify(form) !== init.json
  const dirty = changed || (isNew && hasContent)
  const canSave = form.title.trim().length > 0

  // Android back: ask before throwing work away. Registered in a microtask so it sits above the
  // screen's own back entry (child effects run before the parent StackScreen's) while still landing
  // in the same history sync as that entry; a later timer would race the browser's history.go().
  const guard = dirty && !confirm && !leaving
  useEffect(() => {
    if (!guard) return
    let live = true
    let undo: (() => void) | null = null
    queueMicrotask(() => {
      if (live) undo = pushBack(() => setConfirm(true))
    })
    return () => {
      live = false
      undo?.()
    }
  }, [guard])

  // A blank recipe: put the cursor in the title once the screen has slid up.
  useEffect(() => {
    if (isNew && !init.form.title) {
      const t = setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 420)
      return () => clearTimeout(t)
    }
  }, [isNew, init.form.title])

  // Keep the focused field above the on-screen keyboard.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const onResize = () => {
      const el = document.activeElement
      if (el instanceof HTMLElement && scroller.current?.contains(el)) ensureVisible(scroller.current, el)
    }
    vv.addEventListener('resize', onResize)
    return () => vv.removeEventListener('resize', onResize)
  }, [])

  const onFocusIn = (e: FocusEvent) => {
    const el = e.target
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      setTimeout(() => ensureVisible(scroller.current, el), 320)
    }
  }

  // Live parse previews (deferred so typing never waits on the parser)
  const ingText = useDeferredValue(form.ingredients)
  const stepText = useDeferredValue(form.steps)
  const parsedIngs = useMemo(() => textToIngredients(ingText, base.ingredients ?? []), [ingText, base.ingredients])
  const parsedSteps = useMemo(() => textToSteps(stepText, base.steps ?? []), [stepText, base.steps])

  // Every recipe lives in a cookbook. Until the cook picks one, the best guess for what they've written is shown
  // picked (it follows the title and ingredients as they type), so saving just confirms it.
  const [cbTouched, setCbTouched] = useState(false)
  const guessTitle = useDeferredValue(form.title)
  const guessTags = useDeferredValue(form.tags)
  const guessable = !cbTouched && form.collectionIds.filter((c) => collections[c]).length === 0
  const guess = useMemo(
    () =>
      guessable && (guessTitle.trim() || parsedIngs.length)
        ? guessFor({ title: guessTitle, tags: guessTags, cuisine: form.cuisine || null, course: form.course, totalMinutes: toNum(form.total) ?? (toNum(form.prep) ?? 0) + (toNum(form.cook) ?? 0), ingredients: parsedIngs, steps: parsedSteps, description: form.description })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guessable, guessTitle, guessTags, form.cuisine, form.course, form.total, form.prep, form.cook, parsedIngs, parsedSteps, collections],
  )
  const shownIds = guess ? [guess.id] : form.collectionIds

  const allRecipes = useMemo(() => Object.values(recipes), [recipes])
  const tagSuggestions = useMemo(() => rank(allRecipes.flatMap((r) => r.tags)), [allRecipes])
  const cuisineSuggestions = useMemo(() => rank(allRecipes.map((r) => r.cuisine ?? '').filter(Boolean)), [allRecipes])
  const cols = useMemo(() => Object.values(collections).sort((a, b) => a.order - b.order), [collections])

  const autoTotal = (toNum(form.prep) ?? 0) + (toNum(form.cook) ?? 0)

  const discardCreated = (keep: string | null) => {
    for (const ref of created.current) if (ref !== keep) void deleteImage(ref)
  }

  const leave = () => {
    setLeaving(true)
    setConfirm(false)
    discardCreated(null)
    useNav.getState().pop()
  }

  const cancel = () => {
    if (dirty) {
      buzz('light')
      setConfirm(true)
    } else leave()
  }

  const save = () => {
    if (!canSave) {
      buzz('warning')
      titleRef.current?.focus()
      return
    }
    const ingredients: Ingredient[] = textToIngredients(form.ingredients, base.ingredients ?? [])
    const steps: Step[] = textToSteps(form.steps, base.steps ?? [])
    const patch = {
      title: form.title.trim().replace(/\s+/g, ' '),
      description: form.description.trim() || undefined,
      image: form.image,
      imageColor: form.image ? form.imageColor : undefined,
      servings: Math.max(1, form.servings),
      servingsLabel: form.servingsLabel.trim() || undefined,
      // Settled once the cook touched or confirmed it; an import that didn't say stays a guess (lib/nutrition/yield).
      servingsGuessed: base.servingsGuessed ? !(servingsSure || form.servings !== base.servings) : base.servingsGuessed,
      prepMinutes: toNum(form.prep),
      cookMinutes: toNum(form.cook),
      totalMinutes: toNum(form.total),
      sourceName: form.sourceName.trim() || null,
      sourceUrl: cleanUrl(form.sourceUrl),
      originalUrl: cleanUrl(form.originalUrl),
      cuisine: form.cuisine.trim() || null,
      course: form.course,
      tags: form.tags,
      ingredients,
      steps,
      collectionIds: shownIds.filter((c) => collections[c]),
      notes: form.notes.trim() ? form.notes : undefined,
    } satisfies Partial<Recipe>

    setLeaving(true)
    discardCreated(form.image)
    const { addRecipe, updateRecipe } = useData.getState()
    buzz('success')
    if (recipe && id) {
      const old = recipe.image
      if (old && old !== form.image && !allRecipes.some((r) => r.id !== id && r.image === old)) void deleteImage(old)
      updateRecipe(id, patch)
      toast({ text: 'Saved', icon: 'check' }, 1800)
      // every cookbook cleared: it goes into its best guess, with a toast to change that
      if (!patch.collectionIds.length) autoFile(id, { lead: 'Saved' })
      useNav.getState().pop()
    } else {
      const rid = addRecipe({ ...base, ...patch })
      toast({ text: 'Saved', icon: 'check' }, 1800)
      if (!patch.collectionIds.length) autoFile(rid, { lead: 'Saved' })
      useNav.getState().replaceTop({ name: 'recipe', id: rid })
    }
  }

  const pickPhoto = async (file?: File) => {
    if (!file) return
    setPhotoBusy(true)
    try {
      const { ref, color } = await storeImage(file)
      created.current.add(ref)
      setForm((f) => ({ ...f, image: ref, imageColor: color }))
      buzz('success')
    } catch {
      buzz('error')
      toast({ text: "Couldn't use that photo. Try another one.", icon: 'info' })
    } finally {
      setPhotoBusy(false)
    }
  }

  const toggleCollection = (cid: string) => {
    buzz('selection')
    setCbTouched(true)
    set('collectionIds', shownIds.includes(cid) ? shownIds.filter((c) => c !== cid) : [...shownIds, cid])
  }

  return (
    <div className="ed">
      <header className={`ed-bar ${scrolled ? 'scrolled' : ''}`}>
        <button type="button" className="btn btn-ghost ed-cancel" onClick={cancel}>
          Cancel
        </button>
        <h1 className="ed-bar-title">{isNew ? 'New recipe' : 'Edit recipe'}</h1>
        <motion.button type="button" className="btn btn-primary ed-save" whileTap={{ scale: 0.94 }} disabled={!canSave} onClick={save}>
          Save
        </motion.button>
      </header>

      <div
        className="ed-scroll scroll-y"
        ref={scroller}
        onFocus={onFocusIn}
        onScroll={(e) => {
          const s = e.currentTarget.scrollTop > 6
          if (s !== scrolled) setScrolled(s)
        }}
      >
        <motion.div className="ed-form" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.08 }}>
          {/* Cover */}
          <div className="ed-cover-wrap">
            <motion.button
              type="button"
              className={`ed-cover ${form.image ? 'has' : ''}`}
              whileTap={{ scale: 0.97 }}
              onClick={() => {
                buzz('light')
                fileInput.current?.click()
              }}
              aria-label={form.image ? 'Change photo' : 'Add photo'}
            >
              {form.image ? (
                <RecipeImage image={form.image} color={form.imageColor} eager full />
              ) : (
                <span className="ed-cover-empty">
                  <span className="ed-cover-icon">
                    <ImagePlus size={28} strokeWidth={2} />
                  </span>
                  <b>Add photo</b>
                  <span className="faint">Camera or gallery</span>
                </span>
              )}
              {form.image && (
                <span className="ed-cover-change">
                  <Camera size={16} strokeWidth={2.4} /> Change
                </span>
              )}
              <AnimatePresence>
                {photoBusy && (
                  <motion.span className="ed-cover-busy" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <LoaderCircle size={28} className="ed-spin" />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
            <AnimatePresence>
              {form.image && (
                <motion.button
                  type="button"
                  className="icon-btn glass ed-cover-remove"
                  aria-label="Remove photo"
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  exit={{ scale: 0 }}
                  transition={{ type: 'spring', stiffness: 600, damping: 26 }}
                  onClick={() => {
                    buzz('selection')
                    setForm((f) => ({ ...f, image: null, imageColor: undefined }))
                  }}
                >
                  <X size={18} strokeWidth={2.6} />
                </motion.button>
              )}
            </AnimatePresence>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </div>
          <PhotoActions image={form.image} onFind={() => setFinder('find')} onAdjust={() => setFinder('adjust')} />

          {/* Title + description */}
          <div className="ed-pad">
            <AutoTextarea
              ref={titleRef}
              className="ed-title display"
              value={form.title}
              onChange={(e) => set('title', e.target.value.replace(/\n/g, ' '))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  descRef.current?.focus()
                }
              }}
              placeholder="Recipe title"
              enterKeyHint="next"
              autoCapitalize="sentences"
              rows={1}
              aria-label="Title"
            />
            <AutoTextarea
              ref={descRef}
              className="ed-desc"
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="A line or two about it (optional)"
              rows={1}
              aria-label="Description"
            />
          </div>

          {/* Details */}
          <section className="ed-section ed-pad">
            <div className="ed-servings">
              <span className="ed-servings-label">Makes</span>
              <div className="stepper">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.82 }}
                  aria-label="Fewer servings"
                  onClick={() => {
                    buzz('selection')
                    setServingsSure(true)
                    set('servings', Math.max(1, form.servings - 1))
                  }}
                >
                  <Minus size={18} strokeWidth={2.6} />
                </motion.button>
                <div className="stepper-val">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span key={form.servings} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 34 }}>
                      {form.servings}
                    </motion.span>
                  </AnimatePresence>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.82 }}
                  aria-label="More servings"
                  onClick={() => {
                    buzz('selection')
                    setServingsSure(true)
                    set('servings', Math.min(99, form.servings + 1))
                  }}
                >
                  <Plus size={18} strokeWidth={2.6} />
                </motion.button>
              </div>
              <input
                className="ed-servings-unit"
                value={form.servingsLabel}
                onChange={(e) => set('servingsLabel', e.target.value)}
                placeholder="servings"
                enterKeyHint="next"
                aria-label="What a serving is called"
              />
            </div>
            <AnimatePresence initial={false}>
              {!servingsSure && (
                <motion.div
                  className="ed-serv-ask"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={spring}
                >
                  <div className="ed-serv-ask-in">
                    <p>
                      <b>How many does it make?</b> Calories and cost are worked out per serving, and the recipe didn’t say. Set it with
                      the buttons above.
                    </p>
                    <button
                      type="button"
                      className="btn btn-soft ed-serv-ok"
                      onClick={() => {
                        buzz('selection')
                        setServingsSure(true)
                      }}
                    >
                      {form.servings} is right
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="ed-times">
              <MinutesField label="Prep" value={form.prep} onChange={(v) => set('prep', v)} />
              <MinutesField label="Cook" value={form.cook} onChange={(v) => set('cook', v)} />
              <MinutesField label="Total" value={form.total} onChange={(v) => set('total', v)} placeholder={autoTotal ? String(autoTotal) : '–'} />
            </div>

            <Block label="Course">
              <div className="ed-chips">
                {COURSES.map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    className={`chip ${form.course === k ? 'on' : ''}`}
                    aria-pressed={form.course === k}
                    onClick={() => {
                      buzz('selection')
                      set('course', form.course === k ? null : k)
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </Block>

            <Block label="Cuisine">
              <SuggestInput
                value={form.cuisine}
                onChange={(v) => set('cuisine', v)}
                suggestions={cuisineSuggestions}
                placeholder="Italian, Thai, Mexican…"
              />
            </Block>

            <Block label="Tags">
              <TagInput tags={form.tags} onChange={(t) => set('tags', t)} suggestions={tagSuggestions} />
            </Block>

            <Block label="Source">
              <div className="ed-source">
                <label className="field">
                  <Quote size={18} />
                  <input
                    value={form.sourceName}
                    onChange={(e) => set('sourceName', e.target.value)}
                    placeholder="Where it's from: a site, @someone, Mom"
                    enterKeyHint="next"
                    aria-label="Source name"
                  />
                </label>
                <label className="field">
                  <Link2 size={18} />
                  <input
                    value={form.sourceUrl}
                    onChange={(e) => set('sourceUrl', e.target.value)}
                    placeholder="Link (optional)"
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    aria-label="Source link"
                  />
                </label>
                <label className="field">
                  <BookOpenText size={18} />
                  <input
                    value={form.originalUrl}
                    onChange={(e) => set('originalUrl', e.target.value)}
                    placeholder="Full recipe page, if it's elsewhere (optional)"
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    aria-label="Full recipe link"
                  />
                </label>
              </div>
            </Block>
          </section>

          {/* Ingredients */}
          <section className="ed-section ed-pad ed-ing-section">
            <div className="ed-section-head">
              <h2 className="display">Ingredients</h2>
              {parsedIngs.length > 0 && <span className="faint ed-count">{parsedIngs.length}</span>}
            </div>
            <p className="ed-hint faint">One per line. End a line with a colon to start a group, like “For the sauce:”</p>
            <AutoTextarea
              className="textarea ed-area"
              value={form.ingredients}
              onChange={(e) => set('ingredients', e.target.value)}
              placeholder={'2 cups flour\n1 tsp salt\n3 eggs, beaten\n\nFor the glaze:\n1 cup icing sugar'}
              enterKeyHint="enter"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="Ingredients, one per line"
            />
            {parsedIngs.length > 0 && <IngredientPreview items={parsedIngs} />}
          </section>

          {/* Steps */}
          <section className="ed-section ed-pad">
            <div className="ed-section-head">
              <h2 className="display">Method</h2>
              {parsedSteps.length > 0 && <span className="faint ed-count">{plural(parsedSteps.length, 'step')}</span>}
            </div>
            <p className="ed-hint faint">One step per line. Numbers are added for you. Times like “10 minutes” become timers.</p>
            <AutoTextarea
              className="textarea ed-area"
              value={form.steps}
              onChange={(e) => set('steps', e.target.value)}
              placeholder={'Heat the oven to 200°C.\n\nWhisk the eggs and sugar for 3 minutes, until pale.'}
              enterKeyHint="enter"
              aria-label="Steps, one per line"
            />
            {parsedSteps.length > 0 && <StepPreview steps={parsedSteps} />}
          </section>

          {/* Cookbooks */}
          <section className="ed-section ed-pad">
            <div className="ed-section-head">
              <h2 className="display">Cookbooks</h2>
              {guess && <span className="ed-count ed-guess">Best guess</span>}
            </div>
            <div className="ed-chips">
              {cols.map((c) => {
                const on = shownIds.includes(c.id)
                return (
                  <motion.button
                    key={c.id}
                    type="button"
                    className={`chip ed-cb ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    whileTap={{ scale: 0.94 }}
                    onClick={() => toggleCollection(c.id)}
                    style={on ? { background: c.color, color: '#fff' } : undefined}
                  >
                    <AnimatePresence initial={false} mode="popLayout">
                      {on ? (
                        <motion.span key="on" className="ed-cb-mark" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 22 }}>
                          <Check size={14} strokeWidth={3.2} />
                        </motion.span>
                      ) : (
                        <motion.span key="off" className="dot" style={{ background: c.color }} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} />
                      )}
                    </AnimatePresence>
                    {c.name}
                  </motion.button>
                )
              })}
              <NewCookbook
                count={cols.length}
                onCreate={(cid) => {
                  setCbTouched(true)
                  set('collectionIds', [...shownIds, cid])
                }}
              />
            </div>
          </section>

          {/* Notes */}
          <section className="ed-section ed-pad">
            <div className="ed-section-head">
              <h2 className="display">My notes</h2>
            </div>
            <AutoTextarea
              className="textarea ed-area ed-notes"
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Swaps, tweaks, what to try next time…"
              aria-label="Notes"
            />
          </section>

          <div className="ed-pad ed-foot">
            <motion.button type="button" className="btn btn-primary btn-block" whileTap={{ scale: 0.96 }} disabled={!canSave} onClick={save}>
              <Check size={18} strokeWidth={2.6} /> {isNew ? 'Save recipe' : 'Save changes'}
            </motion.button>
            {!canSave && <p className="faint ed-foot-hint">Give it a title to save.</p>}
          </div>
        </motion.div>
      </div>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Discard changes?">
        <p className="muted ed-confirm-text">
          {isNew ? "This recipe hasn't been saved yet. If you leave now, it's gone." : "Your edits to this recipe won't be saved."}
        </p>
        <div className="ed-confirm">
          <motion.button
            type="button"
            className="btn btn-block ed-discard"
            whileTap={{ scale: 0.96 }}
            onClick={() => {
              buzz('warning')
              leave()
            }}
          >
            <Trash2 size={18} /> Discard
          </motion.button>
          <button type="button" className="btn btn-soft btn-block" onClick={() => setConfirm(false)}>
            Keep editing
          </button>
        </div>
      </Sheet>
      <PhotoFinder
        open={finder !== null}
        mode={finder ?? 'find'}
        recipe={{ title: form.title, cuisine: form.cuisine, sourceUrl: form.sourceUrl, image: form.image }}
        target={() => scroller.current?.querySelector<HTMLElement>('.ed-cover') ?? null}
        onPick={(p) => {
          if (p.image.startsWith('img:')) created.current.add(p.image)
          setForm((f) => ({ ...f, image: p.image, imageColor: p.imageColor }))
        }}
        onClose={() => setFinder(null)}
      />
    </div>
  )
}

/* --------------------------------------------------------------- pieces */

/** Scrolls the editor so a focused field sits below the top bar and above the keyboard. */
function ensureVisible(sc: HTMLElement | null, el: HTMLElement) {
  if (!sc || document.activeElement !== el) return
  const viewH = window.visualViewport?.height ?? window.innerHeight
  const r = el.getBoundingClientRect()
  const top = sc.getBoundingClientRect().top + 76
  const bottom = viewH - 20
  if (r.top < top) sc.scrollBy({ top: r.top - top, behavior: 'smooth' })
  else if (r.bottom > bottom) sc.scrollBy({ top: Math.min(r.bottom - bottom, r.top - top), behavior: 'smooth' })
}

const FIELD_SIZING = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')

/** Textarea that grows with its content (CSS field-sizing where available, measured otherwise). */
function AutoTextarea({ ref, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: { current: HTMLTextAreaElement | null } }) {
  return (
    <textarea
      {...props}
      ref={(el) => {
        if (ref) ref.current = el
        if (el && !FIELD_SIZING) {
          el.style.height = 'auto'
          el.style.height = el.scrollHeight + 2 + 'px'
        }
      }}
    />
  )
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ed-block">
      <span className="label">{label}</span>
      {children}
    </div>
  )
}

function MinutesField({ label, value, onChange, placeholder = '–' }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="ed-min">
      <span className="ed-min-label">{label}</span>
      <span className="ed-min-row">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
          inputMode="numeric"
          pattern="[0-9]*"
          enterKeyHint="next"
          placeholder={placeholder}
          aria-label={`${label} time in minutes`}
        />
        <span className="ed-min-unit">min</span>
      </span>
    </label>
  )
}

function SuggestInput({ value, onChange, suggestions, placeholder }: { value: string; onChange: (v: string) => void; suggestions: string[]; placeholder: string }) {
  const [focus, setFocus] = useState(false)
  const q = value.trim().toLowerCase()
  const list = suggestions.filter((s) => s.toLowerCase() !== q && (!q || s.toLowerCase().startsWith(q))).slice(0, 8)
  return (
    <div>
      <label className="field">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 120)}
          placeholder={placeholder}
          enterKeyHint="next"
          autoCapitalize="words"
        />
        {value && (
          <button type="button" className="ed-clear" aria-label="Clear" onClick={() => onChange('')}>
            <X size={13} strokeWidth={3} />
          </button>
        )}
      </label>
      <Suggestions show={focus && list.length > 0} items={list} onPick={(s) => onChange(s)} />
    </div>
  )
}

function Suggestions({ show, items, onPick }: { show: boolean; items: string[]; onPick: (s: string) => void }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className="ed-suggest scroll-x"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={spring}
        >
          {items.map((s) => (
            <button
              key={s}
              type="button"
              className="ed-suggest-chip"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                buzz('selection')
                onPick(s)
              }}
            >
              <Plus size={13} strokeWidth={2.8} /> {s}
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function normTag(raw: string) {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase()
}

function TagInput({ tags, onChange, suggestions }: { tags: string[]; onChange: (t: string[]) => void; suggestions: string[] }) {
  const [v, setV] = useState('')
  const [focus, setFocus] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const add = (raws: string[]) => {
    const next = [...tags]
    for (const raw of raws) {
      const t = normTag(raw)
      if (t && !next.includes(t)) next.push(t)
    }
    if (next.length !== tags.length) {
      buzz('selection')
      onChange(next)
    }
  }

  const q = normTag(v)
  const list = suggestions.filter((s) => !tags.includes(s) && (!q || s.startsWith(q))).slice(0, 10)

  return (
    <div>
      <div className={`ed-tags ${focus ? 'focus' : ''}`} onClick={() => input.current?.focus()}>
        <AnimatePresence initial={false} mode="popLayout">
          {tags.map((t) => (
            <motion.span
              key={t}
              layout
              className="ed-tag"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.6, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 600, damping: 30 }}
            >
              #{t}
              <button
                type="button"
                aria-label={`Remove ${t}`}
                onClick={(e) => {
                  e.stopPropagation()
                  buzz('selection')
                  onChange(tags.filter((x) => x !== t))
                }}
              >
                <X size={12} strokeWidth={3} />
              </button>
            </motion.span>
          ))}
        </AnimatePresence>
        <input
          ref={input}
          value={v}
          onChange={(e) => {
            const val = e.target.value
            if (/[,\n]/.test(val)) {
              const parts = val.split(/[,\n]/)
              add(parts.slice(0, -1))
              setV(parts[parts.length - 1])
            } else setV(val)
          }}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (v.trim()) {
                add([v])
                setV('')
              }
            } else if (e.key === 'Backspace' && !v && tags.length) {
              buzz('selection')
              onChange(tags.slice(0, -1))
            }
          }}
          onFocus={() => setFocus(true)}
          onBlur={() => {
            setTimeout(() => setFocus(false), 120)
            if (v.trim()) {
              add([v])
              setV('')
            }
          }}
          placeholder={tags.length ? 'Add tag' : 'weeknight, vegetarian…'}
          enterKeyHint="done"
          autoCapitalize="none"
          aria-label="Add a tag"
        />
      </div>
      <Suggestions
        show={focus && list.length > 0}
        items={list}
        onPick={(s) => {
          add([s])
          setV('')
        }}
      />
    </div>
  )
}

function NewCookbook({ count, onCreate }: { count: number; onCreate: (id: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const create = () => {
    const n = name.trim()
    if (n) {
      const id = useData.getState().addCollection(n, COLLECTION_COLORS[count % COLLECTION_COLORS.length], 'BookOpen')
      onCreate(id)
      buzz('success')
    }
    setName('')
    setEditing(false)
  }
  if (!editing) {
    return (
      <button
        type="button"
        className="chip ed-cb-new"
        onClick={() => {
          buzz('light')
          setEditing(true)
        }}
      >
        <Plus size={15} strokeWidth={2.6} /> New
      </button>
    )
  }
  return (
    <form
      className="chip ed-cb-input"
      onSubmit={(e) => {
        e.preventDefault()
        create()
      }}
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={create}
        placeholder="Cookbook name"
        enterKeyHint="done"
        aria-label="New cookbook name"
      />
    </form>
  )
}

function IngredientPreview({ items }: { items: Ingredient[] }) {
  let group: string | null = null
  const rows: ReactNode[] = []
  items.forEach((ing, i) => {
    if ((ing.group ?? null) !== group) {
      group = ing.group ?? null
      if (group) rows.push(<li key={`g${i}`} className="ed-pv-group">{group}</li>)
    }
    let f: { amount: string; unit: string; name: string; note: string | null }
    try {
      f = formatIngredient(ing, { factor: 1, system: 'original' })
    } catch {
      f = { amount: '', unit: '', name: ing.name || ing.raw, note: ing.note ?? null }
    }
    rows.push(
      <li key={`${i}-${ing.raw}`} className="ed-pv-ing">
        <span className="ed-pv-amt">
          {f.amount}
          {f.unit ? <span className="ed-pv-unit"> {f.unit}</span> : null}
        </span>
        <span className="ed-pv-name">
          {f.name || <span className="faint">{ing.raw}</span>}
          {f.note ? <span className="faint">{noteSuffix(f.note)}</span> : null}
          {ing.optional ? <span className="faint"> (optional)</span> : null}
        </span>
      </li>,
    )
  })
  return (
    <div className="ed-preview">
      <p className="ed-preview-head">
        <Sparkles size={14} strokeWidth={2.4} /> How Igloo Eats reads it
      </p>
      <ul className="ed-pv-list">{rows}</ul>
    </div>
  )
}

function StepPreview({ steps }: { steps: Step[] }) {
  let group: string | null = null
  const rows: ReactNode[] = []
  steps.forEach((s, i) => {
    if ((s.group ?? null) !== group) {
      group = s.group ?? null
      if (group) rows.push(<li key={`g${i}`} className="ed-pv-group">{group}</li>)
    }
    rows.push(
      <li key={`${i}-${s.text.slice(0, 24)}`} className="ed-pv-step">
        <span className="ed-pv-n display">{i + 1}</span>
        <p>
          <TimerText text={s.text} />
        </p>
      </li>,
    )
  })
  return (
    <div className="ed-preview">
      <p className="ed-preview-head">
        <Sparkles size={14} strokeWidth={2.4} /> How Igloo Eats reads it
      </p>
      <ol className="ed-pv-list">{rows}</ol>
    </div>
  )
}

function TimerText({ text }: { text: string }) {
  let found: { start: number; end: number }[] = []
  try {
    found = findTimers(text)
  } catch {
    found = []
  }
  const out: ReactNode[] = []
  let i = 0
  found.forEach((t, n) => {
    if (t.start < i) return
    if (t.start > i) out.push(text.slice(i, t.start))
    out.push(
      <mark key={n} className="ed-timer">
        <Timer size={12} strokeWidth={2.8} />
        {text.slice(t.start, t.end)}
      </mark>,
    )
    i = t.end
  })
  if (i < text.length) out.push(text.slice(i))
  return <>{out}</>
}

/** Most common first, case-insensitively de-duplicated. */
function rank(values: string[]): string[] {
  const counts = new Map<string, { v: string; n: number }>()
  for (const v of values) {
    const k = v.trim().toLowerCase()
    if (!k) continue
    const hit = counts.get(k)
    if (hit) hit.n++
    else counts.set(k, { v: v.trim(), n: 1 })
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.v.localeCompare(b.v)).map((x) => x.v)
}

function cleanUrl(s: string): string | null {
  const t = s.trim()
  if (!t) return null
  if (/^https?:\/\//i.test(t)) return t
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t)) return 'https://' + t
  return t
}
