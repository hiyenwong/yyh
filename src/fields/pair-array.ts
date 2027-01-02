// Pairing for localized texts inside array fields. Each array row carries its own virtual copy of
// the English text, so adding, removing, duplicating or reordering rows moves both languages of a
// row together. The form sends the copies back inside the rows; the hooks here reconcile them with
// what is saved. Rows are matched by id: a row whose id is a number is one the document already
// had, a row without one (the form gives new rows a temporary text id) was created by this save.
import { pairPrefix, baselinePrefix, originalPrefix, sharedBaselinePrefix } from './pair-name'
import { readPath, sameValue, isBlank as isBlankText, type Language } from '../lib/content/languages'
import { uploadRelationshipsAsUploads } from '../lib/content/upload-relationships'

type Doc = Record<string, unknown>

// One array field the form sent, with the pair copies of each row beside the row's own values.
export type SubmittedArrayRow = {
  // The row id the form carries: the saved one for an old row, a temporary one the form gives a
  // new row. Payload keeps a client-given id when it creates the row, so the id pairs a row with
  // itself across the save and never with another row.
  id: string | undefined
  // English copies the page shows and sends: { label: '...' } by the field name.
  other: Doc
  // The English values the page was opened with, sent back for change detection.
  base: Doc
  // The main-language values the page was opened with.
  orig: Doc
  // The main-language values the page sends now, for the names in orig.
  main: Doc
  // Shared (non-localized) row values the page sends, and what they were when the page opened.
  shared: Doc
  sharedBase: Doc
}

export type SubmittedArray = { path: string; rows: SubmittedArrayRow[] }

const strip = (key: string, marker: string): string | undefined => (key.startsWith(marker) ? key.slice(marker.length) : undefined)

function splitRow(row: Doc): SubmittedArrayRow {
  const other: Doc = {}
  const base: Doc = {}
  const orig: Doc = {}
  const shared: Doc = {}
  const sharedBase: Doc = {}
  for (const [key, value] of Object.entries(row)) {
    const otherName = strip(key, pairPrefix)
    if (otherName) { if (value !== undefined) other[otherName] = value; continue }
    const baseName = strip(key, baselinePrefix)
    if (baseName) { if (value !== undefined) base[baseName] = value; continue }
    const origName = strip(key, originalPrefix)
    if (origName) { if (value !== undefined) orig[origName] = value; continue }
    const sharedName = strip(key, sharedBaselinePrefix)
    if (sharedName) { if (value !== undefined) sharedBase[sharedName] = value; continue }
  }
  const main = Object.fromEntries(Object.keys(orig).map((name) => [name, row[name]]))
  for (const name of Object.keys(sharedBase)) shared[name] = row[name]
  // Plain keys no pair marker covers are the row's shared fields. The form only sends a _sbase_
  // baseline when trackShared is on, so url usually arrives bare; it still rides the
  // other-language write, and the write never depends on the adapter leaving unspecified columns
  // alone. A paired text always has an _other_ copy in the form, so it is never taken for shared.
  for (const [key, value] of Object.entries(row)) {
    if (key === 'id' || value === undefined) continue
    if ([pairPrefix, baselinePrefix, originalPrefix, sharedBaselinePrefix].some((marker) => key.startsWith(marker))) continue
    if (key in other || key in base || key in orig || key in shared) continue
    shared[key] = value
  }
  return { id: rowId(row), other, base, orig, main, shared, sharedBase }
}

// The row id, whatever shape it came in. Compared as text: the form may quote what the api gave.
export function rowId(row: unknown): string | undefined {
  const id = typeof row === 'object' && row !== null ? (row as Doc).id : undefined
  if (typeof id === 'string' && id) return id
  if (typeof id === 'number') return String(id)
  return undefined
}

const sameRow = (left: string | number | undefined, right: unknown) => rowId(right) !== undefined && rowId(right) === (left === undefined ? undefined : String(left))

// Finds every array in the submitted data whose rows carry pair copies. Purely data-driven, so it
// sees exactly what the form sent; arrays without pair copies (no other/original in any row) are
// not pairing business and stay with Payload's own handling.
export function collectSubmittedArrays(data: Doc, from = ''): SubmittedArray[] {
  return Object.entries(data).flatMap(([key, value]): SubmittedArray[] => {
    const path = `${from}${key}`
    if (Array.isArray(value)) {
      const rows = value.filter((row): row is Doc => typeof row === 'object' && row !== null)
      const paired = rows.some((row) => Object.keys(row).some((inner) => inner.startsWith(pairPrefix) || inner.startsWith(originalPrefix)))
      return paired ? [{ path, rows: rows.map(splitRow) }] : []
    }
    if (typeof value === 'object' && value !== null) return collectSubmittedArrays(value as Doc, `${path}.`)
    return []
  })
}

