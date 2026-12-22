import { randomUUID } from 'node:crypto'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { homeWorkFields } from '../lib/content/home'
import { protectReferences } from '../lib/content/references'
import { previewLink } from '../lib/content/preview'
import type { CollectionBeforeChangeHook, CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { limitVisitorQueries } from '../access/visitorQueries'
import { dateFields } from '../fields/date'
import { seoField } from '../fields/seo'
import {
  baseLocaleField, finishLanguageChange, forgetReview, hideUnpublishedLanguages, languageEndpoints, lockPublishedSlug,
  prepareLanguageChange, publishingLanguages, readPublishedLanguage, rememberPublication, requirePublishedTitles, publishedOnceField, setBaseLocale, statusField,
} from '../fields/languages'
import { editorialFields, failField, setSlug, slugField } from '../fields/publishing'
import { deriveYear, validDate } from '../lib/content/dates'

function taxonomyField(name: 'genre' | 'medium' | 'support', en: string, zh: string): Field {
  return {
    name, label: adminLabel(en, zh), type: 'relationship', relationTo: 'taxonomyTerms', hasMany: true,
    filterOptions: { kind: { equals: name } },
  }
}

// Payload's own suffix, " - Copy", is not a valid address.
const copiedSlugField = {
  ...slugField, hooks: { beforeDuplicate: [({ value }: { value?: unknown }) => `${value}-${randomUUID().slice(0, 8)}`] },
} as Field

const validateArtwork: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  const value = { ...originalDoc, ...data }
  if (value.dateValue || value.datePrecision) {
    if (typeof value.dateValue !== 'string' || !validDate(value.dateValue, value.datePrecision)) {
      failField(req, 'dateValue', adminMessage(req.i18n.language, 'Enter a valid date that matches the selected precision.', '请输入与所选精度相符的有效日期。'))
    }
    data.year = deriveYear(value.dateValue)
  } else {
    data.year = null
  }
  if (publishingLanguages(req, data._status).length && !value.images?.length) {
    failField(req, 'images', adminMessage(req.i18n.language, 'Add a primary image before publishing.', '发布前请添加主图。'))
  }
  const longest = Math.max(value.width ?? 0, value.height ?? 0, value.depth ?? 0)
  data.sizeBucket = longest === 0 ? 'unknown' : longest < 60 ? 's' : longest < 120 ? 'm' : 'l'
  return data
}

export const Artworks: CollectionConfig = {
  slug: 'artworks',
  labels: { singular: adminLabel('Artwork', '作品'), plural: adminLabel('Artworks', '作品') },
  admin: {
    useAsTitle: 'title', preview: previewLink('artworks'), defaultColumns: ['title', 'images', 'year', 'catalogueNumber', '_status'],
    components: { edit: {
      beforeDocumentControls: ['/components/admin/LanguageStatus#LanguageStatus'],
      PublishButton: '/components/admin/PublishLanguage#PublishLanguage',
    } },
  },
  // Which text a visitor may receive depends on the status, so a query always reads it.
  forceSelect: { _status: true },
  versions: { drafts: { localizeStatus: true }, maxPerDoc: 25 },
  access: {
    read: readPublishedLanguage, readVersions: isAuthenticated,
    create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
  },
  hooks: {
    beforeOperation: [limitVisitorQueries, rememberPublication],
    beforeValidate: [setSlug, setBaseLocale],
    beforeChange: [validateArtwork, requirePublishedTitles, lockPublishedSlug, prepareLanguageChange],
    afterChange: [finishLanguageChange],
    beforeRead: [hideUnpublishedLanguages],
    afterDelete: [forgetReview],
    beforeDelete: [protectReferences([
      { collection: 'exhibitions', fields: ['artworks'] },
      { collection: 'articles', fields: ['relatedArtworks'] },
      { collection: 'publications', fields: ['relatedArtworks'] },
      { global: 'homePage', fields: ['featuredArtwork', ...Object.values(homeWorkFields)] },
    ])],
  },
  endpoints: languageEndpoints('artworks', [
    { path: 'title', label: adminLabel('title', '标题') }, { path: 'images', label: adminLabel('primary image', '主图') },
  ]),
  fields: [
    ...editorialFields.filter((field) => field !== slugField),
    baseLocaleField, statusField, publishedOnceField,
    { name: 'catalogueNumber', label: adminLabel('Catalogue Number', '作品编号'), type: 'text' },
    ...dateFields,
    { name: 'displayOrder', label: adminLabel('Display Order', '展示顺序'), type: 'number', min: 0, admin: { description: adminLabel('Optional order for works with the same creation date.', '可指定同一创作日期的作品展示顺序。') } },
    taxonomyField('genre', 'Genre', '题材'), taxonomyField('medium', 'Medium', '媒介'), taxonomyField('support', 'Support', '基底'),
    { name: 'height', label: adminLabel('Height', '高度'), type: 'number', min: 0.01 },
    { name: 'width', label: adminLabel('Width', '宽度'), type: 'number', min: 0.01 },
    { name: 'depth', label: adminLabel('Depth', '厚度'), type: 'number', min: 0.01 },
    { name: 'unit', label: adminLabel('Unit', '单位'), type: 'select', options: [adminOption('cm', 'cm', '厘米')], defaultValue: 'cm' },
    { name: 'sizeBucket', label: adminLabel('Size Bucket', '尺寸档位'), type: 'select', options: [adminOption('s', 'S', '小'), adminOption('m', 'M', '中'), adminOption('l', 'L', '大'), adminOption('unknown', 'Unknown', '未注明')], index: true, admin: { readOnly: true } },
    { name: 'images', label: adminLabel('Images', '作品图片'), type: 'upload', relationTo: 'media', hasMany: true },
    seoField,
    { type: 'collapsible', label: adminLabel('Advanced', '高级'), admin: { initCollapsed: true }, fields: [copiedSlugField] },
  ],
}
