// Shared shapes of the file importer: what a file is, what was pulled out of it, and what was found in it.
import type { ParsedRecipe } from '../parse'

/** What a file turned out to be (magic bytes first, then MIME type, then extension). */
export type FileKind =
  | 'pdf'
  | 'docx'
  | 'doc'
  | 'odt'
  | 'epub'
  | 'rtf'
  | 'html'
  | 'mhtml'
  | 'email'
  | 'text'
  | 'markdown'
  | 'json'
  | 'csv'
  | 'xlsx'
  | 'mealmaster'
  | 'mastercook'
  | 'paprika'
  | 'gzip'
  | 'xml'
  | 'image'
  | 'zip'
  | 'spreadsheet'
  | 'presentation'
  | 'pages'
  | 'unknown'

/** A piece of text to find a recipe (or several) in. */
export interface TextMaterial {
  text: string
  /** the page itself, when the text came from HTML (structured data is read from it first) */
  html?: string
  /** where it came from, when known (a saved page's address) */
  sourceUrl?: string
  /** a title the container suggests (an email's subject) */
  title?: string
  /** a photo that came with it (next to it in a zip), used when the text holds one recipe */
  cover?: Blob
}

/** A recipe read from structured data (JSON-LD, an app export, Meal-Master...), complete as it is. */
export interface StructuredRecipe {
  recipe: ParsedRecipe
  /** its photo, when the file carried one (Paprika's photo_data, a picture next to it in a zip) */
  cover?: Blob
  /** a photo the recipe points to inside the same archive ("images/abc.jpg"), resolved by the zip reader */
  coverPath?: string
}

/** Everything pulled out of one file, before deciding what the recipes are. */
export interface Material {
  recipes: StructuredRecipe[]
  texts: TextMaterial[]
  /** images that are the recipe itself (photos, scanned pages); each group is one recipe's pages, in order */
  scans: Blob[][]
  /** pictures that came with the text (in a Word file, next to it in a zip): cover photo candidates */
  pictures: Blob[]
  /** an Igloo Eats backup: restored in Settings, not imported here */
  backup?: { recipes: number; cookbooks: number }
  /** said once on the file's card, e.g. "Read the first 60 of 212 pages" */
  notes: string[]
  /** a better name for what the file was, once read ("Paprika export", "Recipe Keeper export") */
  label?: string
}

export function emptyMaterial(): Material {
  return { recipes: [], texts: [], scans: [], pictures: [], notes: [] }
}

export function mergeMaterial(into: Material, from: Material): Material {
  into.recipes.push(...from.recipes)
  into.texts.push(...from.texts)
  into.scans.push(...from.scans)
  into.pictures.push(...from.pictures)
  into.notes.push(...from.notes)
  if (from.backup && !into.backup) into.backup = from.backup
  return into
}

/** A recipe found in a file, ready to be presented or added. */
export interface FoundRecipe {
  key: string
  recipe: ParsedRecipe
  cover?: Blob
  /** the file it came from */
  origin: string
  /** how it was read */
  via: 'structured' | 'ai' | 'parser' | 'photo'
}

export type ProgressFn = (progress: number, label: string) => void

export interface ReadContext {
  /** the file's name (or the zip entry's path) */
  name: string
  onProgress: ProgressFn
  signal?: AbortSignal
  /** how deep inside archives / attachments this is (stops zip bombs and loops) */
  depth: number
}

export type ErrorKind = 'unsupported' | 'empty' | 'norecipe' | 'locked' | 'toobig' | 'damaged' | 'legacy' | 'photos' | 'backup'

/** A failure whose message (and hint) can be shown to the user as they are. */
export class FileImportError extends Error {
  kind: ErrorKind
  hint?: string
  /** text that was read but held no recipe the parser could find: offered for tidying up by hand */
  text?: string
  constructor(kind: ErrorKind, message: string, hint?: string, text?: string) {
    super(message)
    this.name = 'FileImportError'
    this.kind = kind
    this.hint = hint
    this.text = text
  }
}

export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
}
