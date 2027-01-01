import { baselineName, baselinePrefix, originalName, originalPrefix, pairName, pairPrefix, sharedBaselineName, sharedBaselinePrefix } from './pair-name'
import type {
  CollectionAfterChangeHook, CollectionBeforeChangeHook, CollectionBeforeOperationHook, CollectionBeforeValidateHook, CollectionSlug, Field, FieldHook,
  GlobalAfterChangeHook, GlobalBeforeChangeHook, GlobalBeforeOperationHook, GlobalSlug, PayloadRequest,
} from 'payload'
import { APIError, isolateObjectProperty, NotFound, ValidationError } from 'payload'
import { adminMessage } from '../i18n/admin'
import { asLanguage, isBlank as isBlankText, otherLanguage, plainValue, readPath, sameValue, writePath, type Language } from '../lib/content/languages'
import { normalizeSlug } from '../lib/content/slug'
import {
  changedArrayOther, collectSubmittedArrays, freshRowIndex, keepNewerArrayMain, keepNewerArrayShared, mergeKeptRows,
  planArrayOtherWrite, replaceArrayRows, rowId, rowValueAt, savedArrayRows, type SubmittedArray,
} from './pair-array'
import {
  adapterDatabasePath, evictSqliteClient, isDatabaseOrUnknownError, quoteIdent, releaseWriteLock,
  sqliteBaseName, sqliteTableName, verifyOnDisk, withSerializedWrite, writeTargetKey, type DiskCheck,
} from '../lib/payload/serialized-write'
import { nestedRequest } from './publishing'
import { mayReadDrafts } from '../access/drafts'

// The edit page shows Chinese and English side by side. Payload's form holds one language, so the
// form carries the Chinese text in the field itself and the English text in a copy of it that is
// never stored. The hooks below read that copy from, and save it to, the English text of the same
// record. Nothing about how the text is stored changes.
// The names of fields a list shows, so the list shows both languages.
const titleFields = new Set(['title', 'name', 'text', 'alt'])
const textTypes = new Set(['text', 'textarea', 'richText'])

export { pairName }

// A list of columns with the English copy of each title beside the Chinese one.
export const withPairColumns = (columns: string[]): string[] => columns.flatMap((column) => titleFields.has(column) ? [column, pairName(column)] : [column])
const prefix = pairPrefix

type Doc = Record<string, unknown>
type Label = string | Record<string, string> | undefined

function suffixed(label: Label, fallback: string, en: string, zh: string): Label {
  if (typeof label === 'object') return Object.fromEntries(Object.entries(label).map(([lang, text]) => [lang, `${text} — ${lang === 'zh' ? zh : en}`]))
  return `${label ?? fallback} — ${en}`
}

type PairedField = Extract<Field, { type: 'text' | 'textarea' | 'richText' }>

function isPaired(field: Field): field is PairedField {
  return 'name' in field && 'localized' in field && Boolean(field.localized) && textTypes.has(field.type)
}

// The names of the localized text fields in a list, such as ["title", "summary"].
export function pairedNames(fields: Field[]): string[] {
  return fields.flatMap((field) => isPaired(field) ? [field.name] : [])
}

// What a hook knows of the record it belongs to: a collection with the ID, or a global.
type Subject = { collection?: { slug: string } | null; global?: { slug: string } | null }

async function readLanguage(req: PayloadRequest, subject: Subject, id: unknown, language: Language, isAllLanguages = false, respectReadAccess = false): Promise<Doc> {
  // Internal save checks keep their trusted draft read. Only the virtual field
  // displayed to a reader follows that reader's permission and publication state.
  const privileged = !respectReadAccess || await mayReadDrafts(req, subject)
  const options = { locale: isAllLanguages ? 'all' as const : language, fallbackLocale: false as const, draft: privileged, depth: 0, overrideAccess: privileged, req: nestedPairRequest(req, { isPairRead: true }) }
  const found = subject.collection
    ? req.payload.findByID({ ...options, collection: subject.collection.slug as CollectionSlug, id: id as number })
    : req.payload.findGlobal({ ...options, slug: subject.global?.slug as GlobalSlug })
  // The record can already be gone, as when the answer to deleting it is read.
  return (found as unknown as Promise<Doc>).catch((error: unknown) => {
    if (error instanceof NotFound) return {}
    throw error
  })
}

const loadOther = (name: string): FieldHook => async ({ collection, data, global, path, req, overrideAccess }) => {
  const isCollection = Boolean(collection)
  if (!req.user || req.locale === 'all' || req.context.isPairRead || (isCollection && data?.id === undefined)) return null
  const language = otherLanguage(asLanguage(req.locale))
  const key = `${collection?.slug ?? global?.slug}:${data?.id ?? ''}:${language}`
  const cache = (req.context.pairCache ??= {}) as Record<string, Promise<Doc>>
  cache[key] ??= readLanguage(req, { collection, global }, data?.id, language, false, !overrideAccess)
  // A copy inside a group, such as the search engine title, reads the same place in the other language.
  return readPath(await cache[key], [...path.slice(0, -1), name].join('.')) ?? null
}

function isRetiredField(field: Field): boolean {
  const component = field.admin?.components?.Field
  return (typeof component === 'string' && component.includes('/NoField#NoField'))
    || (typeof component === 'object' && component !== null && 'path' in component
      && typeof (component as { path?: unknown }).path === 'string'
      && (component as { path: string }).path.includes('/NoField#NoField'))
}

function isTrackableShared(field: Field): field is Field & { name: string } {
  if (!('name' in field) || !field.name) return false
  if (field.type === 'ui' || isPaired(field) || isRetiredField(field)) return false
  const meta = field as { localized?: boolean; virtual?: unknown; admin?: { hidden?: boolean; readOnly?: boolean } }
  if (meta.localized || meta.virtual || meta.admin?.hidden || meta.admin?.readOnly) return false
  return !field.name.startsWith('_') && !['id', 'createdAt', 'updatedAt'].includes(field.name)
}

function sharedBaselineField(name: string): Field {
  return {
    name: sharedBaselineName(name), type: 'json', virtual: true,
    hooks: { afterRead: [({ req, siblingData }) => (!req.user || req.locale === 'all' || req.context.isPairRead ? null : plainValue((siblingData as Doc | undefined)?.[name]))] },
    admin: { hidden: true, disableListColumn: true, disableListFilter: true, disableBulkEdit: true, components: { Diff: '/components/admin/HiddenDiff#HiddenDiff' } },
  } as Field
}

