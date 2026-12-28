import type {
  Access, CollectionAfterChangeHook, CollectionAfterDeleteHook, CollectionBeforeChangeHook, CollectionBeforeOperationHook,
  CollectionBeforeReadHook, CollectionBeforeValidateHook, CollectionSlug, Endpoint, Field, PayloadRequest, SanitizedCollectionConfig, Where,
} from 'payload'
import { APIError, Forbidden, isolateObjectProperty, NotFound } from 'payload'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import {
  asLanguage, isBlank, labelWithGroup, languages, otherLanguage, publishedLanguages, readPath, sameValue, sharedFields, textPaths, writePath,
  type Language, type LanguageStatus,
} from '../lib/content/languages'
import { failField, findSavedLocales, nestedRequest } from './publishing'

type Doc = Record<string, unknown>
type Change = { live: Doc; draft?: Doc }
type Publication = { isDraft: boolean; hasStatus: boolean; publishAll: boolean; unpublishAll: boolean; changes: Map<number | string, Change> }

function publicationOf(req: PayloadRequest): Publication | undefined {
  return req.context.publication as Publication | undefined
}

// The list's bulk take-down selects entries whose status in its own language is not a draft. An entry public in the
// other language only has to be selected too, so that condition becomes "public in either language".
const publishedInEither = (): Where => ({ or: languages.map((language) => ({ [`_status.${language}`]: { equals: 'published' } })) })
const isNotDraft = (value: unknown) => {
  const status = value as Record<string, unknown> | undefined
  return typeof status === 'object' && status !== null && Object.keys(status).length === 1 && status.not_equals === 'draft'
}
// A status filter the editor set in the list means "published in the language of the list"; an empty status does not count.
function listStatusFilter(where: unknown, language: Language): unknown {
  if (Array.isArray(where)) return where.map((item) => listStatusFilter(item, language))
  if (typeof where !== 'object' || where === null) return where
  return Object.fromEntries(Object.entries(where as Record<string, unknown>).flatMap(([key, value]) =>
    key === '_status' && isNotDraft(value) ? [[`_status.${language}`, { equals: 'published' }]] : [[key, listStatusFilter(value, language)]]))
}
// Only the condition the take-down button adds itself is widened: the first item of the outer "and", or the
// top-level status when it stands alone. Whatever the editor filtered by is left to mean what the list showed.
function widenStatusCondition(where: unknown, language: Language): unknown {
  if (typeof where !== 'object' || where === null || Array.isArray(where)) return where
  const node = where as Record<string, unknown>
  const { and, ...rest } = node
  if (Array.isArray(and) && and.length && typeof and[0] === 'object' && and[0] !== null && Object.keys(and[0]).length === 1 && isNotDraft((and[0] as Record<string, unknown>)._status)) {
    return { ...(listStatusFilter(rest, language) as object), and: [publishedInEither(), ...and.slice(1).map((item) => listStatusFilter(item, language))] }
  }
  if (isNotDraft(node._status)) {
    const { _status, ...others } = node
    void _status
    const kept = listStatusFilter(others, language) as Record<string, unknown>
    return Object.keys(kept).length ? { and: [kept, publishedInEither()] } : publishedInEither()
  }
  return listStatusFilter(where, language)
}

// Hooks do not receive these options, but which languages a save publishes depends on them.
export const rememberPublication: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'restoreVersion') {
    throw new APIError('Restore versions of this collection through /api/<collection>/versions/:id.', 400)
  }
  if (operation !== 'create' && operation !== 'update') return args
  const isDraft = Boolean(readPath(args, 'draft'))
  // The list's bulk take-down names one language and no ID. The list has no language to choose from, so it means both.
  const isBulkTakeDown = operation === 'update' && !isDraft && readPath(args, 'id') === undefined && readPath(args, 'data._status') === 'draft'
  const publication: Publication = {
    isDraft, hasStatus: readPath(args, 'data._status') !== undefined,
    // Payload ignores this option for drafts.
    publishAll: !isDraft && Boolean(readPath(args, 'publishAllLocales')),
    unpublishAll: isBulkTakeDown || Boolean(readPath(args, 'unpublishAllLocales')), changes: new Map(),
  }
  req.context.publication = publication
  // "Copy to locale" saves a draft but copies the status as well, which would publish the copy.
  // Bulk publishing also sends both, without an ID, and does mean to publish.
  const isCopy = operation === 'update' && isDraft && readPath(args, 'id') !== undefined && readPath(args, 'data._status') === 'published'
  if (isBulkTakeDown) return { ...args, unpublishAllLocales: true, where: widenStatusCondition(readPath(args, 'where'), asLanguage(readPath(args, 'locale') ?? req.locale)) }
  return isCopy ? { ...args, data: { ...readPath(args, 'data') as Doc, _status: 'draft' } } : args
}

