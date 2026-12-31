import type { PayloadRequest, RelationshipFieldManyValidation, RelationshipFieldSingleValidation, Where } from 'payload'
import { adminLabel, adminMessage } from '../i18n/admin'
import { nestedRequest } from './publishing'
import { belongsToGroup, homeGenres, homeLimits, homeWorkFields, homeWorkGroups, type HomeListField, type HomeWorkGroup } from '../lib/content/home'
import { asLanguage, otherLanguage, publishedInAny, publishedLanguages, readPath, type Language } from '../lib/content/languages'
import { selectedIds } from '../lib/content/home-selection'
import { canManage } from '../access/collections'

export const homeWorkLabels = {
  figure: adminLabel('Figures', '人物'),
  abstract: adminLabel('Abstract', '抽象'),
  landscape: adminLabel('Landscapes', '风景'),
  other: adminLabel('Other Genres', '其他题材'),
} satisfies Record<HomeWorkGroup, { en: string; zh: string }>

type SelectedCollection = 'artworks' | 'exhibitions' | 'quotes'
type Selected = { id: number; name: string; isPublished: boolean; genres: string[] }

export const publishedQuotes: Where = { _status: { equals: 'published' } }
// The home page is shared by both languages, so an entry published in either can be chosen. Each
// page shows only the entries published in its own language.
export const publishedEntries = publishedInAny()

function nameOf(doc: object, language: Language): string | undefined {
  const text = readPath(doc, `${'title' in doc ? 'title' : 'text'}.${language}`)
  return typeof text === 'string' ? text.trim().slice(0, 30) : undefined
}

async function findSelected(req: PayloadRequest, collection: SelectedCollection, ids: number[]): Promise<Map<number, Selected>> {
  const { docs } = await req.payload.find({
    collection, where: { id: { in: ids } }, pagination: false, depth: 1, draft: false,
    locale: 'all', req: nestedRequest(req),
  })
  const language = asLanguage(req.i18n.language)
  return new Map(docs.map((doc) => [doc.id, {
    id: doc.id,
    name: [language, otherLanguage(language)].filter((locale) => canManage(req.user, collection) || publishedLanguages(doc._status).includes(locale))
      .map((locale) => nameOf(doc, locale)).find(Boolean) || `#${doc.id}`,
    isPublished: publishedLanguages(doc._status).length > 0,
    genres: 'genre' in doc ? (doc.genre ?? []).flatMap((term) => typeof term === 'number' ? [] : [term.slug]) : [],
  }]))
}

function names(req: PayloadRequest, ids: number[], records: Map<number, Selected>): string {
  const list = [...new Set(ids)].map((id) => records.get(id)?.name ?? `#${id}`)
  return req.i18n.language === 'zh' ? list.map((name) => `《${name}》`).join('、') : list.map((name) => `“${name}”`).join(', ')
}

async function unavailable(req: PayloadRequest, collection: SelectedCollection, ids: number[]): Promise<{ message?: string; records: Map<number, Selected> }> {
  const records = await findSelected(req, collection, ids)
  const missing = ids.filter((id) => !records.get(id)?.isPublished)
  if (!missing.length) return { records }
  const listed = names(req, missing, records)
  return { records, message: adminMessage(req.i18n.language,
    `Not published, so visitors cannot see it: ${listed}. Remove it here or publish it first.`,
    `${listed}尚未发布或已撤回，前台不会显示。请在这里移除，或先发布它。`,
  ) }
}

function tooMany(req: PayloadRequest, field: HomeListField, count: number): string | undefined {
  const limit = homeLimits[field]
  if (count <= limit) return undefined
  return adminMessage(req.i18n.language,
    `The home page has room for ${limit}; ${count} are selected. Remove ${count - limit}.`,
    `前台这里最多显示 ${limit} 项，现在选了 ${count} 项，请移除 ${count - limit} 项。`)
}

