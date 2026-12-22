import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { protectReferences } from '../lib/content/references'
import { previewLink } from '../lib/content/preview'
import type { CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { limitVisitorQueries } from '../access/visitorQueries'
import { dateFields } from '../fields/date'
import { editorialFields, failField, readPublished, requireBilingualTitle, setSlug } from '../fields/publishing'
import { seoField } from '../fields/seo'
import { deriveYear, validDate } from '../lib/content/dates'

const access = {
  read: readPublished, readVersions: isAuthenticated,
  create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
}
const drafts = { drafts: true, maxPerDoc: 25 }
const localizedText = (name: string, en: string, zh: string): Field => ({ name, label: adminLabel(en, zh), type: 'text', localized: true })
const media = (name: string, en: string, zh: string, hasMany = false): Field =>
  ({ name, label: adminLabel(en, zh), type: 'upload', relationTo: 'media', hasMany })
const relatedArtworks = (name: string): Field => ({
  name, label: adminLabel(name === 'artworks' ? 'Artworks' : 'Related Artworks', '相关作品'), type: 'relationship', relationTo: 'artworks', hasMany: true,
  validate: (value: unknown, { req }) => !Array.isArray(value) || new Set(value).size === value.length
    || req.t('validation:invalidSelection'),
})

export const Exhibitions: CollectionConfig = {
  slug: 'exhibitions',
  labels: { singular: adminLabel('Exhibition', '展览'), plural: adminLabel('Exhibitions', '展览') }, admin: { useAsTitle: 'title', preview: previewLink('exhibitions') }, access, versions: drafts,
  hooks: {
    beforeOperation: [limitVisitorQueries],
    beforeValidate: [setSlug],
    beforeDelete: [protectReferences([
      { collection: 'articles', fields: ['relatedExhibitions'] },
      { global: 'homePage', fields: ['featuredExhibitions'] },
    ])],
    beforeChange: [({ data, originalDoc, req }) => {
      const value = { ...originalDoc, ...data }
      if (value.startDate && value.endDate && Date.parse(value.startDate) > Date.parse(value.endDate)) {
        failField(req, 'endDate', adminMessage(req.i18n.language, 'An exhibition cannot end before it starts.', '展览结束日期不能早于开始日期。'))
      }
      if (value._status === 'published' && (!value.poster || !value.startDate)) {
        failField(req, 'poster', adminMessage(req.i18n.language, 'Add a poster and start date before publishing.', '发布前请添加海报和开始日期。'))
      }
      return data
    }, requireBilingualTitle],
  },
  fields: [
    ...editorialFields,
    { name: 'startDate', label: adminLabel('Start Date', '开始日期'), type: 'date', index: true },
    { name: 'endDate', label: adminLabel('End Date', '结束日期'), type: 'date' },
    localizedText('venue', 'Venue', '场馆'), localizedText('city', 'City', '城市'), localizedText('country', 'Country', '国家或地区'), localizedText('curators', 'Curators', '策展人'),
    media('poster', 'Poster', '海报'), media('gallery', 'Gallery', '图片集', true), relatedArtworks('artworks'), seoField,
  ],
}

export const Articles: CollectionConfig = {
  slug: 'articles',
  labels: { singular: adminLabel('Article', '文章'), plural: adminLabel('Articles', '文章') }, admin: { useAsTitle: 'title', preview: previewLink('articles') }, access, versions: drafts,
  hooks: {
    beforeOperation: [limitVisitorQueries],
    beforeValidate: [setSlug], beforeChange: [requireBilingualTitle],
    beforeDelete: [protectReferences([{ collection: 'quotes', fields: ['sourceArticle'] }])],
  },
  fields: [
    ...editorialFields,
    { name: 'type', label: adminLabel('Type', '文章类型'), type: 'select', options: [adminOption('literature', 'Literature', '文献'), adminOption('news', 'News', '新闻')], defaultValue: 'literature', required: true },
    localizedText('author', 'Author', '作者'), localizedText('source', 'Source', '来源'),
    { name: 'publishedAt', label: adminLabel('Published At', '发布日期'), type: 'date', index: true },
    media('image', 'Image', '图片'), relatedArtworks('relatedArtworks'),
    { name: 'relatedExhibitions', label: adminLabel('Related Exhibitions', '相关展览'), type: 'relationship', relationTo: 'exhibitions', hasMany: true }, seoField,
  ],
}

export const Publications: CollectionConfig = {
  slug: 'publications',
  labels: { singular: adminLabel('Publication', '出版物'), plural: adminLabel('Publications', '出版物') }, admin: { useAsTitle: 'title', preview: previewLink('publications') }, access, versions: drafts,
  hooks: {
    beforeOperation: [limitVisitorQueries],
    beforeValidate: [setSlug, ({ data }) => {
      if (typeof data?.isbn === 'string') data.isbn = data.isbn.replace(/[\s-]+/g, '').toUpperCase() || null
      return data
    }],
    beforeChange: [requireBilingualTitle],
  },
  fields: [
    ...editorialFields,
    { name: 'isbn', label: adminLabel('ISBN', 'ISBN'), type: 'text', unique: true },
    { name: 'publishedAt', label: adminLabel('Published At', '发布日期'), type: 'date', index: true },
    localizedText('authors', 'Authors', '作者'), localizedText('publisher', 'Publisher', '出版社'),
    media('cover', 'Cover', '封面'), media('gallery', 'Gallery', '图片集', true), media('backCover', 'Back Cover', '封底'),
    { name: 'contentsText', label: adminLabel('Contents Text', '目录正文'), type: 'textarea', localized: true },
    { name: 'bibliography', label: adminLabel('Bibliography', '书目信息'), type: 'textarea', localized: true },
    relatedArtworks('relatedArtworks'), seoField,
  ],
}

export const BiographyEvents: CollectionConfig = {
  slug: 'biographyEvents',
  labels: { singular: adminLabel('Biography Event', '生平事件'), plural: adminLabel('Biography Events', '生平事件') }, admin: { useAsTitle: 'title', preview: previewLink('biographyEvents') }, access, versions: drafts,
  hooks: {
    beforeOperation: [limitVisitorQueries],
    beforeValidate: [setSlug],
    beforeChange: [({ data, originalDoc, req }) => {
      const value = { ...originalDoc, ...data }
      if (value.dateValue || value.datePrecision || value._status === 'published') {
        if (typeof value.dateValue !== 'string' || !validDate(value.dateValue, value.datePrecision)) {
          failField(req, 'dateValue', adminMessage(req.i18n.language, 'Enter a valid date that matches the selected precision.', '请输入与所选精度相符的有效日期。'))
        }
        data.year = deriveYear(value.dateValue)
      } else {
        data.year = null
      }
      return data
    }, requireBilingualTitle],
  },
  fields: [...editorialFields, ...dateFields, media('image', 'Image', '图片'), { name: 'sortOrder', label: adminLabel('Sort Order', '排序'), type: 'number', defaultValue: 0 }],
}