export function publishingLanguages(req: PayloadRequest, status: unknown): Language[] {
  if (typeof status !== 'string') return publishedLanguages(status)
  if (status !== 'published') return []
  return publicationOf(req)?.publishAll || req.locale === 'all' ? [...languages] : [asLanguage(req.locale)]
}

// "alternative" is a field that can be filled in instead.
export type Requirement = { path: string; label: { en: string; zh: string }; alternative?: string }

function missingFrom(required: Requirement[], valueAt: (path: string) => unknown): Requirement[] {
  return required.filter(({ path, alternative }) => isBlank(valueAt(path)) && (!alternative || isBlank(valueAt(alternative))))
}

// Checks the text saved for each language itself, never a value borrowed from the other one.
export function requireForPublication(required: Requirement[]): CollectionBeforeChangeHook {
  return async ({ collection, data, originalDoc, req }) => {
    const publishing = publishingLanguages(req, data._status)
    if (!publishing.length) return data
    // Payload passes an empty original when a record is created.
    const saved = originalDoc?.id !== undefined ? await findSavedLocales(req, collection.slug as CollectionSlug, originalDoc.id) : undefined
    const texts = textPaths(collection.fields)
    for (const language of publishing) {
      const [missing] = missingFrom(required, (path) => {
        const submitted = readPath(data, path)
        if (!texts.includes(path)) return submitted === undefined ? readPath(originalDoc, path) : submitted
        const own = req.locale === 'all' ? readPath(submitted, language) : asLanguage(req.locale) === language ? submitted : undefined
        return own === undefined ? readPath(saved, `${path}.${language}`) : own
      })
      if (!missing) continue
      const { path, label } = missing
      failField(req, path, texts.includes(path)
        ? adminMessage(req.i18n.language, `Fill in the ${language === 'zh' ? 'Chinese' : 'English'} ${label.en} before publishing.`, `发布前请填写${language === 'zh' ? '中文' : '英文'}${label.zh}。`)
        : adminMessage(req.i18n.language, `Add the ${label.en} before publishing.`, `发布前请添加${label.zh}。`))
    }
    return data
  }
}

// Visitors may only receive the languages that are published. Text in the other language is
// removed here, before Payload could use it to fill an empty field.
export const hideUnpublishedLanguages: CollectionBeforeReadHook = ({ collection, doc, overrideAccess, req }) => {
  if (overrideAccess || req.user) return doc
  const requested = req.locale === 'all' ? languages : [asLanguage(req.locale)]
  const visible = publishedLanguages(doc._status).filter((language) => requested.includes(language))
  return ['_status', ...textPaths(collection.fields)].reduce<Doc>((result, path) => {
    const value = readPath(result, path)
    if (typeof value !== 'object' || value === null) return result
    return writePath(result, path, Object.fromEntries(visible.map((language) => [language, Reflect.get(value, language)])))
  }, doc)
}

// A request for every language at once could be filtered by the text of an unpublished one,
// so visitors only find works that are published in both.
const onlyPublished: Where = { _status: { equals: 'published' } }

export const readPublishedLanguage: Access = ({ req }) => {
  if (req.user) return true
  if (req.locale !== 'all') return onlyPublished
  const inBoth: Where = { and: languages.map((language) => ({ [`_status.${language}`]: { equals: 'published' } })) }
  return inBoth
}

export const baseLocaleField: Field = {
  name: 'baseLocale', label: adminLabel('Original Language', '原文语言'), type: 'select',
  options: [adminOption('zh', 'Chinese', '中文'), adminOption('en', 'English', '英文')],
  admin: {
    position: 'sidebar',
    description: adminLabel(
      'When published text in this language changes, the published translation is marked for review.',
      '这种语言的文字改动发布后，已公开的译文会标为“待复核”。',
    ),
  },
}

// Payload gives a duplicate the status of the original in every language but the current one.
export const statusField: Field = {
  name: '_status', type: 'select', options: [adminOption('draft', 'Draft', '草稿'), adminOption('published', 'Published', '已发布')],
  hooks: { beforeDuplicate: [() => 'draft'] },
}

