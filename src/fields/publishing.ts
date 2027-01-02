import type { Access, CollectionBeforeValidateHook, CollectionSlug, Field, PayloadRequest, SanitizedCollectionConfig, TextFieldSingleValidation, Where } from 'payload'
import { isolateObjectProperty, ValidationError } from 'payload'
import { adminLabel, adminMessage } from '../i18n/admin'
import { addressErrors, addressLabel, characterHint } from '../lib/content/address-text'
import { asLanguage, publishedOnce } from '../lib/content/languages'
import { isValidSlug, resolveSlug, type SlugResult, type TakenSlugs } from '../lib/content/slug'
import { canManage } from '../access/collections'
import { pairName } from './pair-name'

export const readPublished = (key: string): Access => ({ req }) => canManage(req.user, key) ? true : { _status: { equals: 'published' } }

export const slugDescription = characterHint

// An empty address passes: setSlug has filled it by the time the server validates, and a new
// form must be saveable without one.
export const validateSlug: TextFieldSingleValidation = (value, { req }) =>
  !value || isValidSlug(value) || req.t('validation:invalidInput')

export const slugField: Field = {
  name: 'slug', label: addressLabel, type: 'text', unique: true, index: true, required: true,
  validate: validateSlug,
  admin: { description: slugDescription, components: { Field: '/components/admin/SlugField#SlugField' } },
}

export const editorialFields: Field[] = [
  { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true, required: true },
  slugField,
  { name: 'summary', label: adminLabel('Summary', '摘要'), type: 'textarea', localized: true },
  { name: 'body', label: adminLabel('Body', '正文'), type: 'richText', localized: true },
]

export function failField(
  req: PayloadRequest,
  path: string,
  message: string,
  label?: string | Record<string, string>,
): never {
  throw new ValidationError({
    errors: [{ path, message, ...(label !== undefined && { label }) }],
    req,
  }, req.t)
}

// A nested query sets the locale and depth on the request it receives, and related records
// are loaded through a loader tied to that request. Sharing any of them with the save in
// progress would store the submitted text in the wrong language or drop it. Upload state
// (file, payloadUploadSizes, query.uploadEdits) belongs strictly to the outer operation:
// leaking it into a nested write would re-process image edits or clear the outer req.file.
export function nestedRequest(req: PayloadRequest): PayloadRequest {
  const nested = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'payloadDataLoader', 'query', 'file', 'payloadUploadSizes'])
  Reflect.deleteProperty(nested, 'payloadDataLoader')
  Reflect.deleteProperty(nested, 'file')
  Reflect.deleteProperty(nested, 'payloadUploadSizes')
  const query = { ...req.query }
  delete query.uploadEdits
  // Asks for a new address of the outer record only, see setSlug.
  delete query.regenerateSlug
  nested.query = query
  return nested
}

export function findSavedLocales(req: PayloadRequest, collection: CollectionSlug, id: number | string) {
  return req.payload.findByID({
    collection, id, locale: 'all', fallbackLocale: false, draft: true, depth: 0, req: nestedRequest(req),
  })
}

// The record as the public table holds it, in every language.
export function findLive(req: PayloadRequest, collection: CollectionSlug, id: number | string): Promise<Record<string, unknown>> {
  return req.payload.findByID({
    collection, id, locale: 'all', fallbackLocale: false, draft: false, depth: 0, overrideAccess: true, req: nestedRequest(req),
  }) as unknown as Promise<Record<string, unknown>>
}

// HIY-67: the server side of the address rules in lib/content/slug.ts (DC-003, DC-013).

type Doc = Record<string, unknown>
export type SlugError = Extract<SlugResult, { ok: false }>['error'] | 'fixedGenre'

export function refuseSlug(req: PayloadRequest, error: SlugError): never {
  const { en, zh } = addressErrors[error]
  failField(req, 'slug', adminMessage(req.i18n.language, en, zh), addressLabel)
}

// The date whose year addresses a record without a Latin title. Taxonomy terms have none.
const yearFields: Partial<Record<string, string>> = {
  artworks: 'dateValue', biographyEvents: 'dateValue', exhibitions: 'startDate', articles: 'publishedAt', publications: 'publishedAt',
}

// The addresses of every other record, of the same kind for taxonomy terms. A draft save writes
// only to the versions table, so the latest version of each record counts too.
export async function takenSlugs(req: PayloadRequest, collection: SanitizedCollectionConfig, id?: number | string, kind?: unknown): Promise<TakenSlugs> {
  const slug = collection.slug as CollectionSlug
  const main: Where[] = [
    ...(kind ? [{ kind: { equals: kind } }] : []),
    ...(id === undefined ? [] : [{ id: { not_equals: id } }]),
  ]
  const { docs } = await req.payload.db.find<Doc & { id: number }>({ collection: slug, req, pagination: false, select: { slug: true }, where: main.length ? { and: main } : {} })
  const drafts = collection.versions?.drafts
    ? (await req.payload.db.findVersions<Doc>({
        collection: slug, req, pagination: false, select: { version: { slug: true } },
        where: { and: [{ latest: { equals: true } }, ...(id === undefined ? [] : [{ parent: { not_equals: id } }])] },
      })).docs.map(({ version }) => version.slug)
    : []
  const strings = (values: unknown[]) => values.filter((value): value is string => typeof value === 'string')
  return { main: strings(docs.map((doc) => doc.slug)), latestDrafts: strings(drafts) }
}