export type LanguagePairsOptions = { trackShared?: boolean }

// Replaces each localized text field by a pair: the field in Chinese and a copy for English next to it.
// Fields inside groups, rows, tabs and collapsibles are paired too. A retired field (its input replaced
// by NoField, see fields/retired.ts) is not paired: the form shows nothing of it in either language.
// When trackShared is enabled, each stored non-localized field also gets a hidden virtual baseline so
// stale forms cannot overwrite or leak it.
export function languagePairs(fields: Field[], options?: LanguagePairsOptions): Field[] {
  return fields.flatMap((field): Field[] => {
    if (field.type === 'tabs') return [{ ...field, tabs: field.tabs.map((tab) => ({ ...tab, fields: languagePairs(tab.fields, options) })) }]
    // An array pairs inside its rows: each row carries its own copies, so adding, removing,
    // duplicating or reordering rows moves both languages of a row together and the server
    // reconciles them by row id (see pair-array.ts).
    if (field.type === 'array') return [{ ...field, fields: languagePairs(field.fields, options) } as Field]
    if (field.type === 'group' || field.type === 'collapsible') return [{ ...field, fields: languagePairs(field.fields, options) } as Field]
    if (field.type === 'row' && !String(field.admin?.className ?? '').includes('language-pair')) return [{ ...field, fields: languagePairs(field.fields, options) }]
    if (!isPaired(field) || isRetiredField(field)) return options?.trackShared && isTrackableShared(field) ? [field, sharedBaselineField(field.name)] : [field]
    const left = { ...field, label: suffixed(field.label as Label, field.name, 'Chinese', '中文') } as Field
    const right = {
      ...field, name: pairName(field.name), label: suffixed(field.label as Label, field.name, 'English', '英文'),
      localized: false, required: false, virtual: true, unique: false, index: false, validate: undefined, defaultValue: undefined,
      hooks: { afterRead: [loadOther(field.name)] },
      admin: { ...field.admin, description: undefined, width: '50%', hidden: false, readOnly: false, disableListColumn: !titleFields.has(field.name), disableListFilter: true, components: { Diff: '/components/admin/HiddenDiff#HiddenDiff' } },
    } as Field
    return [{
      type: 'row', admin: { className: `${field.type === 'richText' ? 'language-pair language-pair--rich' : 'language-pair'} language-pair--of-${field.name}` },
      fields: [{ ...left, admin: { ...left.admin, width: '50%', components: { ...left.admin?.components, Diff: '/components/admin/PairedDiff#PairedDiff' } } } as Field, right],
    }, {
      name: baselineName(field.name), type: 'json', virtual: true, hooks: { afterRead: [loadOther(field.name)] },
      admin: { hidden: true, disableListColumn: true, disableListFilter: true, disableBulkEdit: true, components: { Diff: '/components/admin/HiddenDiff#HiddenDiff' } },
    }, {
      name: originalName(field.name), type: 'json', virtual: true, hooks: { afterRead: [({ req, siblingData }) => (!req.user || req.locale === 'all' || req.context.isPairRead ? null : (siblingData as Doc | undefined)?.[field.name] ?? null)] },
      admin: { hidden: true, disableListColumn: true, disableListFilter: true, disableBulkEdit: true, components: { Diff: '/components/admin/HiddenDiff#HiddenDiff' } },
    } as Field]
  })
}

// The submitted copies, by the path of the text they copy: { title: "...", "seo.title": "..." }.
function submittedPair(data: Doc, from = '', marker = prefix): Doc {
  return Object.entries(data).reduce<Doc>((found, [key, value]) => {
    if (key.startsWith(marker)) return value === undefined ? found : { ...found, [`${from}${key.slice(marker.length)}`]: value }
    const isGroup = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).some((inner) => inner.startsWith(marker))
    return isGroup ? { ...found, ...submittedPair(value as Doc, `${from}${key}.`, marker) } : found
  }, {})
}

const sentPair = (req: PayloadRequest): Doc => (req.context.pairSubmitted ?? {}) as Doc
// What the other language held when the page was opened. Missing for a request that is not from the form.
const sentBaseline = (req: PayloadRequest): Doc => (req.context.pairBaseline ?? {}) as Doc
// The arrays whose rows carry pair copies, one entry per array.
const sentArrays = (req: PayloadRequest): SubmittedArray[] => (req.context.pairArrays ?? []) as SubmittedArray[]

// An empty text and a missing one are the same thing here.
const isBlank = (value: unknown) => value === null || value === undefined || value === ''
// A rich text with no words is empty, and the order of the keys of a rich text means nothing.
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, inner]) => [key, canonical(inner)])) : value
const sameText = (left: unknown, right: unknown) => (isBlankText(left) && isBlankText(right)) || sameValue(canonical(left), canonical(right))

// Whether the editor changed the copy of a text since the page was opened. Without a baseline, the saved text decides.
const isEdited = (req: PayloadRequest, path: string, value: unknown, saved?: unknown): boolean => {
  const baseline = sentBaseline(req)
  return path in baseline ? !sameText(baseline[path], value) : !sameText(saved, value)
}

// Remembers what the form sent. Later hooks also see the saved text, which Payload merges in.
export const rememberPair: CollectionBeforeOperationHook & GlobalBeforeOperationHook = async (options) => {
  const { args, operation, req } = options
  if (operation === 'create' || operation === 'update') {
    const data = (args as { data?: Doc }).data ?? {}
    req.context.pairSubmitted = submittedPair(data)
    req.context.pairBaseline = submittedPair(data, '', baselinePrefix)
    // The Chinese text the page was opened with, and the Chinese text it sends back.
    // A text the request leaves out was not changed (the page never showed it); one sent as null is cleared.
    const originals = submittedPair(data, '', originalPrefix)
    req.context.pairOriginals = originals
    req.context.pairMain = Object.fromEntries(Object.keys(originals).map((path) => [path, readPath(data, path)]))
    // Shared (non-localized) baselines captured when the page opened, and the values submitted for them.
    const sharedBaselines = submittedPair(data, '', sharedBaselinePrefix)
    req.context.pairSharedBaselines = sharedBaselines
    req.context.pairSharedSubmitted = Object.fromEntries(Object.keys(sharedBaselines).map((path) => [path, readPath(data, path)]))
    // The arrays whose rows carry pair copies, one entry per array in the order the rows were sent.
    req.context.pairArrays = collectSubmittedArrays(data)
    // Publishing one language leaves the other as a draft.
    req.context.pairIsSingleLanguage = Boolean((args as { publishSpecificLocale?: string }).publishSpecificLocale)
  }
  return args
}