// An empty text and a missing one are the same thing here. Exported for the pair hooks: one
// implementation of the blank check and the text comparison, so a text compares the same way in
// every hook. The comparison is the canonical one: key order means nothing (rich texts), and an
// empty or whitespace-only text equals a missing one (the content blank check).
export const isBlank = (value: unknown) => value === null || value === undefined || value === ''

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, inner]) => [key, canonical(inner)])) : value

// A save rewrites a relationship node that points to media (HIY-122), also while a page is open that
// was given the old node, so both forms are the same text.
const stored = (value: unknown) => canonical(uploadRelationshipsAsUploads(value, (slug) => slug === 'media'))

export function sameText(left: unknown, right: unknown): boolean {
  return (isBlankText(left) && isBlankText(right)) || sameValue(stored(left), stored(right))
}

function rowValue(row: Doc | undefined, name: string, language: Language): unknown {
  const value = row?.[name]
  return typeof value === 'object' && value !== null ? (value as Doc)[language] : value
}

// The row's value for stamping copies in answers: the main-language value when the row was read
// with every language, the plain value when it came back in one language.
export function rowValueAt(row: Doc | undefined, name: string, language: Language): unknown {
  return rowValue(row, name, language)
}

// Where a freshly created row sits among the rows without ids: new rows keep the order the form
// sent them in, so the first doc row no submitted id covers is the first new row, and so on.
export function freshRowIndex(submitted: SubmittedArrayRow[], docRows: Doc[], docRow: Doc): number {
  const freshDocRows = docRows.filter((row) => !submitted.some((sent) => sameRow(sent.id, row)))
  const taken = freshDocRows.indexOf(docRow)
  return taken >= 0 ? taken : 0
}

// Replaces the array at arrayPath with new rows, splicing without touching the rest of the data.
export function replaceArrayRows(data: Doc, arrayPath: string, rows: unknown[]): Doc {
  const result = { ...data }
  const parts = arrayPath.split('.')
  let target: Doc = result
  for (const part of parts.slice(0, -1)) {
    target[part] = { ...(target[part] as Doc) }
    target = target[part] as Doc
  }
  target[parts.at(-1)!] = rows
  return result
}

// The rows of an array in a document read with locale 'all', in the order the document holds them.
export function savedArrayRows(doc: unknown, path: string): Doc[] {
  const rows = readPath(doc, path)
  if (!Array.isArray(rows)) return []
  return rows.filter((row): row is Doc => typeof row === 'object' && row !== null)
}

// The saved row a submitted row stands for: the one with the same id, when there is one. Rows this
// save creates have none. Matching never falls back to a position: after a reorder or a delete the
// same position is a different row, which is exactly the mix-up this pairing exists to prevent.
function matchSavedRow(sent: SubmittedArrayRow, savedRows: Doc[]): Doc | undefined {
  return sent.id === undefined ? undefined : savedRows.find((row) => sameRow(sent.id, row))
}

// The rows of the other-language write for one array: one entry per row the document holds after
// the main-language write, carrying that language's texts by row id. A row keeps the saved
// other-language text unless the page changed it; a copy cleared on the page is written as blank.
// Returns undefined when the form sent nothing for this array.
export function planArrayOtherWrite(
  path: string,
  submitted: SubmittedArray[],
  doc: Doc,
  savedRows: Doc[],
  language: Language,
): { rows: Doc[]; changedPaths: string[]; changedRows: { rowId: string | undefined; name: string; value: unknown }[] } | undefined {
  const entry = submitted.find((array) => array.path === path)
  if (!entry) return undefined
  const docRows = savedArrayRows(doc, path)
  const names = [...new Set(entry.rows.flatMap((row) => [...Object.keys(row.other), ...Object.keys(row.base)]))]
  // Shared (non-localized) row values ride along with what the page sent: they are the ones the
  // main-language write just stored, so writing them again changes nothing and leaves no row
  // without its shared columns when the adapter recreates rows.
  const sharedNames = [...new Set(entry.rows.flatMap((row) => Object.keys(row.shared)))]
  const changedPaths: string[] = []
  const changedRows: { rowId: string | undefined; name: string; value: unknown }[] = []
  const rows = docRows.map((docRow, index) => {
    const sent = entry.rows.find((row) => sameRow(row.id, docRow))
      ?? entry.rows.filter((row) => row.id === undefined)[freshRowIndex(entry.rows, docRows, docRow)]
    const savedRow = savedRows.find((row) => rowId(row) === rowId(docRow))
    const values: Doc = {}
    for (const name of names) {
      const savedValue = rowValue(savedRow, name, language)
      const sentValue = sent?.other[name]
      // A row this save created has no saved value yet, whatever id it carries: any name it
      // brings is a new text. An existing row compares against the baseline the page sent.
      const isNewRow = sent !== undefined && savedRow === undefined
      const edited = sent !== undefined && (isNewRow ? !isBlank(sentValue) : name in sent.base ? !sameText(sent.base[name], sentValue) : !sameText(savedValue, sentValue))
      const changed = sentValue !== undefined && edited && !sameText(savedValue, sentValue)
      values[name] = changed ? sentValue : (savedValue ?? null)
      if (changed) {
        changedPaths.push(`${path}.${index}.${name}`)
        changedRows.push({ rowId: rowId(docRow), name, value: sentValue })
      }
    }
    for (const name of sharedNames) values[name] = docRow[name] ?? null
    return { id: docRow.id, ...values }
  })
  return { rows, changedPaths, changedRows }
}