// The languages in which visitors have ever seen this record. Versions cannot tell, because old
// ones are deleted. Only the hooks below write it.
export const publishedOnceField: Field = {
  name: 'publishedOnce', type: 'text', admin: { hidden: true },
  access: { create: () => false, read: ({ req }) => Boolean(req.user), update: () => false },
}

function publishedOnce(live: Doc, publishing: Language[] = []): Language[] {
  const recorded = String(live.publishedOnce ?? '').split(',')
  const published = [...publishedLanguages(live._status), ...publishing]
  return languages.filter((language) => recorded.includes(language) || published.includes(language))
}

export const setBaseLocale: CollectionBeforeValidateHook = ({ data, operation, req }) =>
  operation === 'create' && data && !data.baseLocale ? { ...data, baseLocale: asLanguage(req.locale) } : data

function findLive(req: PayloadRequest, collection: CollectionSlug, id: number | string): Promise<Doc> {
  return req.payload.findByID({
    collection, id, locale: 'all', fallbackLocale: false, draft: false, depth: 0, overrideAccess: true, req: nestedRequest(req),
  }) as unknown as Promise<Doc>
}

function allPaths(collection: SanitizedCollectionConfig): string[] {
  return [
    ...sharedFields(collection.fields).map(({ path }) => path),
    ...textPaths(collection.fields).flatMap((path) => languages.map((language) => `${path}.${language}`)),
  ]
}

// The latest draft in every language, with the values submitted in this request.
async function draftWith(req: PayloadRequest, collection: SanitizedCollectionConfig, data: Doc, original: Doc): Promise<Doc> {
  const latest = await findSavedLocales(req, collection.slug as CollectionSlug, original.id as number) as unknown as Doc
  const texts = textPaths(collection.fields)
  return [...sharedFields(collection.fields).map(({ path }) => path), ...texts].reduce((result, path) => {
    const value = readPath(data, path)
    if (value === undefined || sameValue(value, readPath(original, path))) return result
    return writePath(result, texts.includes(path) ? `${path}.${asLanguage(req.locale)}` : path, value)
  }, latest)
}

// Such a request may name only one language, and Payload fills in the other from its draft.
function refuseBothLanguages(req: PayloadRequest): never {
  throw new APIError(adminMessage(req.i18n.language,
    'Publish or take down with locale=en or locale=zh, or add publishAllLocales or unpublishAllLocales. locale=all can only save drafts.',
    '发布或撤回时请指明一种语言；同时提交两种语言只能保存草稿。'), 400)
}

// Taking down one language would save the draft of the shared fields to the public record, where
// the other language shows them. They stay as they were. The draft itself is kept below.
export const prepareLanguageChange: CollectionBeforeChangeHook = async ({ collection, data, operation, originalDoc, req }) => {
  const publication = publicationOf(req)
  const publishing = publishingLanguages(req, data._status)
  if (operation === 'create') {
    // Payload would answer that the record was created, but keep both languages as drafts.
    if (req.locale === 'all' && data._status === 'published' && !publication?.publishAll) refuseBothLanguages(req)
    return { ...data, publishedOnce: publishing.join(',') || null }
  }
  if (!publication || (publication.isDraft && !publishing.length)) return data
  if (req.locale === 'all') refuseBothLanguages(req)
  const live = await findLive(req, collection.slug, originalDoc.id)
  const published = publishedLanguages(live._status)
  // The omitted status comes from the latest draft, so saving would take the page offline.
  if (!publication.hasStatus && !publication.unpublishAll && !publishing.length && published.includes(asLanguage(req.locale))) {
    throw new APIError(adminMessage(req.i18n.language,
      'Send _status or draft=true: this language is public and has unpublished changes.',
      '这种语言已公开，并且有未发布的改动，请注明是保存草稿还是发布。'), 400)
  }
  publication.changes.set(originalDoc.id, { live, draft: publication.isDraft ? undefined : await draftWith(req, collection, data, originalDoc) })
  const next: Doc = { ...data, publishedOnce: publishedOnce(live, publishing).join(',') || null }
  const removed = publication.unpublishAll ? languages : [asLanguage(req.locale)]
  if (publishing.length || !published.some((language) => !removed.includes(language))) return next
  const shared = sharedFields(collection.fields)
  const hasSeo = shared.some(({ path }) => path.startsWith('seo.'))
  return shared.reduce<Doc>((result, { path }) => writePath(result, path, readPath(live, path) ?? null), {
    ...next, ...(hasSeo && { seo: { ...originalDoc.seo, ...data.seo } }),
  })
}