// The localized fields of a list of fields, by path.
export function localizedPaths(fields: Field[], from = ''): string[] {
  return fields.flatMap((field): string[] => {
    if (field.type === 'tabs') return field.tabs.flatMap((tab) => localizedPaths(tab.fields, ('name' in tab && tab.name) ? `${from}${tab.name}.` : from))
    if (field.type === 'row' || field.type === 'collapsible') return localizedPaths(field.fields, from)
    if (field.type === 'group' && 'name' in field && field.name) return localizedPaths(field.fields, `${from}${field.name}.`)
    const named = field as { name?: string; localized?: boolean; virtual?: unknown }
    return named.name && named.localized && !named.virtual ? [`${from}${named.name}`] : []
  })
}

// The address is made from the English title, which can become one. A Chinese title cannot.
export const setPairedSlug: CollectionBeforeValidateHook = ({ data, operation, req }) => {
  if (operation !== 'create' || !data || data.slug) return data
  const english = asLanguage(req.locale) === 'en' ? data.title : data[pairName('title')]
  const slug = typeof english === 'string' ? normalizeSlug(english) : ''
  return slug ? { ...data, slug } : data
}

// How the other language is saved. "language-drafts": each language has its own status, so a save
// holds only drafts. "shared-status": one status covers both, so a save may publish both.
// "immediate": there are no drafts, so a save is public at once.
export type PairMode = 'language-drafts' | 'shared-status' | 'immediate'

// A save may hold the other language only while both stay drafts, or when the record has a single
// status. Otherwise the other language would be published without being chosen.
export const refusePairedPublication = (mode: PairMode): CollectionBeforeChangeHook & GlobalBeforeChangeHook => async (args) => {
  const { req } = args
  // Publishing makes the saved draft public, so a text or shared field someone else saved since the page was opened
  // is a clash even when the page did not change it. Saving a draft only looks at what the page changed.
  const isPublishing = mode === 'shared-status' && args.data._status === 'published'
  // A publication that names no language is Payload's own "go back to the published version": it publishes the
  // text it sends, so a draft saved since is neither merged in nor a clash. The page publishes with a language named.
  const isGoingBack = mode === 'language-drafts' && args.data._status === 'published' && !req.context.pairIsSingleLanguage
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  const id = 'originalDoc' in args ? (args.originalDoc as Doc | undefined)?.id : undefined
  let savedPromise: Promise<Doc> | undefined
  const readSaved = () => (savedPromise ??= readLanguage(req, subject, id, asLanguage(req.locale), true))
  const arrays = req.context.isPairWrite || isGoingBack ? [] : sentArrays(req)
  let main = isGoingBack ? { data: args.data, clashes: [] } : await keepNewerMainLanguage(args, isPublishing, readSaved)
  let shared = isGoingBack ? { data: main.data, clashes: [] } : await keepNewerSharedFields({ ...args, data: main.data }, isPublishing, readSaved)
  // Array rows are kept and checked by id: a row the page did not touch keeps what is saved, in
  // whatever position it now is, and a row the page and someone else both changed is a clash.
  const arrayMainClashes: string[] = []
  const arraySharedClashes: string[] = []
  let savedDoc: Doc | undefined
  if (arrays.length) {
    savedDoc = await readSaved()
    // The save of the other language (afterChange) must tell rows this save created from rows that
    // already existed: only the document as it was before this write says that.
    req.context.pairSavedBefore = savedDoc
    for (const entry of arrays) {
      const savedRows = savedArrayRows(savedDoc, entry.path)
      const keptMain = keepNewerArrayMain(entry.path, entry.rows, savedRows, asLanguage(req.locale))
      const keptShared = keepNewerArrayShared(entry.path, entry.rows, savedRows)
      shared = { data: mergeKeptRows(mergeKeptRows(shared.data, entry.path, keptMain.kept), entry.path, keptShared.kept), clashes: shared.clashes }
      arrayMainClashes.push(...keptMain.clashes)
      arraySharedClashes.push(...keptShared.clashes)
    }
    main = { data: shared.data, clashes: main.clashes }
  }
  const data = shared.data
  // The English copy and its baseline: a copy the request leaves out is one the page did not change.
  const baseline = sentBaseline(req)
  const submitted = { ...baseline, ...sentPair(req) }
  const isEveryText = isPublishing && !req.context.pairIsSingleLanguage
  if (!Object.keys(submitted).length && !arrays.length) {
    return refuseChanged(args, [
      { kind: asLanguage(req.locale), paths: main.clashes },
      { kind: 'shared', paths: shared.clashes },
    ], isPublishing) ?? data
  }
  if (req.locale === 'all') throw new APIError('Save one language with the other in the _other_ fields, not locale=all.', 400)
  // Only a text of the other language that this request changes is refused: Payload's own "go back to the published
  // version" sends the saved copies back as they are, and publishes the language it is clicked on.
  const writesOther = Object.entries(submitted).some(([path, value]) => path in baseline ? !sameText(baseline[path], value) : !isBlank(value))
    || arrays.some((entry) => entry.rows.some((row) => Object.entries(row.other).some(([name, value]) => name in row.base ? !sameText(row.base[name], value) : !isBlank(value))))
  if (mode === 'language-drafts' && data._status === 'published' && writesOther) {
    throw new APIError(adminMessage(req.i18n.language,
      'Save the draft of both languages first, then publish the languages one by one.',
      '请先保存两种语言的草稿，再逐一发布语言。'), 400)
  }
  // Publishing one language looks at that language only.
  const other: string[] = isGoingBack ? [] : [
    ...await changedOtherLanguage(args, submitted, isEveryText, readSaved),
    ...(savedDoc
      ? arrays.flatMap((entry) => changedArrayOther(entry.path, entry.rows, savedArrayRows(savedDoc, entry.path), otherLanguage(asLanguage(req.locale))))
      : []),
  ]
  refuseChanged(args, [
    { kind: asLanguage(req.locale), paths: [...main.clashes, ...arrayMainClashes] },
    { kind: otherLanguage(asLanguage(req.locale)), paths: other },
    { kind: 'shared', paths: [...shared.clashes, ...arraySharedClashes] },
  ], isPublishing)
  return data
}

