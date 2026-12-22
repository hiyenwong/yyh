import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { homeWorkFields } from '../lib/content/home'
import { protectReferences } from '../lib/content/references'
import { previewLink } from '../lib/content/preview'
import type { CollectionBeforeChangeHook, CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { dateFields } from '../fields/date'
import { seoField } from '../fields/seo'
import { editorialFields, failField, readPublished, requireBilingualTitle, setSlug } from '../fields/publishing'
import { deriveYear, validDate } from '../lib/content/dates'

function taxonomyField(name: 'genre' | 'medium' | 'support', en: string, zh: string): Field {
  return {
    name, label: adminLabel(en, zh), type: 'relationship', relationTo: 'taxonomyTerms', hasMany: true,
    filterOptions: { kind: { equals: name } },
  }
}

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
  if (value._status === 'published' && !value.images?.length) {
    failField(req, 'images', adminMessage(req.i18n.language, 'Add a primary image before publishing.', '发布前请添加主图。'))
  }
  const longest = Math.max(value.width ?? 0, value.height ?? 0, value.depth ?? 0)
  data.sizeBucket = longest === 0 ? 'unknown' : longest < 60 ? 's' : longest < 120 ? 'm' : 'l'
  return data
}

export const Artworks: CollectionConfig = {
  slug: 'artworks',
  labels: { singular: adminLabel('Artwork', '作品'), plural: adminLabel('Artworks', '作品') },
  admin: { useAsTitle: 'title', preview: previewLink('artworks'), defaultColumns: ['title', 'images', 'year', 'catalogueNumber', '_status'] },
  versions: { drafts: true, maxPerDoc: 25 },
  access: {
    read: readPublished, readVersions: isAuthenticated,
    create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
  },
  hooks: {
    beforeValidate: [setSlug], beforeChange: [validateArtwork, requireBilingualTitle],
    beforeDelete: [protectReferences([
      { collection: 'exhibitions', fields: ['artworks'] },
      { collection: 'articles', fields: ['relatedArtworks'] },
      { collection: 'publications', fields: ['relatedArtworks'] },
      { global: 'homePage', fields: ['featuredArtwork', ...Object.values(homeWorkFields)] },
    ])],
  },
  fields: [
    ...editorialFields,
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
  ],
}
