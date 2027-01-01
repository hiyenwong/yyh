import { FixedToolbarFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { canManage } from '../access/collections'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { protectReferences } from '../lib/content/references'
import type { CollectionBeforeChangeHook, Field } from 'payload'
import { checkDate, dateFields } from '../fields/date'
import { checkPublishedAt, publishedAtFields } from '../fields/published-at'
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
const media = (name: string, en: string, zh: string, hasMany = false, retired = false, description?: { en: string; zh: string }): Field =>
  ({ name, label: adminLabel(en, zh), type: 'upload', relationTo: 'media', hasMany, ...(retired ? { admin: retiredImageAdmin } : description ? { admin: { description } } : {}) })
// HIY-16 待办 1/2：固定小标题图集字段、封底与正文的统一说明（留空区块前台隐藏）。
const sectionImageDescription = adminLabel(
  'Shown on the publication page under its fixed subheading; an empty section stays hidden.',
  '显示在出版物详情页对应固定小标题下；留空则前台隐藏该区块。',
)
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
    beforeChange: [maintainArticleSearchText, checkPublishedAt],
    beforeDelete: [protectReferences([{ collection: 'quotes', fields: ['sourceArticle'] }])],
  },
  fields: [
    { name: 'type', label: adminLabel('Type', '文章类型'), type: 'select', options: [adminOption('literature', 'Literature', '文献'), adminOption('news', 'News', '新闻')], defaultValue: 'literature', required: true },
    localizedText('author', 'Author', '作者'), localizedText('source', 'Source', '来源'),
    ...publishedAtFields,
    media('image', 'Image', '图片'), relatedArtworks('relatedArtworks'),
    { name: 'relatedExhibitions', label: adminLabel('Related Exhibitions', '相关展览'), type: 'relationship', relationTo: 'exhibitions', hasMany: true }, seoField,
    { name: 'searchText', label: adminLabel('Search Text', '搜索文字'), type: 'text', admin: { ...retiredAdmin, custom: { system: true } }, access: { read: ({ req }) => canManage(req.user, 'articles') } },
    { name: 'bodyBackup', label: adminLabel('Body Backup', '正文备份'), type: 'json', admin: { ...retiredAdmin, custom: { system: true } }, access: { read: ({ req }) => canManage(req.user, 'articles') } },
  ],
}, [{ path: 'body', label: adminLabel('body', '正文') }])

// 搜索文字列（Stitch 正式稿口径 2，与作品一致）：系统从正文自动取纯文字写入，公开搜索只查 live 已发布行，
// 草稿文字经版本表隔离，零草稿泄漏。正文改了它就跟着改。
const maintainPublicationSearchText: CollectionBeforeChangeHook = ({ data, operation, req }) => {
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

export const Publications = bilingualCollection({
  slug: 'publications', isPaired: true,
  labels: { singular: adminLabel('Publication', '出版物'), plural: adminLabel('Publications', '出版物') },
  defaultColumns: ['cover', 'title', 'publisher', 'authors', 'publishedAt', 'isbn', '_status'],
  // 摘要已并入正文（A18）：后台只编辑「出版物简介」正文，摘要列退役保留数据；正文列在下方 fields 里按 A19 区块顺序放置。
  contentFields: editorialFields.filter((field) => !('name' in field) || !['summary', 'body'].includes(field.name)),
  hooks: {
    beforeValidate: [({ data }) => typeof data?.isbn === 'string'
      ? { ...data, isbn: data.isbn.replace(/[\s-]+/g, '').toUpperCase() || null } : data],
    beforeChange: [checkPublishedAt, maintainPublicationSearchText],
    beforeDelete: [protectReferences([
      { collection: 'artworks', fields: ['relatedPublications'] },
    ])],
  },
  fields: [
    // Two books cannot share an ISBN, so a duplicate starts without one.
    { name: 'isbn', label: adminLabel('ISBN', 'ISBN'), type: 'text', unique: true, hooks: { beforeDuplicate: [() => null] } },
    ...publishedAtFields,
    localizedText('authors', 'Authors', '作者'), localizedText('publisher', 'Publisher', '出版社'),
    localizedText('publicationPlace', 'Publication place', '出版地点'),
    media('cover', 'Cover', '封面'),
    // A19：六个固定小标题区块。留空的区块前台自动隐藏（HIY-16 待办 1/2：字段说明）。
    { name: 'unfoldImages', label: adminLabel('Unfold', '展开状态'), type: 'upload', relationTo: 'media', hasMany: true, admin: { description: sectionImageDescription } },
    { name: 'contentsImages', label: adminLabel('Contents', '目录'), type: 'upload', relationTo: 'media', hasMany: true, admin: { description: sectionImageDescription } },
    { name: 'contentsText', label: adminLabel('Contents Text', '目录正文'), type: 'textarea', localized: true },
    { name: 'insidePagesImages', label: adminLabel('Inside pages', '内页'), type: 'upload', relationTo: 'media', hasMany: true, admin: { description: sectionImageDescription } },
    { name: 'publicationInfoImages', label: adminLabel('Publication Information', '出版信息'), type: 'upload', relationTo: 'media', hasMany: true, admin: { description: sectionImageDescription } },
    { name: 'bibliography', label: adminLabel('Bibliography', '书目信息'), type: 'textarea', localized: true },
    media('backCover', 'Back Cover', '封底', false, false, sectionImageDescription),
    // A18：正文（出版物简介）置于封底下方、SEO 上方，FixedToolbar 常显、可选非必填。
    {
      name: 'body',
      label: adminLabel('About the Publication', '出版物简介'),
      type: 'richText',
      localized: true,
      admin: { description: sectionImageDescription },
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
    // A19：旧图集按 Media.gallerySection 白名单映射进上方六个区块（第 22 号迁移）。字段退役保留数据一周期，
    // 严禁删 Media.gallerySection（HIY-64 上线核对后另清 A04）。
    media('gallery', 'Gallery', '图片集', true, true),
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