type ChangeArgs = Parameters<CollectionBeforeChangeHook>[0] | Parameters<GlobalBeforeChangeHook>[0]
const fieldsOf = (args: { collection?: { fields: Field[] } | null; global?: { fields: Field[] } | null }): Field[] => ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []

type ConflictKind = Language | 'shared'

const conflictSubject = (ui: string, kind: ConflictKind) => kind === 'shared'
  ? adminMessage(ui, 'Shared content', '共用内容')
  : languageName(ui, kind)

// Says which texts or shared fields someone else changed after the page was opened.
function refuseChanged(args: ChangeArgs, entries: { kind: ConflictKind; paths: string[] }[], isPublishing = false): undefined {
  const found = entries.filter((entry) => entry.paths.length)
  if (!found.length) return undefined
  const ui = args.req.i18n.language
  const labels = (paths: string[], separator: string) => paths.map((path) => plainLabel(fieldsOf(args), path, ui)).join(separator)
  const en = found.map(({ kind, paths }) => `${conflictSubject(ui, kind)} was changed by someone else after you opened this page (${labels(paths, ', ')}).`).join(' ')
  const zh = found.map(({ kind, paths }) => `${conflictSubject(ui, kind)}在你打开页面之后被别人改过（${labels(paths, '、')}）。`).join('')
  const enTail = isPublishing ? 'Nothing was published.' : 'Nothing was saved.'
  const zhTail = isPublishing ? '这次没有发布任何内容，请刷新页面查看后，再重新修改。' : '这次没有保存任何内容，请刷新页面查看后，再重新修改。'
  // A plain message, which the page shows in full. A field error would show only the field's name.
  throw new APIError(adminMessage(ui, `${en} Reload to see it, then make your change again. ${enTail}`, `${zh}${zhTail}`), 409)
}

// The English text, which the page holds in a copy. When publishing both languages every text counts, otherwise only the ones the page changed.
async function changedOtherLanguage(args: ChangeArgs, submitted: Doc, isEveryText: boolean, getSaved: () => Promise<Doc>): Promise<string[]> {
  const { req } = args
  const baseline = sentBaseline(req)
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  const id = 'originalDoc' in args ? (args.originalDoc as Doc | undefined)?.id : undefined
  if (subject.collection && id === undefined) return []
  const checked = Object.entries(submitted).filter(([path, value]) => path in baseline && (isEveryText || isEdited(req, path, value)))
  if (!checked.length) return []
  const language = otherLanguage(asLanguage(req.locale))
  const saved = await getSaved()
  return checked
    .filter(([path]) => !sameText(readPath(saved, `${path}.${language}`), baseline[path]) && !sameText(readPath(saved, `${path}.${language}`), submitted[path]))
    .map(([path]) => path)
}

// The Chinese text, checked the way the English one is. A text the page did not change keeps what is saved now,
// and one it did change is a clash when someone else changed it too. A request without the original is left as it is.
// When publishing, a text someone else changed is a clash even if the page did not touch it.
async function keepNewerMainLanguage(args: ChangeArgs, isPublishing: boolean, getSaved: () => Promise<Doc>): Promise<{ data: Doc; clashes: string[] }> {
  const { data, req } = args
  const originals = (req.context.pairOriginals ?? {}) as Doc
  const paths = Object.keys(originals)
  if (!paths.length || req.locale === 'all' || req.context.isPairWrite) return { data, clashes: [] }
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  const id = 'originalDoc' in args ? (args.originalDoc as Doc | undefined)?.id : undefined
  if (subject.collection && id === undefined) return { data, clashes: [] }
  const language = asLanguage(req.locale)
  const sentMain = (req.context.pairMain ?? {}) as Doc
  const saved = await getSaved()
  const clashes: string[] = []
  const kept = paths.reduce<Doc>((result, path) => {
    const now = readPath(saved, `${path}.${language}`)
    const isUntouched = sentMain[path] === undefined || sameText(originals[path], sentMain[path])
    if (isUntouched && !isPublishing) return writePath(result, path, now ?? null)
    if (!sameText(now, originals[path]) && !sameText(now, sentMain[path])) clashes.push(path)
    return isUntouched ? writePath(result, path, now ?? null) : result
  }, data)
  return { data: kept, clashes }
}

// Shared (non-localized) fields checked under the same serialized lock as the write: a draft save keeps
// untouched fields as saved in the DB and refuses concurrent edits to the same field; any publication refuses
// whenever a shared field changed in the DB since the page opened.
async function keepNewerSharedFields(args: ChangeArgs, isPublishing: boolean, getSaved: () => Promise<Doc>): Promise<{ data: Doc; clashes: string[] }> {
  const { data, req } = args
  const baselines = (req.context.pairSharedBaselines ?? {}) as Doc
  const paths = Object.keys(baselines)
  if (!paths.length || req.locale === 'all' || req.context.isPairWrite) return { data, clashes: [] }
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  const id = 'originalDoc' in args ? (args.originalDoc as Doc | undefined)?.id : undefined
  if (subject.collection && id === undefined) return { data, clashes: [] }
  const sentShared = (req.context.pairSharedSubmitted ?? {}) as Doc
  const saved = await getSaved()
  const clashes: string[] = []
  const kept = paths.reduce<Doc>((result, path) => {
    const now = readPath(saved, path)
    const baseline = baselines[path]
    const sent = sentShared[path]
    const isUntouched = sent === undefined || sameValue(baseline, sent)
    if (isUntouched && !isPublishing) return writePath(result, path, now ?? null)
    if (!sameValue(now, baseline) && (sent === undefined || !sameValue(now, sent))) clashes.push(path)
    return result
  }, data)
  return { data: kept, clashes }
}

// The field a copy stands for, found by the path of its text. A number in the path is an array row.
function findField(fields: Field[], path: string[]): Field | undefined {
  if (/^\d+$/.test(path[0] ?? '')) return findField(fields, path.slice(1))
  for (const field of fields) {
    if (field.type === 'tabs') {
      const inTab = findField(field.tabs.flatMap((tab) => ('name' in tab && tab.name) ? [{ type: 'group', name: tab.name, fields: tab.fields } as Field] : tab.fields), path)
      if (inTab) return inTab
    } else if (field.type === 'row' || field.type === 'collapsible') {
      const inside = findField(field.fields, path)
      if (inside) return inside
    } else if (field.type === 'array' && 'name' in field && field.name === path[0]) {
      const inside = findField(field.fields, path.slice(1))
      if (inside) return inside
    } else if ('name' in field && field.name === path[0]) {
      if (path.length === 1) return field
      if (field.type === 'group') return findField(field.fields, path.slice(1))
    }
  }
  return undefined
}

