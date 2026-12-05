// The import screen's queue: one card per file, read one at a time with progress, and what to do with the recipes
// found (open one in the editor, add many at once). One queue per screen.
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import { useData } from '../../store/data'
import { toast } from '../../store/toast'
import { cookbookList, fileAllUnfiled } from '../organize/autofile'
import { draftToRecipe, pendingImageColors } from '../importRecipe'
import { presentImportedRecipe } from '../importHandoff'
import { storeImage } from '../images'
import { buzz } from '../haptics'
import { uid } from '../id'
import { detectKind, KIND_LABEL } from './detect'
import { importFile } from './resolve'
import { FileImportError, type ErrorKind, type FileKind, type FoundRecipe } from './types'
import type { ParsedRecipe } from '../parse'

export type JobStatus = 'waiting' | 'reading' | 'done' | 'error' | 'backup'

export interface Job {
  id: string
  file: Blob
  name: string
  size: number
  kind: FileKind | null
  label: string
  status: JobStatus
  progress: number
  stage: string
  found: FoundRecipe[]
  notes: string[]
  error?: { kind?: ErrorKind; message: string; hint?: string; text?: string }
  backup?: { recipes: number; cookbooks: number }
}

interface QueueState {
  jobs: Job[]
  /** keys of found recipes already opened or added */
  used: string[]
  /** the chooser is open */
  choosing: boolean
}

export interface Queue {
  store: UseBoundStore<StoreApi<QueueState>>
  add(files: Blob[]): void
  remove(id: string): void
  retry(id: string): void
  cancelAll(): void
  setChoosing(open: boolean): void
  /** recipes found and not yet opened or added */
  pending(): FoundRecipe[]
  open(f: FoundRecipe): Promise<void>
  addMany(list: FoundRecipe[], onProgress?: (done: number) => void): Promise<number>
}