function isMalformed(value: unknown, ids: number[]): boolean {
  return (Array.isArray(value) ? value.length : value == null ? 0 : 1) !== ids.length
}

function repeated(ids: number[]): number[] {
  return ids.filter((id, index) => ids.indexOf(id) !== index)
}

// These replace Payload's own relationship check, which names a rejected record only by its ID.
export function validateHomeList(field: 'featuredExhibitions' | 'quotes', collection: SelectedCollection): RelationshipFieldManyValidation {
  return async (value, { data, event, req }) => {
    const ids = selectedIds(value)
    if (isMalformed(value, ids)) return req.t('validation:invalidSelection')
    const limitMessage = tooMany(req, field, ids.length)
    if (limitMessage) return limitMessage
    if (event === 'onChange' || !ids.length) return true
    const { message, records } = await unavailable(req, collection, ids)
    if (message && readPath(data, '_status') === 'published') return message
    const twice = repeated(ids)
    return !twice.length || adminMessage(req.i18n.language,
      `Selected more than once: ${names(req, twice, records)}.`, `${names(req, twice, records)}重复选择了，请保留一项。`)
  }
}

export function validateHomeWorks(group: HomeWorkGroup): RelationshipFieldManyValidation {
  return async (value, { data, event, req }) => {
    const ids = selectedIds(value)
    if (isMalformed(value, ids)) return req.t('validation:invalidSelection')
    const limitMessage = tooMany(req, homeWorkFields[group], ids.length)
    if (limitMessage) return limitMessage
    if (event === 'onChange' || !ids.length) return true
    const { message, records } = await unavailable(req, 'artworks', ids)
    if (message && readPath(data, '_status') === 'published') return message
    const language = req.i18n.language
    const twice = repeated(ids)
    if (twice.length) return adminMessage(language, `Selected more than once: ${names(req, twice, records)}.`, `${names(req, twice, records)}重复选择了，请保留一件。`)
    for (const other of homeWorkGroups.filter((name) => name !== group)) {
      const chosen: unknown = Reflect.get(data ?? {}, homeWorkFields[other])
      const shared = ids.filter((id) => selectedIds(chosen).includes(id))
      if (shared.length) return adminMessage(language,
        `${names(req, shared, records)} is already in ${homeWorkLabels[other].en}. A work appears once in this section.`,
        `${names(req, shared, records)}已在“${homeWorkLabels[other].zh}”中选择，同一件作品在作品区只能出现一次。`)
    }
    const misplaced = ids.filter((id) => (canManage(req.user, 'artworks') || records.get(id)?.isPublished) && !belongsToGroup(records.get(id)?.genres ?? [], group))
    return !misplaced.length || adminMessage(language,
      `${names(req, misplaced, records)} does not belong to ${homeWorkLabels[group].en}. Check its genre.`,
      `${names(req, misplaced, records)}的题材不属于“${homeWorkLabels[group].zh}”，请检查作品的题材分类。`)
  }
}

export const validateFeaturedArtwork: RelationshipFieldSingleValidation = async (value, { data, event, req }) => {
  const ids = selectedIds(value)
  if (isMalformed(value, ids)) return req.t('validation:invalidSelection')
  if (event === 'onChange' || !ids.length) return true
  return readPath(data, '_status') === 'published' ? (await unavailable(req, 'artworks', ids)).message ?? true : true
}

export function worksInGroup(group: HomeWorkGroup) {
  if (group !== 'other') return { and: [publishedEntries, { 'genre.slug': { equals: group } }] }
  return async ({ req }: { req: PayloadRequest }): Promise<Where> => {
    const { docs } = await req.payload.find({
      collection: 'artworks', where: { 'genre.slug': { in: [...homeGenres] } }, pagination: false, depth: 0, select: {}, req: nestedRequest(req),
    })
    return { and: [publishedEntries, { id: { not_in: docs.map(({ id }) => id) } }] }
  }
}