// The path of every paired text in a list of fields: ["title", "seo.title"].
function pairedPaths(fields: Field[], from = ''): string[] {
  return fields.flatMap((field): string[] => {
    if (field.type === 'tabs') return field.tabs.flatMap((tab) => pairedPaths(tab.fields, ('name' in tab && tab.name) ? `${from}${tab.name}.` : from))
    if (field.type === 'row' || field.type === 'collapsible') return pairedPaths(field.fields, from)
    if (field.type === 'group' && 'name' in field && field.name) return pairedPaths(field.fields, `${from}${field.name}.`)
    return isPaired(field) ? [`${from}${field.name}`] : []
  })
}

// The name the form gives the copy of a text: "Alternative Text — English". The error names the field by it.
// The name of a text without the language, "Title" or "标题".
function plainLabel(fields: Field[], path: string, ui: string): string {
  const field = findField(fields, path.split('.')) as (Field & { label?: Label }) | undefined
  const raw = typeof field?.label === 'object' ? field.label[ui] ?? Object.values(field.label)[0] : field?.label
  return String(raw ?? path.split('.').at(-1) ?? path).replace(/\s—\s(Chinese|English|中文|英文)$/, '')
}
function pairLabel(fields: Field[], path: string, ui: string, language: Language): string {
  return `${plainLabel(fields, path, ui)} — ${languageName(ui, language)}`
}

// Checks the other language before the main one is written, so a refusal keeps the whole save out.
// Drafts are not validated, so only saves that go public at once can be refused here.
export const checkPairedLanguage = (mode: PairMode): CollectionBeforeChangeHook & GlobalBeforeChangeHook => async (args) => {
  const { data, req } = args
  const submitted = sentPair(req)
  const arrays = req.context.isPairWrite ? [] : sentArrays(req)
  const isPublic = mode === 'immediate' || (mode === 'shared-status' && data._status === 'published' && !req.context.pairIsSingleLanguage)
  if (!isPublic || (!Object.keys(submitted).length && !arrays.length) || req.context.isPairWrite) return data
  const fields = ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []
  const language = otherLanguage(asLanguage(req.locale))
  const errors: { path: string; label: string; message: string }[] = []
  // When no English text was touched, none is written, so none can fail: an old record may lack them. Once the
  // editor writes one, every required English text must be there, and all are checked before anything is saved.
  // A text typed and cleared again on a new record is not a text written. On an old record, a text is written
  // when it differs from the saved one, or from what the page was opened with.
  const baseline = sentBaseline(req)
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  const id = 'originalDoc' in args ? (args.originalDoc as Doc | undefined)?.id : undefined
  const isNew = Boolean(subject.collection) && id === undefined
  // A new record has no English yet. For an old one, a text the request leaves out is the saved one.
  const saved = isNew ? {} : await readLanguage(req, subject, id, language, true)
  const isWritten = ([path, value]: [string, unknown]) => isNew ? !isBlank(value) : path in baseline ? isEdited(req, path, value) : !sameText(readPath(saved, `${path}.${language}`), value)
  const arrayWritten = (entry: SubmittedArray) => entry.rows.some((row) => Object.entries(row.other).some(([name, value]) => {
    const savedRow = row.id === undefined ? undefined : savedArrayRows(saved, entry.path).find((savedEntry) => rowId(savedEntry) === String(row.id))
    const savedValue = typeof savedRow?.[name] === 'object' && savedRow[name] !== null ? (savedRow[name] as Doc)[language] : savedRow?.[name]
    return isNew ? !isBlank(value) : name in row.base ? (name in baseline ? isEdited(req, name, value) : !sameText(row.base[name], value)) : !sameText(savedValue, value)
  }))
  if (!Object.entries(submitted).some(isWritten) && !arrays.some(arrayWritten)) return data
  for (const path of pairedPaths(fields)) {
    const value = path in submitted ? submitted[path] : readPath(saved, `${path}.${language}`)
    const field = findField(fields, path.split('.')) as (Field & { validate?: (value: unknown, options: Record<string, unknown>) => unknown | Promise<unknown>; required?: boolean }) | undefined
    if (!field?.validate) continue
    const result = await field.validate(value, { ...field, req, data, siblingData: data, path: path.split('.'), operation: 'update', event: 'submit', required: field.required, id: 'id' in data ? data.id : undefined })
    if (typeof result === 'string') errors.push({ path: path.split('.').map((part, index, parts) => index === parts.length - 1 ? pairName(part) : part).join('.'), label: pairLabel(fields, path, req.i18n.language, language), message: result })
  }
  // Array rows validate one by one: the row's own English copy, or the saved one when the page
  // left the row's copy out.
  for (const entry of arrays) {
    const savedRows = savedArrayRows(saved, entry.path)
    const names = [...new Set(entry.rows.flatMap((row) => Object.keys(row.other)))]
    for (const name of names) {
      const field = findField(fields, [...entry.path.split('.'), '0', name]) as (Field & { validate?: (value: unknown, options: Record<string, unknown>) => unknown | Promise<unknown>; required?: boolean }) | undefined
      if (!field?.validate) continue
      for (const [index, row] of entry.rows.entries()) {
        const savedRow = row.id === undefined ? undefined : savedRows.find((savedEntry) => rowId(savedEntry) === String(row.id))
        const savedValue = typeof savedRow?.[name] === 'object' && savedRow[name] !== null ? (savedRow[name] as Doc)[language] : savedRow?.[name]
        const value = name in row.other ? row.other[name] : savedValue
        const result = await field.validate(value, { ...field, req, data, siblingData: data, path: [...entry.path.split('.'), String(index), pairName(name)], operation: 'update', event: 'submit', required: field.required, id: 'id' in data ? data.id : undefined })
        if (typeof result === 'string') {
          const path = `${entry.path}.${index}.${name}`
          errors.push({ path: `${entry.path}.${index}.${pairName(name)}`, label: pairLabel(fields, path, req.i18n.language, language), message: result })
        }
      }
    }
  }
  if (errors.length) {
    const name = languageName(req.i18n.language, language)
    throw new ValidationError({ errors: errors.map((entry) => ({ ...entry, message: adminMessage(req.i18n.language, `${name}: ${entry.message}`, `${name}：${entry.message}`) })) }, req.t)
  }
  return data
}

