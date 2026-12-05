// "Import anything": the door into the file importer, kept tiny because it ships in the main bundle. The screen
// (screens/FileImport.tsx) and the readers (PDF, Word, zips, app exports...) in this folder load on first use.
//
//   openFileImport()            opens the screen with its drop zone and file picker
//   openFileImport(files)       opens it and starts reading the files right away (shared files, a drop, a picker)
//
// Files given while the screen is already on top are added to it.
import { useNav } from '../../store/nav'
import { uid } from '../id'

const inboxes = new Map<string, Blob[]>()
const listeners = new Map<string, () => void>()

/** Opens the "Import anything" screen, optionally with files (File or Blob; a Blob without a name is "file"). */
export function openFileImport(files?: File[] | Blob[] | FileList | null): void {
  const list: Blob[] = files ? Array.from(files as ArrayLike<Blob>) : []
  const nav = useNav.getState()
  if (nav.addOpen) nav.setAddOpen(false)
  const top = nav.stack.at(-1)?.route
  if (top?.name === 'fileImport') {
    if (list.length) deliver(top.inbox, list)
    return
  }
  const inbox = uid('fi')
  if (list.length) inboxes.set(inbox, list)
  preloadFileImport()
  nav.push({ name: 'fileImport', inbox })
}

function deliver(inbox: string, files: Blob[]) {
  inboxes.set(inbox, [...(inboxes.get(inbox) ?? []), ...files])
  listeners.get(inbox)?.()
}

/** The screen takes the files waiting for it, and hears about new ones. */
export function takeInboxFiles(inbox: string): Blob[] {
  const files = inboxes.get(inbox) ?? []
  inboxes.delete(inbox)
  return files
}

export function listenInbox(inbox: string, cb: () => void): () => void {
  listeners.set(inbox, cb)
  return () => {
    if (listeners.get(inbox) === cb) listeners.delete(inbox)
    inboxes.delete(inbox)
  }
}

const loadScreen = () => import('../../screens/FileImport')

/** Starts loading the screen's code (safe to call often), so it opens without a blank frame. */
export function preloadFileImport(): void {
  void loadScreen().catch(() => {})
}

export { loadScreen as loadFileImportScreen }