// The main-language texts a page did not touch keep their saved values, and a text the page and
// someone else both changed is a clash. Checked per row against the saved rows, by id.
export function keepNewerArrayMain(
  path: string,
  submitted: SubmittedArrayRow[],
  savedRows: Doc[],
  language: Language,
): { kept: Record<number, Doc>; clashes: string[] } {
  const clashes: string[] = []
  const kept: Record<number, Doc> = {}
  submitted.forEach((sent, index) => {
    const savedRow = matchSavedRow(sent, savedRows)
    if (!savedRow) return
    for (const name of Object.keys(sent.orig)) {
      const now = rowValue(savedRow, name, language)
      const isUntouched = sent.main[name] === undefined || sameText(sent.orig[name], sent.main[name])
      if (isUntouched) kept[index] = { ...kept[index], [name]: now ?? null }
      if (!isUntouched && !sameText(now, sent.orig[name]) && !sameText(now, sent.main[name])) clashes.push(`${path}.${index}.${name}`)
    }
  })
  return { kept, clashes }
}

// The shared (non-localized) row values kept the same way the main-language texts are.
export function keepNewerArrayShared(
  path: string,
  submitted: SubmittedArrayRow[],
  savedRows: Doc[],
): { kept: Record<number, Doc>; clashes: string[] } {
  const clashes: string[] = []
  const kept: Record<number, Doc> = {}
  submitted.forEach((sent, index) => {
    const savedRow = matchSavedRow(sent, savedRows)
    if (!savedRow) return
    for (const name of Object.keys(sent.sharedBase)) {
      const now = savedRow[name]
      const baseline = sent.sharedBase[name]
      const sentValue = sent.shared[name]
      const isUntouched = sentValue === undefined || sameValue(baseline, sentValue)
      if (isUntouched) kept[index] = { ...kept[index], [name]: now ?? null }
      if (!isUntouched && !sameValue(now, baseline) && (sentValue === undefined || !sameValue(now, sentValue))) clashes.push(`${path}.${index}.${name}`)
    }
  })
  return { kept, clashes }
}

// The other-language texts the page changed which someone else also changed after the page opened.
export function changedArrayOther(
  path: string,
  submitted: SubmittedArrayRow[],
  savedRows: Doc[],
  language: Language,
): string[] {
  const changed: string[] = []
  submitted.forEach((sent, index) => {
    const savedRow = matchSavedRow(sent, savedRows)
    // A row this save creates has no saved other-language text: nothing there can clash with what
    // the page sends. Duplicating a link and renaming only the copy must save, not 409.
    if (!savedRow) return
    for (const [name, value] of Object.entries(sent.other)) {
      // Only a copy the page opened with is checked, like the scalar texts: without a baseline
      // there is nothing to be newer than, so an API writer that sends just the copy is not a
      // clash. (Someone else's write shows as the saved text differing from the baseline.)
      if (!(name in sent.base)) continue
      const savedValue = rowValue(savedRow, name, language)
      const edited = !sameText(sent.base[name], value)
      if (edited && !sameText(savedValue, sent.base[name]) && !sameText(savedValue, value)) changed.push(`${path}.${index}.${name}`)
    }
  })
  return changed
}

// Merges per-row kept values back into the array the request holds at arrayPath, without touching
// the rows' other keys. Arrays splice by index here, which is safe: kept is keyed by the position
// of the row in the very array it merges into, and the id matching happened before.
export function mergeKeptRows(data: Doc, arrayPath: string, kept: Record<number, Doc>): Doc {
  const rows = readPath(data, arrayPath)
  if (!Array.isArray(rows) || !Object.keys(kept).length) return data
  const merged = rows.map((row, index) => (kept[index] ? { ...(row as Doc), ...kept[index] } : row))
  const result = { ...data }
  const parts = arrayPath.split('.')
  let target: Doc = result
  for (const part of parts.slice(0, -1)) {
    target[part] = { ...(target[part] as Doc) }
    target = target[part] as Doc
  }
  target[parts.at(-1)!] = merged
  return result
}