// A nested request has a context of its own and inherits isolated upload state (no file,
// payloadUploadSizes, or query.uploadEdits) from nestedRequest so paired reads/writes never
// re-run image edits or clear the outer req.file.
export function nestedPairRequest(req: PayloadRequest, context: Record<string, unknown>): PayloadRequest {
  const nested = isolateObjectProperty(nestedRequest(req), ['context'])
  nested.context = context
  return nested
}

const languageName = (ui: string, language: Language) => adminMessage(ui, language === 'zh' ? 'Chinese' : 'English', language === 'zh' ? '中文' : '英文')

// The save of the other language failed after the main one went through. Says which text to look at.
function explainFailure(req: PayloadRequest, language: Language, error: unknown, fields: Field[]): never {
  const ui = req.i18n.language
  const name = languageName(ui, language)
  if (error instanceof ValidationError) {
    const errors = error.data.errors.map((entry: { path: string; message: string }) => ({
      path: entry.path.split('.').map((part, index, parts) => index === parts.length - 1 ? pairName(part) : part).join('.'), label: pairLabel(fields, entry.path, ui, language), message: adminMessage(ui, `${name}: ${entry.message}`, `${name}：${entry.message}`),
    }))
    throw new ValidationError({ errors }, req.t)
  }
  const reason = error instanceof Error ? error.message : ''
  throw new APIError(adminMessage(ui,
    `The ${name} text could not be saved, so only the other text was saved. Fix it and save again. ${reason}`,
    `${name}文字没有保存成功，其他语言的文字已保存。请修正后再保存一次。${reason}`), 500)
}

export const UNPUBLISHED_MARK = '_pairUnpublished'

// Whether the other language's saved text differs from what the public record has for it.
function hasUnpublishedText(req: PayloadRequest, submitted: Record<string, unknown>, changed: Record<string, unknown>, savedAt: (path: string) => unknown, language: Language): boolean {
  const before = req.context.pairPublicBefore as Doc | undefined
  const wasPublic = before?._status === 'published'
  return Object.keys(submitted).some((path) => {
    const draft = (path in changed ? changed[path] : savedAt(path)) ?? null
    const published = wasPublic ? readPath(before, `${path}.${language}`) ?? null : null
    return !sameText(draft, published)
  })
}

const savePairedText = (mode: PairMode): CollectionAfterChangeHook & GlobalAfterChangeHook => async (args) => {
  const { data, doc, req } = args
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  if (req.context.isPairWrite) return doc
  const language: Language = otherLanguage(asLanguage(req.locale))
  const submitted = sentPair(req)
  const arrays = sentArrays(req)
  if (!Object.keys(submitted).length && !arrays.length) return doc
  // Publishing one language of a record with one status leaves the other language public as it was: its text is saved as a draft.
  const isPublishing = mode === 'shared-status' && data._status === 'published' && !req.context.pairIsSingleLanguage
  const isDraft = mode !== 'immediate' && !isPublishing
  try {
    const saved = await readLanguage(req, subject, doc.id, language, true)
    const savedAt = (path: string) => readPath(saved, `${path}.${language}`)
    // The texts the editor changed. Publishing also publishes the other language, whatever changed.
    const changed = Object.fromEntries(Object.entries(submitted).filter(([path, value]) => isEdited(req, path, value, savedAt(path)) && !sameText(savedAt(path), value)))
    // The arrays' other-language rows, matched to the saved document by row id. What a row was
    // before this write decides whether the row is new; the read after the write has them all.
    const before = (req.context.pairSavedBefore ?? saved) as Doc
    const arrayWrites = arrays.map((entry) => ({ entry, plan: planArrayOtherWrite(entry.path, arrays, doc, savedArrayRows(before, entry.path), language) }))
    const changedArrayPaths = arrayWrites.flatMap(({ plan }) => plan?.changedPaths ?? [])
    let written: Doc | undefined
    if (Object.keys(changed).length || changedArrayPaths.length || isPublishing) {
      let dataWrites = Object.entries(changed).reduce<Doc>((result, [path, value]) => writePath(result, path, value), {})
      for (const { entry, plan } of arrayWrites) {
        if (plan && (plan.changedPaths.length || isPublishing)) dataWrites = writePath(dataWrites, entry.path, plan.rows)
      }
      const options = {
        locale: language, draft: isDraft, depth: 0, fallbackLocale: false as const, req: nestedPairRequest(req, { isPairWrite: true }),
        data: { ...dataWrites, ...(isPublishing && { _status: 'published' }) } as never,
      }
      // HIY-78: serialize the other-language write per record and read it back on an independent connection before reporting success.
      const target = subject.collection
        ? { collection: subject.collection.slug as CollectionSlug, id: doc.id as number }
        : { global: subject.global?.slug as GlobalSlug }
      const targetKey = writeTargetKey(target)
      written = await withSerializedWrite(targetKey, async () => {
        const result = (subject.collection
          ? await req.payload.update({ ...options, collection: subject.collection.slug as CollectionSlug, id: doc.id })
          : await req.payload.updateGlobal({ ...options, slug: subject.global?.slug as GlobalSlug })) as unknown as Doc
        await verifyPairedWrite(req, subject, doc.id, language, changed, isDraft, targetKey, arrayWrites.map(({ entry, plan }) => ({ path: entry.path, changes: plan?.changedRows ?? [] })))
        return result
      }, req)
    }
    // The answer shows what is saved, so a text someone else changed is not put back by the form. It also
    // carries what the page needs for its next save: the time of the English write, which came last, and the
    // English text as the new baseline. Both are only reached when the English text was saved or kept as it is.
    let shown = Object.keys(submitted).reduce<Doc>((result, path) => {
      const parts = path.split('.')
      const leaf = parts.at(-1) ?? ''
      const value = (path in changed ? changed[path] : savedAt(path)) ?? null
      const inGroup = parts.slice(0, -1)
      return writePath(writePath(result, [...inGroup, pairName(leaf)].join('.'), value), [...inGroup, baselineName(leaf)].join('.'), value)
    }, doc)
    // The answer's array rows carry the same for their copies: the other language and its baseline
    // as now saved, so the next save compares against these and not against what the page opened with.
    shown = arrayWrites.reduce<Doc>((result, { entry, plan }) => {
      if (!plan) return result
      const rows = savedArrayRows(result, entry.path)
      const merged = rows.map((row, index) => {
        const sent = entry.rows.find((sentRow) => rowId(row) !== undefined && sentRow.id !== undefined && String(sentRow.id) === rowId(row))
          ?? entry.rows.filter((sentRow) => sentRow.id === undefined)[freshRowIndex(entry.rows, rows, row)]
        const savedRow = savedArrayRows(saved, entry.path).find((candidate) => rowId(candidate) === rowId(row))
        const copies: Doc = {}
        for (const name of Object.keys(sent?.other ?? {})) {
          const value = plan.rows[index]?.[name] ?? null
          copies[pairName(name)] = value
          copies[baselineName(name)] = value
        }
        for (const name of Object.keys(sent?.orig ?? {})) copies[originalName(name)] = rowValueAt(savedRow, name, asLanguage(req.locale)) ?? null
        for (const name of Object.keys(sent?.sharedBase ?? {})) copies[sharedBaselineName(name)] = rowValueAt(row, name, asLanguage(req.locale)) ?? null
        return { ...row, ...copies }
      })
      return replaceArrayRows(result, entry.path, merged)
    }, shown)
    const stamped = typeof written?.updatedAt === 'string' ? { ...shown, updatedAt: written.updatedAt } : shown
    // Only one language went public, so the other language's draft text is still unpublished: the page says so at once.
    return req.context.pairIsSingleLanguage && mode === 'shared-status' && hasUnpublishedText(req, submitted, changed, savedAt, language) ? { ...stamped, [UNPUBLISHED_MARK]: true } : stamped
  } catch (error) {
    const targetKey = subject.collection
      ? writeTargetKey({ collection: subject.collection.slug as CollectionSlug, id: doc.id as number })
      : writeTargetKey({ global: subject.global?.slug as GlobalSlug })
    if (isDatabaseOrUnknownError(error)) {
      await evictSqliteClient(req.payload, 'paired_write_failure', targetKey).catch(() => undefined)
    }
    releaseWriteLock(req)
    explainFailure(req, language, error, ('collection' in args ? args.collection?.fields : args.global?.fields) ?? [])
  }
}