const text = (value: unknown) => typeof value === 'string' ? value : undefined

// A bulk update writes its records side by side in one request, so none of them finds the
// others' new addresses in the database. Each one notes what it took.
function claimsFor(req: PayloadRequest, scope: string): Map<string, number | string> {
  const claims = (req.context.claimedSlugs ??= new Map()) as Map<string, Map<string, number | string>>
  const claimed = claims.get(scope) ?? new Map<string, number | string>()
  claims.set(scope, claimed)
  return claimed
}

// The titles a request holds: one language in the field itself, the other in its pair copy.
function sentTitles(data: Doc, field: string, req: PayloadRequest) {
  const own = data[field]
  if (String(req.locale) === 'all') {
    const both = (own ?? {}) as Doc
    return { titleEn: text(both.en), titleZh: text(both.zh) }
  }
  const other = data[pairName(field)]
  return asLanguage(req.locale) === 'en' ? { titleEn: text(own), titleZh: text(other) } : { titleEn: text(other), titleZh: text(own) }
}

// Generates the address of a new record, and judges every change of it. What the lock and the
// year depend on (the address, the kind, the creation time, the publication) is read from the
// database, never from the request. "?regenerateSlug=true" on an update asks for a new address
// from the present title and date.
export const setSlug: CollectionBeforeValidateHook = async ({ collection, data: sentData, operation, originalDoc, req }) => {
  if (!sentData) return sentData
  const isTerm = collection.slug === 'taxonomyTerms'
  // A term's creation time chooses the year of its address, so a request cannot set it.
  const data: Doc = isTerm ? Object.fromEntries(Object.entries(sentData).filter(([key]) => key !== 'createdAt')) : sentData
  const stored: Doc = operation === 'update' && originalDoc ? originalDoc : {}
  const id = stored.id as number | undefined
  const current = text(stored.slug)
  const regenerate = id !== undefined && req.query?.regenerateSlug === 'true'
  const kind = isTerm ? data.kind ?? stored.kind : undefined
  // A term moved to another kind has to be free among the terms of that kind.
  const isNewKind = isTerm && id !== undefined && kind !== stored.kind
  const manual: unknown = data.slug
  if (current && !regenerate && !isNewKind && (manual === undefined || manual === current)) return data
  if (manual !== undefined && manual !== null && typeof manual !== 'string') refuseSlug(req, 'invalid')

  const titleField = isTerm ? 'name' : 'title'
  // A new address for an existing record is made from its saved texts, with what this request changes.
  const saved = id !== undefined && (regenerate || !current)
    ? await findSavedLocales(req, collection.slug as CollectionSlug, id) as unknown as Doc : undefined
  const savedTitle = (saved?.[titleField] ?? {}) as Doc
  const sent = sentTitles(data, titleField, req)
  const dateField = yearFields[collection.slug]
  const found = await takenSlugs(req, collection, id, kind)
  const published = Boolean(current && id !== undefined && collection.versions?.drafts)
    && publishedOnce(await findLive(req, collection.slug as CollectionSlug, id!)).length > 0

  // From here to the claim nothing waits, so no other record of this request gets in between.
  const claims = claimsFor(req, `${collection.slug} ${String(kind ?? '')}`)
  const claimed = [...claims].filter(([, owner]) => owner !== id).map(([slug]) => slug)
  const taken = { main: [...found.main, ...claimed], latestDrafts: found.latestDrafts }
  const result = resolveSlug({
    manual: text(manual), current, published, regenerate, taken, collection: collection.slug,
    titleEn: sent.titleEn ?? text(savedTitle.en), titleZh: sent.titleZh ?? text(savedTitle.zh),
    // A date this request clears is gone; only one it leaves out is read from the record.
    date: dateField ? (data[dateField] === undefined ? saved?.[dateField] : data[dateField]) as string | undefined : undefined,
    termKind: text(id === undefined ? data.kind : stored.kind), createdAt: text(stored.createdAt),
  })
  if (!result.ok) refuseSlug(req, result.error === 'locked' && !published ? 'fixedGenre' : result.error)
  if (isNewKind && [...taken.main].includes(result.slug)) refuseSlug(req, 'taken')
  if (id !== undefined) claims.set(result.slug, id)
  return { ...data, slug: result.slug }
}