// Payload bases a bulk change on the public record, which would drop newer drafts.
async function keepDraft(req: PayloadRequest, collection: SanitizedCollectionConfig, id: number, draft: Doc): Promise<void> {
  const slug = collection.slug as CollectionSlug
  const saved = await findSavedLocales(req, slug, id)
  if (allPaths(collection).every((path) => sameValue(readPath(saved, path), readPath(draft, path)))) return
  const nested = isolateObjectProperty(nestedRequest(req), ['context'])
  nested.context = {}
  nested.locale = 'all'
  const data = allPaths(collection).reduce<Doc>((result, path) => writePath(result, path, readPath(draft, path) ?? null), {})
  await req.payload.update({ collection: slug, id, draft: true, depth: 0, req: nested, data: { ...data, _status: 'draft' } })
}

function reviewKey(collection: string, id: number | string): string {
  return `${collection}:${id}`
}

async function clearReview(req: PayloadRequest, collection: string, id: number | string): Promise<void> {
  await req.payload.delete({
    collection: 'translationReviews', where: { entry: { equals: reviewKey(collection, id) } }, req: nestedRequest(req),
  })
}

async function isAwaitingReview(req: PayloadRequest, collection: string, id: number | string): Promise<boolean> {
  const { totalDocs } = await req.payload.count({
    collection: 'translationReviews', where: { entry: { equals: reviewKey(collection, id) } }, req: nestedRequest(req),
  })
  return totalDocs > 0
}

// A publication or take-down writes the record again after the main save, so the answer would carry an
// older time than the draft has. A page that records the time of its own request needs the later one.
export const finishLanguageChange: CollectionAfterChangeHook = async (args) => {
  const isPublicationChange = args.operation === 'update' && Boolean(publicationOf(args.req)?.changes.has(args.doc.id))
  const doc = await finishChange(args)
  if (!isPublicationChange) return doc
  const latest = await findSavedLocales(args.req, args.collection.slug as CollectionSlug, args.doc.id)
  const updatedAt = readPath(latest, 'updatedAt')
  return typeof updatedAt === 'string' ? { ...doc, updatedAt } : doc
}

const finishChange: CollectionAfterChangeHook = async ({ collection, data, doc, operation, req }) => {
  const change = operation === 'update' ? publicationOf(req)?.changes.get(doc.id) : undefined
  if (!change) return doc
  publicationOf(req)?.changes.delete(doc.id)
  if (change.draft) await keepDraft(req, collection, doc.id, change.draft)
  // Read again because the response may leave out fields.
  const now = await findLive(req, collection.slug, doc.id)
  const base = asLanguage(now.baseLocale)
  const translation = otherLanguage(base)
  if (publishingLanguages(req, data._status).includes(translation)) {
    await clearReview(req, collection.slug, doc.id)
    return doc
  }
  if (!publishedLanguages(now._status).includes(translation) || !publishedOnce(change.live).includes(base)) return doc
  // Taking down the original also saves its draft text, so this compares after every public save.
  const hasNewText = textPaths(collection.fields)
    .some((path) => !sameValue(readPath(change.live, `${path}.${base}`), readPath(now, `${path}.${base}`)))
  if (hasNewText && !await isAwaitingReview(req, collection.slug, doc.id)) {
    await req.payload.create({
      collection: 'translationReviews', data: { entry: reviewKey(collection.slug, doc.id) }, req: nestedRequest(req),
    })
  }
  return doc
}

export const forgetReview: CollectionAfterDeleteHook = async ({ collection, id, req }) => {
  await clearReview(req, collection.slug, id)
}

// The address is fixed once visitors may have seen it in any language.
export const lockPublishedSlug: CollectionBeforeChangeHook = async ({ collection, data, operation, originalDoc, req }) => {
  if (operation !== 'update' || data.slug === undefined || data.slug === originalDoc.slug) return data
  const live = await findLive(req, collection.slug, originalDoc.id)
  if (publishedOnce(live).length) {
    failField(req, 'slug', adminMessage(req.i18n.language,
      'The address cannot change after the first publication.', '内容发布过后，网址标识不能再修改。'))
  }
  return data
}