export function createQueue(): Queue {
  const store = create<QueueState>()(() => ({ jobs: [], used: [], choosing: false }))
  const controllers = new Map<string, AbortController>()
  let running = false
  let batchErrors = 0
  let autoTimer: ReturnType<typeof setTimeout> | null = null

  const patch = (id: string, p: Partial<Job>) =>
    store.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }))

  const pending = () => {
    const { jobs, used } = store.getState()
    return jobs.flatMap((j) => j.found).filter((f) => !used.includes(f.key))
  }

  const markUsed = (keys: string[]) => store.setState((s) => ({ used: [...s.used, ...keys] }))

  async function sniff(job: Job) {
    try {
      const head = new Uint8Array(await job.file.slice(0, 65536).arrayBuffer())
      const { kind } = detectKind(head, job.name, job.file.type)
      if (store.getState().jobs.find((j) => j.id === job.id)?.kind == null) patch(job.id, { kind, label: KIND_LABEL[kind] })
    } catch {
      /* the full read will tell */
    }
  }

  async function run() {
    if (running) return
    running = true
    try {
      for (;;) {
        const job = store.getState().jobs.find((j) => j.status === 'waiting')
        if (!job) break
        const ctrl = new AbortController()
        controllers.set(job.id, ctrl)
        patch(job.id, { status: 'reading', progress: 0.02, stage: 'Opening', error: undefined })
        let last = 0
        try {
          const result = await importFile(job.file, {
            signal: ctrl.signal,
            onDetected: (kind, label) => patch(job.id, { kind, label }),
            onProgress: (progress, stage) => {
              // Progress only moves forward (a reader's stages overlap a little).
              last = Math.max(last, Math.min(1, progress))
              if (!ctrl.signal.aborted) patch(job.id, { progress: last, stage })
            },
          })
          if (ctrl.signal.aborted) continue
          if (result.backup) {
            patch(job.id, { status: 'backup', progress: 1, label: result.label, backup: result.backup, notes: result.notes, stage: 'Igloo Eats backup' })
            buzz('selection')
            continue
          }
          patch(job.id, { status: 'done', progress: 1, label: result.label, found: result.found, notes: result.notes })
          buzz('success')
        } catch (e) {
          if (ctrl.signal.aborted || (e as { name?: string })?.name === 'AbortError') continue
          batchErrors++
          patch(job.id, { status: 'error', progress: 1, error: describe(e) })
          buzz('error')
        } finally {
          controllers.delete(job.id)
        }
      }
    } finally {
      running = false
    }
    settled()
  }

  /** Everything read: one recipe opens by itself, several open the chooser. */
  function settled() {
    const list = pending()
    const errors = batchErrors
    batchErrors = 0
    if (autoTimer) clearTimeout(autoTimer)
    if (list.length === 1 && !errors) {
      autoTimer = setTimeout(() => {
        autoTimer = null
        const again = pending()
        if (again.length === 1 && again[0].key === list[0].key && !running) void queue.open(again[0])
      }, 750)
    } else if (list.length > 1) {
      autoTimer = setTimeout(() => {
        autoTimer = null
        if (!running && pending().length > 1) store.setState({ choosing: true })
      }, 450)
    }
  }

  const queue: Queue = {
    store,
    pending,
    add(files) {
      if (!files.length) return
      const jobs: Job[] = files.map((file) => ({
        id: uid('job'),
        file,
        name: (file as File).name || 'Shared file',
        size: file.size,
        kind: null,
        label: 'File',
        status: 'waiting',
        progress: 0,
        stage: 'Waiting',
        found: [],
        notes: [],
      }))
      store.setState((s) => ({ jobs: [...s.jobs, ...jobs] }))
      for (const j of jobs) void sniff(j)
      void run()
    },
    remove(id) {
      controllers.get(id)?.abort()
      store.setState((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }))
    },
    retry(id) {
      patch(id, { status: 'waiting', progress: 0, stage: 'Waiting', error: undefined, found: [], notes: [] })
      void run()
    },
    cancelAll() {
      if (autoTimer) clearTimeout(autoTimer)
      for (const c of controllers.values()) c.abort()
    },
    setChoosing(choosing) {
      store.setState({ choosing })
    },
    async open(f) {
      if (autoTimer) clearTimeout(autoTimer)
      markUsed([f.key])
      presentImportedRecipe(await withCover(f))
    },
    async addMany(list, onProgress) {
      const ids: string[] = []
      const { addRecipe } = useData.getState()
      for (let i = 0; i < list.length; i++) {
        const draft = draftToRecipe(await withCover(list[i]))
        ids.push(addRecipe(draft))
        onProgress?.(i + 1)
        // Let the progress paint between recipes.
        if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0))
      }
      markUsed(list.map((f) => f.key))
      // Each goes into its best-guess cookbook, like every recipe.
      const books = fileAllUnfiled(ids)
      buzz('success')
      if (ids.length) {
        toast(
          {
            text: `${ids.length === 1 ? 'Added 1 recipe' : `Added ${ids.length} recipes`}${books.length ? ` to ${cookbookList(books)}` : ''}`,
            icon: 'check',
            action: {
              label: 'Undo',
              run: () => {
                const { deleteRecipe } = useData.getState()
                for (const id of ids) deleteRecipe(id)
                store.setState((s) => ({ used: s.used.filter((k) => !list.some((f) => f.key === k)) }))
              },
            },
          },
          5000,
        )
      }
      return ids.length
    },
  }
  return queue
}

/** The recipe with its photo stored on the device (only now, so unchosen recipes leave no photos behind). */
async function withCover(f: FoundRecipe): Promise<ParsedRecipe> {
  if (!f.cover || f.recipe.image) return f.recipe
  try {
    const { ref, color } = await storeImage(f.cover)
    pendingImageColors.set(ref, color)
    return { ...f.recipe, image: ref }
  } catch {
    return f.recipe
  }
}

function describe(e: unknown): Job['error'] {
  if (e instanceof FileImportError) return { kind: e.kind, message: e.message, hint: e.hint, text: e.text }
  return {
    message: 'Something went wrong while reading this file.',
    hint: 'Try again. If it keeps happening, save it as a PDF and import that.',
  }
}
