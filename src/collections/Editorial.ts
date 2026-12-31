import { canManage } from '../access/collections'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { protectReferences } from '../lib/content/references'
import type { CollectionBeforeChangeHook, Field } from 'payload'
import { checkDate, dateFields } from '../fields/date'
import { exhibitionPeriodColumn, exhibitionPublicationColumn, exhibitionStatusColumn, exhibitionVenueColumn } from '../fields/list-columns'
import { publishingLanguages } from '../fields/languages'
import { editorialFields, failField, findSavedLocales, nestedRequest } from '../fields/publishing'
import { retiredAdmin, retiredImageAdmin } from '../fields/retired'
import { seoField } from '../fields/seo'
import { prefaceText } from '../lib/content/exhibition-preface'
import { bilingualCollection } from './bilingual'
import { plainTextOfRichText } from '../lib/content/body-merge'
import { asLanguage, languages, publishedLanguages, readPath, type Language } from '../lib/content/languages'

const localizedText = (name: string, en: string, zh: string): Field => ({ name, label: adminLabel(en, zh), type: 'text', localized: true })
// The paired virtual copy uses its own Field component. A display condition also hides that
// copy, while leaving both localized fields in the publication/restore paths (no admin.hidden).
const prefaceBackupAdmin = { ...retiredAdmin, condition: () => false }
const media = (name: string, en: string, zh: string, hasMany = false, retired = false): Field =>
  ({ name, label: adminLabel(en, zh), type: 'upload', relationTo: 'media', hasMany, ...(retired && { admin: retiredImageAdmin }) })
const relatedArtworks = (name: string): Field => ({
  name, label: adminLabel(name === 'artworks' ? 'Artworks' : 'Related Artworks', '相关作品'), type: 'relationship', relationTo: 'artworks', hasMany: true,
  validate: (value: unknown, { req }) => !Array.isArray(value) || new Set(value).size === value.length
    || req.t('validation:invalidSelection'),
})

const checkPeriod: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  const { startDate, endDate } = { ...originalDoc, ...data }
  if (startDate && endDate && Date.parse(startDate) > Date.parse(endDate)) {
    failField(req, 'endDate', adminMessage(req.i18n.language, 'An exhibition cannot end before it starts.', '展览结束日期不能早于开始日期。'))
  }
  return data
}

// 搜索文字列（Stitch 正式稿口径 2：系统从正文自动取纯文字写进一个新列供搜索）。正文改了它就跟着改：
// 草稿保存时写入双语草稿纯文字；发布或撤回写 live 表时，只纳入最终处于已发布状态的语言正文
// （已发布的另一语言取 live 正文而非未发布草稿），防止未发布语言或新草稿通过公开搜索泄露。
const maintainArticleSearchText: CollectionBeforeChangeHook = async ({ data, operation, originalDoc, req }) => {
  if (!data) return data
  const publication = req.context.publication as { isDraft?: boolean; unpublishAll?: boolean } | undefined
  const publishing = publishingLanguages(req, data._status)
  const isDraftSave = Boolean(publication?.isDraft) && !publishing.length
  const saved = originalDoc?.id !== undefined ? await findSavedLocales(req, 'articles', originalDoc.id) : undefined
  const draftValueOf = (language: Language): unknown => {
    if (req.locale === 'all') {
      const submitted = readPath(data, 'body')
      return submitted && typeof submitted === 'object' && language in (submitted as object)
        ? (submitted as Record<string, unknown>)[language] : readPath(saved, `body.${language}`)
    }
    const submitted = language === asLanguage(req.locale)
      ? readPath(data, 'body')
      : (req.context.pairSubmitted as Record<string, unknown> | undefined)?.body
    return submitted === undefined ? readPath(saved, `body.${language}`) : submitted
  }
  let valueOf = draftValueOf
  let included: readonly Language[] = languages
  if (!isDraftSave) {
    const live = operation === 'update' && originalDoc?.id !== undefined
      ? await req.payload.findByID({ collection: 'articles', id: originalDoc.id, locale: 'all', fallbackLocale: false, draft: false, depth: 0, overrideAccess: true, req: nestedRequest(req) })
      : undefined
    const currentPublished = publishedLanguages(live?._status)
    const removed = !publishing.length && (data._status === 'draft' || publication?.unpublishAll)
      ? (publication?.unpublishAll ? languages : [asLanguage(req.locale)]) : []
    const nextPublished = languages.filter((language) =>
      publishing.includes(language) || (currentPublished.includes(language) && !removed.includes(language)))
    if (nextPublished.length) {
      included = nextPublished
      valueOf = (language) => publishing.includes(language) ? draftValueOf(language) : readPath(live, `body.${language}`)
    }
  }
  const text = included.map((language) => plainTextOfRichText(valueOf(language)).trim()).filter(Boolean).join('\n')
  return { ...data, searchText: text }
}