async function idFrom(req: PayloadRequest): Promise<number> {
  if (!req.user) throw new Forbidden(req.t)
  const id = Number(req.routeParams?.id)
  if (!Number.isSafeInteger(id)) throw new NotFound(req.t)
  return id
}

async function readLanguageStatus(req: PayloadRequest, collection: CollectionSlug, required: Requirement[], id: number): Promise<LanguageStatus> {
  const { fields } = req.payload.collections[collection].config
  const [live, latest, needsReview] = await Promise.all([
    findLive(req, collection, id), findSavedLocales(req, collection, id), isAwaitingReview(req, collection, id),
  ])
  const texts = textPaths(fields)
  const published = publishedLanguages(live._status)
  const baseLocale = asLanguage(readPath(latest, 'baseLocale'))
  const hasSharedChanges = sharedFields(fields).some(({ path }) => !sameValue(readPath(live, path), readPath(latest, path)))
  const describe = (language: Language) => ({
    isPublished: published.includes(language),
    hasChanges: (published.includes(language) && hasSharedChanges) || texts.some((path) => !sameValue(readPath(live, `${path}.${language}`), readPath(latest, `${path}.${language}`))),
    missing: missingFrom(required, (path) => readPath(latest, texts.includes(path) ? `${path}.${language}` : path)),
  })
  const sharedChanges = published.length
    ? sharedFields(fields).filter(({ path, isReadOnly }) => !isReadOnly && !sameValue(readPath(live, path), readPath(latest, path)))
      .map((field) => ({ path: field.path, label: labelWithGroup(field), kind: field.kind, ...(field.options && { options: field.options }) }))
    : []
  return {
    updatedAt: String(readPath(latest, 'updatedAt') ?? ''), sharedChanges,
    baseLocale, needsReview: needsReview && published.length === languages.length,
    shared: published.length ? Object.fromEntries(sharedFields(fields).map(({ path }) => [path, readPath(live, path) ?? null])) : {},
    draft: Object.fromEntries(sharedFields(fields).map(({ path }) => [path, readPath(latest, path) ?? null])),
    languages: { en: describe('en'), zh: describe('zh') },
  }
}

function languageStatusEndpoint(collection: CollectionSlug, required: Requirement[]): Endpoint {
  return {
    path: '/:id/languages', method: 'get',
    handler: async (req) => {
      const id = await idFrom(req)
      try {
        return Response.json(await readLanguageStatus(req, collection, required, id))
      } catch (err) {
        // The editor is told the status could not be read; the cause is kept here.
        req.payload.logger.error({ err, msg: `Could not read the language status of ${collection}/${id}.` })
        throw err
      }
    },
  }
}

function translationReviewedEndpoint(collection: CollectionSlug): Endpoint {
  return {
    path: '/:id/translation-reviewed', method: 'post',
    handler: async (req) => {
      const id = await idFrom(req)
      await findLive(req, collection, id)
      await clearReview(req, collection, id)
      return Response.json({ message: adminMessage(req.i18n.language, 'Translation confirmed.', '已确认译文仍有效。') })
    },
  }
}

// Payload's own restore writes the version to the public record, statuses included. An old
// version could take a language offline or publish one, so restoring only creates a draft.
function restoreAsDraftEndpoint(collection: CollectionSlug): Endpoint {
  return {
    path: '/versions/:id', method: 'post',
    handler: async (req) => {
      const id = await idFrom(req)
      const { docs: [chosen] } = await req.payload.db.findVersions<Doc>({ collection, limit: 1, locale: 'all', req, where: { id: { equals: id } } })
      if (!chosen) throw new NotFound(req.t)
      const now = new Date().toISOString()
      const latest = await findSavedLocales(req, collection, chosen.parent as number)
      await req.payload.db.createVersion({
        autosave: false, collectionSlug: collection, createdAt: now, parent: chosen.parent as number, req, updatedAt: now,
        versionData: { ...chosen.version, slug: readPath(latest, 'slug'), _status: { en: 'draft', zh: 'draft' }, updatedAt: now },
      })
      return Response.json({ doc: { id: chosen.parent }, message: adminMessage(req.i18n.language,
        'Restored as a draft. Check it, then publish it.', '已恢复为草稿。请检查后再发布。') })
    },
  }
}

export function languageEndpoints(collection: CollectionSlug, required: Requirement[]): Endpoint[] {
  return [languageStatusEndpoint(collection, required), translationReviewedEndpoint(collection), restoreAsDraftEndpoint(collection)]
}

