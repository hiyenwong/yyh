import { FixedToolbarFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { canManage } from '../access/collections'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { plainTextOfRichText } from '../lib/content/body-merge'
import { homeWorkFields } from '../lib/content/home'
import { protectReferences } from '../lib/content/references'
import type { CollectionBeforeChangeHook, CollectionBeforeValidateHook, Field, PayloadRequest } from 'payload'
import { checkDate, dateFields } from '../fields/date'
import { workDimensionsColumn } from '../fields/list-columns'
import { editorialFields, failField, nestedRequest } from '../fields/publishing'
import { retiredAdmin } from '../fields/retired'
import { seoField } from '../fields/seo'
import { bilingualCollection } from './bilingual'

type ArtworkRelationField = 'relatedExhibitions' | 'relatedPublications'
type ArtworkRelationTarget = 'exhibitions' | 'publications'

const ARTWORK_RELATION_FIELDS: readonly { field: ArtworkRelationField; target: ArtworkRelationTarget }[] = [
  { field: 'relatedExhibitions', target: 'exhibitions' },
  { field: 'relatedPublications', target: 'publications' },
]

function parsePositiveId(value: unknown): number | null {
  const raw = typeof value === 'object' && value !== null && 'id' in value
    ? (value as { id: unknown }).id
    : value
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null
  }
  if (typeof raw === 'string' && /^[1-9]\d*$/.test(raw)) {
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

function extractLinkedIds(value: unknown): Set<number> {
  const linked = new Set<number>()
  if (!Array.isArray(value)) return linked
  for (const item of value) {
    const id = parsePositiveId(item)
    if (id !== null) linked.add(id)
  }
  return linked
}

async function normalizeArtworkRelation(
  req: PayloadRequest,
  field: ArtworkRelationField,
  target: ArtworkRelationTarget,
  value: unknown,
  originalDoc: Record<string, unknown> | undefined,
): Promise<number[] | null> {
  if (value === null) return null
  if (!Array.isArray(value)) {
    failField(req, field, adminMessage(req.i18n.language, 'Invalid selection.', '所选关联项无效。'))
  }
  if (value.length === 0) return []

  const seen = new Set<number>()
  const deduped: number[] = []
  for (const item of value) {
    const id = parsePositiveId(item)
    if (id === null) {
      failField(req, field, adminMessage(req.i18n.language, 'Invalid reference ID.', '包含无效的关联 ID。'))
    }
    if (!seen.has(id)) {
      seen.add(id)
      deduped.push(id)
    }
  }

  const alreadyLinked = extractLinkedIds(originalDoc?.[field])
  const kept = deduped.filter((id) => alreadyLinked.has(id))
  const added = deduped.filter((id) => !alreadyLinked.has(id))
  const valid = new Set<number>()

  if (kept.length > 0) {
    const keptFound = await req.payload.find({
      collection: target,
      where: { id: { in: kept } },
      depth: 0,
      limit: kept.length,
      pagination: false,
      draft: false,
      overrideAccess: true,
      req: nestedRequest(req),
    })
    for (const doc of keptFound.docs) valid.add(Number(doc.id))
  }

  if (added.length > 0) {
    const restrictTarget = Boolean(req.user && !canManage(req.user, target))
    const addedFound = await req.payload.find({
      collection: target,
      where: { id: { in: added } },
      depth: 0,
      limit: added.length,
      pagination: false,
      draft: false,
      ...(restrictTarget ? { overrideAccess: false, user: req.user } : { overrideAccess: true }),
      req: nestedRequest(req),
    })
    for (const doc of addedFound.docs) valid.add(Number(doc.id))
  }

  const missing = deduped.filter((id) => !valid.has(id))
  if (missing.length > 0) {
    const enTarget = target === 'exhibitions' ? 'exhibition' : 'publication'
    const zhTarget = target === 'exhibitions' ? '展览' : '出版物'
    failField(
      req,
      field,
      adminMessage(
        req.i18n.language,
        `Referenced ${enTarget} not found or inaccessible: ${missing.map((id) => `#${id}`).join(', ')}.`,
        `所选${zhTarget}不存在或无权引用：${missing.map((id) => `#${id}`).join('、')}。`,
      ),
    )
  }

  return deduped
}

const normalizeArtworkRelations: CollectionBeforeValidateHook = async ({ data, originalDoc, req }) => {
  if (!data) return data
  let updated: Record<string, unknown> | undefined
  for (const { field, target } of ARTWORK_RELATION_FIELDS) {
    if (data[field] === undefined) continue
    const normalized = await normalizeArtworkRelation(req, field, target, data[field], originalDoc as Record<string, unknown> | undefined)
    updated ??= { ...data }
    updated[field] = normalized
  }
  return updated ?? data
}

function taxonomyField(name: 'genre' | 'medium' | 'support', en: string, zh: string): Field {
  return {
    name, label: adminLabel(en, zh), type: 'relationship', relationTo: 'taxonomyTerms', hasMany: true,
    filterOptions: { kind: { equals: name } },
  }
}

const notShownOnWebsite = adminLabel('Not shown on website', '前台暂不显示')

const artworkSeoField: Field = {
  ...seoField,
  admin: { ...seoField.admin, description: notShownOnWebsite },
  fields: seoField.fields.map((field) => ({
    ...field,
    admin: { ...field.admin, description: notShownOnWebsite },
  })) as Field[],
}

const setSizeBucket: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const value = { ...originalDoc, ...data }
  const longest = Math.max(value.width ?? 0, value.height ?? 0, value.depth ?? 0)
  return { ...data, sizeBucket: longest === 0 ? 'unknown' : longest < 60 ? 's' : longest < 120 ? 'm' : 'l' }
}

const maintainArtworkSearchText: CollectionBeforeChangeHook = ({ data, operation, req }) => {
  if (!data) return data
  if (req.locale === 'all') {
    if (data.body !== undefined) {
      if (data.body && typeof data.body === 'object') {
        const bodyMap = data.body as Record<string, unknown>
        const searchMap: Record<string, string> = {}
        for (const locale of ['en', 'zh'] as const) {
          if (locale in bodyMap) searchMap[locale] = plainTextOfRichText(bodyMap[locale]).trim()
        }
        return { ...data, searchText: searchMap }
      }
      return { ...data, searchText: { en: '', zh: '' } }
    }
    if (operation === 'create') return { ...data, searchText: { en: '', zh: '' } }
    const next = { ...data }
    delete next.searchText
    return next
  }
  if (data.body !== undefined) {
    return { ...data, searchText: plainTextOfRichText(data.body).trim() }
  }
  if (operation === 'create') {
    return { ...data, searchText: '' }
  }
  const next = { ...data }
  delete next.searchText
  return next
}

export const Artworks = bilingualCollection({
  slug: 'artworks', isPaired: true,
  labels: { singular: adminLabel('Artwork', '作品'), plural: adminLabel('Artworks', '作品') },
  defaultColumns: ['images', 'title', 'year', 'genre', 'medium', 'dimensions', 'sizeBucket', '_status'],
  contentFields: editorialFields.filter((field) => !('name' in field) || !['summary', 'body'].includes(field.name)),
  hooks: {
    beforeValidate: [normalizeArtworkRelations],
    beforeChange: [checkDate, setSizeBucket, maintainArtworkSearchText],
    beforeDelete: [protectReferences([
      { collection: 'exhibitions', fields: ['artworks'] },
      { collection: 'articles', fields: ['relatedArtworks'] },
      { collection: 'publications', fields: ['relatedArtworks'] },
      { global: 'homePage', fields: ['featuredArtwork', ...Object.values(homeWorkFields)] },
    ])],
  },
  fields: [
    {
      name: 'catalogueNumber',
      label: adminLabel('Catalogue Number', '作品编号'),
      type: 'text',
      admin: { description: notShownOnWebsite },
    },
    ...dateFields,
    // No longer edited: works of the same date follow their titles. The stored values stay in the database.
    { name: 'displayOrder', label: adminLabel('Display Order', '展示顺序'), type: 'number', min: 0, admin: retiredAdmin },
    taxonomyField('genre', 'Genre', '题材'), taxonomyField('medium', 'Medium', '媒介'), taxonomyField('support', 'Support', '基底'),
    { name: 'height', label: adminLabel('Height', '高度'), type: 'number', min: 0.01 },
    { name: 'width', label: adminLabel('Width', '宽度'), type: 'number', min: 0.01 },
    { name: 'depth', label: adminLabel('Depth', '厚度'), type: 'number', min: 0.01 },
    { name: 'unit', label: adminLabel('Unit', '单位'), type: 'select', options: [adminOption('cm', 'cm', '厘米')], defaultValue: 'cm' },
    { name: 'sizeBucket', label: adminLabel('Size Bucket', '尺寸档位'), type: 'select', options: [adminOption('s', 'S', '小'), adminOption('m', 'M', '中'), adminOption('l', 'L', '大'), adminOption('unknown', 'Unknown', '未注明')], index: true, admin: { readOnly: true } },
    { name: 'images', label: adminLabel('Images', '作品图片'), type: 'upload', relationTo: 'media', hasMany: true },
    workDimensionsColumn,
    {
      name: 'body',
      label: adminLabel('Work Introduction', '作品简介'),
      type: 'richText',
      localized: true,
      editor: lexicalEditor({
        features: ({ defaultFeatures }) => [...defaultFeatures, FixedToolbarFeature()],
      }),
    },
    // Retired via NoField (never admin.hidden) so bilingual publish/unpublish isolation still covers draft summaries.
    { name: 'summary', label: adminLabel('Summary', '摘要'), type: 'textarea', localized: true, admin: retiredAdmin },
    {
      name: 'searchText',
      label: adminLabel('Search Text', '搜索文字'),
      type: 'text',
      localized: true,
      admin: { ...retiredAdmin, custom: { system: true } },
      access: { read: () => false, create: () => false, update: () => false },
    },
    {
      name: 'bodyBackup',
      label: adminLabel('Body Backup', '正文备份'),
      type: 'json',
      localized: true,
      admin: { ...retiredAdmin, custom: { system: true } },
      access: { read: () => false, create: () => false, update: () => false },
    },
    {
      name: 'relatedExhibitions',
      label: adminLabel('Related Exhibitions', '相关展览'),
      type: 'relationship',
      relationTo: 'exhibitions',
      hasMany: true,
      admin: {
        className: 'yyh-artwork-relations',
        description: adminLabel('Search exhibition title, venue, or year…', '搜索展览标题、场馆或年份…'),
      },
    },
    {
      name: 'relatedPublications',
      label: adminLabel('Related Publications', '相关出版物'),
      type: 'relationship',
      relationTo: 'publications',
      hasMany: true,
      admin: {
        className: 'yyh-artwork-relations',
        description: adminLabel('Search publication title, publisher, or year…', '搜索出版物标题、出版社或年份…'),
      },
    },
    artworkSeoField,
  ],
}, [{ path: 'images', label: adminLabel('primary image', '主图') }])