export const Exhibitions = bilingualCollection({
  slug: 'exhibitions', isPaired: true,
  labels: { singular: adminLabel('Exhibition', '展览'), plural: adminLabel('Exhibitions', '展览') },
  defaultColumns: ['poster', 'title', 'exhibitionVenue', 'period', 'exhibitionStatus', 'publicationStatus'],
  contentFields: editorialFields.filter((field) => !('name' in field) || !['summary', 'body'].includes(field.name)),
  hooks: {
    beforeChange: [checkPeriod, ({ data, originalDoc, req }) => {
      const body = data.body === undefined ? originalDoc?.body : data.body
      return { ...data, searchText: req.locale === 'all'
        ? Object.fromEntries(['en', 'zh'].map((language) => [language, prefaceText(body?.[language])]))
        : prefaceText(body) }
    }],
    beforeDelete: [protectReferences([
      { collection: 'artworks', fields: ['relatedExhibitions'] },
      { collection: 'articles', fields: ['relatedExhibitions'] },
      { global: 'homePage', fields: ['featuredExhibitions'] },
    ])],
  },
  fields: [
    { name: 'startDate', label: adminLabel('Start Date', '开始日期'), type: 'date', index: true },
    { name: 'endDate', label: adminLabel('End Date', '结束日期'), type: 'date' },
    { type: 'collapsible', label: adminLabel('Exhibition Information', '展览信息'), fields: [
      localizedText('venue', 'Venue', '场馆'), localizedText('city', 'City', '城市'), localizedText('country', 'Country', '国家或地区'), localizedText('curators', 'Curators', '策展人'),
      localizedText('organizer', 'Organizer', '主办方'), localizedText('coOrganizer', 'Co-organizer', '协办方'),
    ] },
    media('poster', 'Poster', '海报'), media('gallery', 'Exhibition View', '展览现场', true), relatedArtworks('artworks'),
    { name: 'body', label: adminLabel('Preface', '展览前言'), type: 'richText', localized: true },
    { name: 'summary', label: adminLabel('Original Summary', '原摘要'), type: 'textarea', localized: true, admin: prefaceBackupAdmin },
    { name: 'originalBody', label: adminLabel('Original Body', '原正文'), type: 'richText', localized: true, admin: prefaceBackupAdmin },
    { name: 'searchText', label: adminLabel('Search Text', '搜索文字'), type: 'textarea', localized: true, admin: prefaceBackupAdmin },
    seoField,
    exhibitionVenueColumn, exhibitionPeriodColumn, exhibitionStatusColumn, exhibitionPublicationColumn,
  ],
}, [{ path: 'poster', label: adminLabel('poster', '海报') }, { path: 'startDate', label: adminLabel('start date', '开始日期') }, { path: 'body', label: adminLabel('preface', '展览前言') }])

