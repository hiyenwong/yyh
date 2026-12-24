import type {
  CollectionAfterChangeHook, CollectionBeforeChangeHook, CollectionBeforeOperationHook, CollectionBeforeValidateHook, CollectionSlug, Field, FieldHook, PayloadRequest,
} from 'payload'
import { APIError, isolateObjectProperty, NotFound } from 'payload'
import { adminMessage } from '../i18n/admin'
import { asLanguage, otherLanguage, readPath, sameValue, type Language } from '../lib/content/languages'
import { normalizeSlug } from '../lib/content/slug'
import { findSavedLocales, nestedRequest } from './publishing'

// The edit page shows Chinese and English side by side. Payload's form holds one language, so the
// form carries the Chinese text in the field itself and the English text in a copy of it that is
// never stored. The hooks below read that copy from, and save it to, the English text of the same
// record. Nothing about how the text is stored changes.
const prefix = '_other_'
const textTypes = new Set(['text', 'textarea', 'richText'])

export const pairName = (name: string): string => `${prefix}${name}`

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

const loadOther = (name: string): FieldHook => async ({ collection, data, findMany, req }) => {
  if (!req.user || findMany || req.locale === 'all' || !collection || data?.id === undefined || req.context.isPairRead) return null
  const language = otherLanguage(asLanguage(req.locale))
  const key = `${collection.slug}:${data.id}:${language}`
  const cache = (req.context.pairCache ??= {}) as Record<string, Promise<Doc>>
  // The record can already be gone, as when the answer to deleting it is read.
  cache[key] ??= req.payload.findByID({
    collection: collection.slug as CollectionSlug, id: data.id, locale: language, fallbackLocale: false, draft: true, depth: 0,
    overrideAccess: true, req: nestedPairRequest(req, { isPairRead: true }),
  }).catch((error: unknown) => {
    if (error instanceof NotFound) return {}
    throw error
  }) as Promise<Doc>
  return (await cache[key])[name] ?? null
}

// Replaces each localized text field by a pair: the field in Chinese and a copy for English next to it.
export function languagePairs(fields: Field[]): Field[] {
  return fields.flatMap((field): Field[] => {
    if (!isPaired(field)) return [field]
    const left = { ...field, label: suffixed(field.label as Label, field.name, 'Chinese', '中文') } as Field
    const right = {
      ...field, name: pairName(field.name), label: suffixed(field.label as Label, field.name, 'English', '英文'),
      localized: false, required: false, virtual: true, unique: false, index: false, validate: undefined, defaultValue: undefined,
      hooks: { afterRead: [loadOther(field.name)] },
      admin: { ...field.admin, description: undefined, width: '50%', hidden: false, readOnly: false, disableListColumn: true, disableListFilter: true },
    } as Field
    return [{
      type: 'row', admin: { className: field.type === 'richText' ? 'language-pair language-pair--rich' : 'language-pair' },
      fields: [{ ...left, admin: { ...left.admin, width: '50%' } } as Field, right],
    }]
  })
}

function submittedPair(data: Doc): Doc {
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => key.startsWith(prefix) && value !== undefined)
    .map(([key, value]) => [key.slice(prefix.length), value]))
}

const sentPair = (req: PayloadRequest): Doc => (req.context.pairSubmitted ?? {}) as Doc

// Remembers what the form sent. Later hooks also see the saved text, which Payload merges in.
export const rememberPair: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'create' || operation === 'update') req.context.pairSubmitted = submittedPair((args as { data?: Doc }).data ?? {})
  return args
}

// The address is made from the English title, which can become one. A Chinese title cannot.
export const setPairedSlug: CollectionBeforeValidateHook = ({ data, operation, req }) => {
  if (operation !== 'create' || !data || data.slug) return data
  const english = asLanguage(req.locale) === 'en' ? data.title : data[pairName('title')]
  const slug = typeof english === 'string' ? normalizeSlug(english) : ''
  return slug ? { ...data, slug } : data
}

type Options = { canPublishTogether: boolean }

// A save may hold the other language only while both stay drafts, or when the record has a single
// status. Otherwise the other language would be published without being chosen.
export const refusePairedPublication = ({ canPublishTogether }: Options): CollectionBeforeChangeHook => ({ data, req }) => {
  if (!Object.keys(sentPair(req)).length) return data
  if (req.locale === 'all') throw new APIError('Save one language with the other in otherLanguage fields, not locale=all.', 400)
  if (!canPublishTogether && data._status === 'published') {
    throw new APIError(adminMessage(req.i18n.language,
      'Save the draft of both languages first, then publish the languages one by one.',
      '请先保存两种语言的草稿，再逐一发布语言。'), 400)
  }
  return data
}

// A nested request has a context of its own, so what it sets does not leak into the save or read in progress.
function nestedPairRequest(req: PayloadRequest, context: Record<string, unknown>): PayloadRequest {
  const nested = isolateObjectProperty(nestedRequest(req), ['context'])
  nested.context = context
  return nested
}

export const savePairedLanguage = ({ canPublishTogether }: Options): CollectionAfterChangeHook => async ({ collection, data, doc, req }) => {
  const submitted = sentPair(req)
  if (!Object.keys(submitted).length || req.context.isPairWrite) return doc
  const slug = collection.slug as CollectionSlug
  const language: Language = otherLanguage(asLanguage(req.locale))
  const isPublishing = canPublishTogether && data._status === 'published'
  const saved = await findSavedLocales(req, slug, doc.id) as unknown as Doc
  const changed = Object.fromEntries(Object.entries(submitted)
    .filter(([name, value]) => isPublishing || !sameValue(readPath(saved, `${name}.${language}`), value)))
  if (Object.keys(changed).length) {
    await req.payload.update({
      collection: slug, id: doc.id, locale: language, draft: !isPublishing, depth: 0, fallbackLocale: false, req: nestedPairRequest(req, { isPairWrite: true }),
      data: { ...changed, ...(isPublishing && { _status: 'published' }) },
    })
  }
  return { ...doc, ...Object.fromEntries(Object.entries(submitted).map(([name, value]) => [pairName(name), value ?? null])) }
}