function decodeDiskValue(raw: unknown, expected: unknown): unknown {
  if (typeof raw === 'string' && expected && typeof expected === 'object') {
    try {
      return JSON.parse(raw) as unknown
    } catch {
      return raw
    }
  }
  return raw ?? null
}

// HIY-78: the paired write reported success — read the saved text back on an independent read-only
// SQLite connection before the answer relies on it. A mismatch means the write was lost somewhere
// below; report it instead of returning a stale success.
async function verifyPairedWrite(
  req: PayloadRequest,
  subject: Subject,
  id: unknown,
  language: Language,
  changed: Doc,
  isDraft: boolean,
  targetKey: string,
  arrayChanged: { path: string; changes: { rowId: string | undefined; name: string; value: unknown }[] }[] = [],
): Promise<void> {
  const paths = Object.keys(changed)
  if (!paths.length && !arrayChanged.some((entry) => entry.changes.length)) return
  const slug = (subject.collection?.slug ?? subject.global?.slug) as string
  const base = sqliteTableName(req.payload.db, sqliteBaseName(slug))
  const locales = `${base}_locales`
  const versions = sqliteTableName(req.payload.db, `_${sqliteBaseName(slug)}_v`)
  const versionsLocales = `${versions}_locales`
  const checks: DiskCheck[] = [async (db) => {
    const tableExists = async (name: string) => Boolean(await db.get(`SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]))
    const useVersions = isDraft && await tableExists(versions) && await tableExists(versionsLocales)
    const targetTable = useVersions ? versionsLocales : locales
    if (!await tableExists(targetTable)) return null
    const columns = new Set((await db.all<{ name: string }>(`PRAGMA table_info(${quoteIdent(targetTable)})`)).map((c) => c.name))
    const parentId = subject.collection ? String(Number(id)) : `(SELECT id FROM ${quoteIdent(base)} LIMIT 1)`
    const versionParent = subject.collection ? `parent_id = ${parentId} AND ` : ''
    const versionRow = useVersions
      ? await db.get<{ id: number }>(`SELECT id FROM ${quoteIdent(versions)} WHERE ${versionParent}latest = 1 ORDER BY id DESC LIMIT 1`)
      : undefined
    if (useVersions && !versionRow) return `no latest version row on disk for ${slug}`
    const failures: string[] = []
    for (const path of paths) {
      const colBase = sqliteBaseName(path.replaceAll('.', '_'))
      const col = useVersions ? `version_${colBase}` : colBase
      if (!columns.has(col)) continue
      const row = useVersions
        ? await db.get<{ value: unknown }>(`SELECT ${quoteIdent(col)} AS value FROM ${quoteIdent(versionsLocales)} WHERE _parent_id = ? AND _locale = ?`, [versionRow!.id, language])
        : await db.get<{ value: unknown }>(`SELECT ${quoteIdent(col)} AS value FROM ${quoteIdent(locales)} WHERE _locale = ? AND _parent_id = ${parentId}`, [language])
      const actual = decodeDiskValue(row?.value ?? null, changed[path])
      if (!sameText(actual, changed[path])) failures.push(`${path} (${language}) did not match on disk`)
    }
    // Array rows: the texts live in the array row's own locales table, one row per array row.
    for (const entry of arrayChanged) {
      const table = `${base}_${sqliteBaseName(entry.path.split('.').at(-1) ?? entry.path)}_locales`
      if (!await tableExists(table)) { failures.push(`${entry.path} (${language}) table ${table} missing on disk`); continue }
      const rowTable = `${base}_${sqliteBaseName(entry.path.split('.').at(-1) ?? entry.path)}`
      for (const change of entry.changes) {
        const col = sqliteBaseName(change.name)
        const rowColumns = new Set((await db.all<{ name: string }>(`PRAGMA table_info(${quoteIdent(table)})`)).map((c) => c.name))
        if (!rowColumns.has(col)) continue
        const rowIdWhere = change.rowId !== undefined ? ` AND id = ?` : ''
        const row = await db.get<{ value: unknown }>(
          `SELECT ${quoteIdent(col)} AS value FROM ${quoteIdent(table)} WHERE _locale = ? AND _parent_id = (SELECT id FROM ${quoteIdent(rowTable)} WHERE _parent_id = ${parentId}${rowIdWhere} ORDER BY _order LIMIT 1)`,
          change.rowId !== undefined ? [language, change.rowId] : [language],
        )
        const actual = decodeDiskValue(row?.value ?? null, change.value)
        if (!sameText(actual, change.value)) failures.push(`${entry.path}.${change.rowId}.${change.name} (${language}) did not match on disk: expected ${JSON.stringify(change.value)}, found ${JSON.stringify(row?.value ?? null)}`)
      }
    }
    return failures.length ? failures.join('; ') : null
  }]
  await verifyOnDisk(`paired ${language} write of ${slug}${subject.collection ? `/${id}` : ''}`, checks, {
    dbPath: adapterDatabasePath(req.payload.db),
    logger: req.payload.logger,
    target: targetKey,
  })
}

// The answer carries the main-language text as saved, which the page sends back as the original of its next save.
// It is read from the record without a fallback: the answer of a publish is filled from the other language when the
// text is empty, and that text would then count as one someone else wrote.
export const savePairedLanguage = (mode: PairMode): CollectionAfterChangeHook & GlobalAfterChangeHook => async (args) => {
  const answer = await (savePairedText(mode) as (input: typeof args) => Promise<unknown>)(args) as Doc
  const { req } = args
  const paths = Object.keys((req.context.pairOriginals ?? {}) as Doc)
  const sharedPaths = Object.keys((req.context.pairSharedBaselines ?? {}) as Doc)
  if ((!paths.length && !sharedPaths.length) || req.locale === 'all' || req.context.isPairWrite) return answer
  const language = asLanguage(req.locale)
  const subject: Subject = { collection: 'collection' in args ? args.collection : null, global: 'global' in args ? args.global : null }
  let saved: Doc
  try {
    saved = await readLanguage(req, subject, args.doc.id, language, true)
  } catch (error) {
    const targetKey = subject.collection
      ? writeTargetKey({ collection: subject.collection.slug as CollectionSlug, id: args.doc.id as number })
      : writeTargetKey({ global: subject.global?.slug as GlobalSlug })
    if (isDatabaseOrUnknownError(error)) {
      await evictSqliteClient(req.payload, 'paired_refresh_failure', targetKey).catch(() => undefined)
    }
    releaseWriteLock(req)
    throw error
  }
  const withOriginals = paths.reduce<Doc>((result, path) => {
    const parts = path.split('.')
    const text = readPath(saved, `${path}.${language}`) ?? null
    return writePath(writePath(result, path, text), [...parts.slice(0, -1), originalName(parts.at(-1) ?? '')].join('.'), text)
  }, answer)
  // Refresh only the virtual _sbase_* baselines so consecutive saves stay in sync without
  // overwriting any higher-depth populated fields on args.doc with depth: 0 IDs.
  return sharedPaths.reduce<Doc>((result, path) => {
    const parts = path.split('.')
    const baseline = plainValue(readPath(saved, path))
    return writePath(result, [...parts.slice(0, -1), sharedBaselineName(parts.at(-1) ?? '')].join('.'), baseline)
  }, withOriginals)
}

// Payload replaces the file of a record before the collection's own checks run, so a save that is refused there leaves
// the record without its file. The same checks run once more before that, for a signed-in update of a record that exists.
// What Payload would answer for anyone else, or for a missing record, is left to Payload.
export const refusePairedSaveBeforeUpload = (mode: PairMode): CollectionBeforeOperationHook => async ({ args, collection, operation, req }) => {
  const rawId = (args as { id?: unknown }).id
  const isUpdate = operation === 'update' || operation === 'updateByID'
  // One file cannot stand for several images. The admin never sends this; a direct call could.
  if (isUpdate && (rawId === undefined || rawId === null) && req.file) {
    throw new APIError(adminMessage(req.i18n.language, 'A file can be replaced for one image at a time.', '一次只能更换一张图片的文件。'), 400)
  }
  // An ID that is no number is answered by Payload, as it always was.
  const id = typeof rawId === 'number' ? rawId : typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : undefined
  if (!isUpdate || id === undefined || !Number.isSafeInteger(id) || !req.user) return args
  const exists = await req.payload.db.findOne({ collection: collection.slug as CollectionSlug, where: { id: { equals: id } }, req })
  if (!exists) return args
  const data = ((args as { data?: Doc }).data ?? {}) as Doc
  const change = { data, req, collection, originalDoc: { id }, operation: 'update', context: req.context } as never
  // What the save will hold, after the Chinese text a page did not change is kept as saved.
  const kept = await refusePairedPublication(mode)(change) as Doc
  await checkPairedLanguage(mode)(change)
  await refuseClearedRequiredText(collection.fields, kept, req, { collection, id })
  return args
}

// The languages a save for every language at once concerns: those the record already has a text in, and those the
// request names in any text of its own.
function languagesOfSave(fields: Field[], saved: Doc, data: Doc): Language[] {
  return (['en', 'zh'] as const).filter((language) => localizedPaths(fields).some((path) => {
    const sent = readPath(data, path)
    return !isBlank(readPath(saved, `${path}.${language}`)) || (typeof sent === 'object' && sent !== null && language in sent)
  }))
}

// What the request holds for a text in one language, `undefined` when it leaves it out. For every language at once
// the text is an object with a language for each key.
function sentIn(data: Doc, path: string, language: Language, isAll: boolean): unknown {
  const sent = readPath(data, path)
  if (!isAll) return sent
  if (sent === null) return null
  return typeof sent === 'object' && sent !== undefined && language in (sent as object) ? (sent as Doc)[language] : undefined
}

// A required text that would be empty after the save fails Payload's own validation, which comes after the file is
// replaced. A text the request leaves out is the saved one, in the language the request saves.
async function refuseClearedRequiredText(fields: Field[], data: Doc, req: PayloadRequest, subject: { collection: Subject['collection']; id: unknown }): Promise<void> {
  const isAll = req.locale === 'all'
  const saved = await readLanguage(req, { collection: subject.collection, global: null }, subject.id, asLanguage(req.locale), true)
  const languages = isAll ? languagesOfSave(fields, saved, data) : [asLanguage(req.locale)]
  const errors = languages.flatMap((language) => pairedPaths(fields).flatMap((path) => {
    const sent = sentIn(data, path, language, isAll)
    const value = sent === undefined ? readPath(saved, `${path}.${language}`) : sent
    const field = findField(fields, path.split('.')) as (Field & { required?: boolean }) | undefined
    return field?.required && isBlank(value)
      ? [{ path, label: pairLabel(fields, path, req.i18n.language, language), message: req.t('validation:required') }]
      : []
  }))
  if (errors.length) throw new ValidationError({ errors }, req.t)
}