export const Articles = bilingualCollection({
  slug: 'articles', isPaired: true,
  labels: { singular: adminLabel('Article', '文章'), plural: adminLabel('Articles', '文章') },
  defaultColumns: ['title', 'type', 'author', 'source', 'publishedAt', '_status'],
  // 摘要已并入正文（A16）：后台不再编辑摘要列，数据保留作备份；发布只要求正文。
  retire: ['summary'],
  hooks: {
    beforeChange: [maintainArticleSearchText],
    beforeDelete: [protectReferences([{ collection: 'quotes', fields: ['sourceArticle'] }])],
  },
  fields: [
    { name: 'type', label: adminLabel('Type', '文章类型'), type: 'select', options: [adminOption('literature', 'Literature', '文献'), adminOption('news', 'News', '新闻')], defaultValue: 'literature', required: true },
    localizedText('author', 'Author', '作者'), localizedText('source', 'Source', '来源'),
    { name: 'publishedAt', label: adminLabel('Published At', '发布日期'), type: 'date', index: true },
    media('image', 'Image', '图片'), relatedArtworks('relatedArtworks'),
    { name: 'relatedExhibitions', label: adminLabel('Related Exhibitions', '相关展览'), type: 'relationship', relationTo: 'exhibitions', hasMany: true }, seoField,
    { name: 'searchText', label: adminLabel('Search Text', '搜索文字'), type: 'text', admin: { ...retiredAdmin, custom: { system: true } }, access: { read: ({ req }) => canManage(req.user, 'articles') } },
    { name: 'bodyBackup', label: adminLabel('Body Backup', '正文备份'), type: 'json', admin: { ...retiredAdmin, custom: { system: true } }, access: { read: ({ req }) => canManage(req.user, 'articles') } },
  ],
}, [{ path: 'body', label: adminLabel('body', '正文') }])

export const Publications = bilingualCollection({
  slug: 'publications', isPaired: true,
  labels: { singular: adminLabel('Publication', '出版物'), plural: adminLabel('Publications', '出版物') },
  defaultColumns: ['cover', 'title', 'publisher', 'authors', 'publishedAt', 'isbn', '_status'],
  hooks: {
    beforeValidate: [({ data }) => typeof data?.isbn === 'string'
      ? { ...data, isbn: data.isbn.replace(/[\s-]+/g, '').toUpperCase() || null } : data],
    beforeDelete: [protectReferences([
      { collection: 'artworks', fields: ['relatedPublications'] },
    ])],
  },
  fields: [
    // Two books cannot share an ISBN, so a duplicate starts without one.
    { name: 'isbn', label: adminLabel('ISBN', 'ISBN'), type: 'text', unique: true, hooks: { beforeDuplicate: [() => null] } },
    { name: 'publishedAt', label: adminLabel('Published At', '发布日期'), type: 'date', index: true },
    localizedText('authors', 'Authors', '作者'), localizedText('publisher', 'Publisher', '出版社'),
    localizedText('publicationPlace', 'Publication place', '出版地点'),
    media('cover', 'Cover', '封面'), media('gallery', 'Gallery', '图片集', true), media('backCover', 'Back Cover', '封底'),
    { name: 'contentsText', label: adminLabel('Contents Text', '目录正文'), type: 'textarea', localized: true },
    { name: 'bibliography', label: adminLabel('Bibliography', '书目信息'), type: 'textarea', localized: true },
    relatedArtworks('relatedArtworks'), seoField,
  ],
})

export const BiographyEvents = bilingualCollection({
  slug: 'biographyEvents', isPaired: true,
  labels: { singular: adminLabel('Biography Event', '生平事件'), plural: adminLabel('Biography Events', '生平事件') },
  defaultColumns: ['title', 'year', '_status'],
  hooks: { beforeChange: [checkDate] },
  // No longer edited: the timeline follows the years. Stored images and sort orders stay in the database.
  fields: [
    ...dateFields,
    media('image', 'Image', '图片', false, true),
    { name: 'sortOrder', label: adminLabel('Sort Order', '排序'), type: 'number', defaultValue: 0, admin: retiredAdmin },
  ],
}, [{ path: 'dateValue', label: adminLabel('date', '日期') }])
