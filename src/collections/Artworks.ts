import { adminLabel, adminOption } from '../i18n/admin'
import { homeWorkFields } from '../lib/content/home'
import { protectReferences } from '../lib/content/references'
import type { CollectionBeforeChangeHook, Field } from 'payload'
import { checkDate, dateFields } from '../fields/date'
import { workDimensionsColumn } from '../fields/list-columns'
import { retiredAdmin } from '../fields/retired'
import { seoField } from '../fields/seo'
import { bilingualCollection } from './bilingual'

function taxonomyField(name: 'genre' | 'medium' | 'support', en: string, zh: string): Field {
  return {
    name, label: adminLabel(en, zh), type: 'relationship', relationTo: 'taxonomyTerms', hasMany: true,
    filterOptions: { kind: { equals: name } },
  }
}

const setSizeBucket: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const value = { ...originalDoc, ...data }
  const longest = Math.max(value.width ?? 0, value.height ?? 0, value.depth ?? 0)
  return { ...data, sizeBucket: longest === 0 ? 'unknown' : longest < 60 ? 's' : longest < 120 ? 'm' : 'l' }
}

export const Artworks = bilingualCollection({
  slug: 'artworks', isPaired: true,
  labels: { singular: adminLabel('Artwork', '作品'), plural: adminLabel('Artworks', '作品') },
  defaultColumns: ['images', 'title', 'year', 'genre', 'medium', 'dimensions', 'sizeBucket', '_status'],
  hooks: {
    beforeChange: [checkDate, setSizeBucket],
    beforeDelete: [protectReferences([
      { collection: 'exhibitions', fields: ['artworks'] },
      { collection: 'articles', fields: ['relatedArtworks'] },
      { collection: 'publications', fields: ['relatedArtworks'] },
      { global: 'homePage', fields: ['featuredArtwork', ...Object.values(homeWorkFields)] },
    ])],
  },
  fields: [
    { name: 'catalogueNumber', label: adminLabel('Catalogue Number', '作品编号'), type: 'text' },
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
    seoField,
  ],
}, [{ path: 'images', label: adminLabel('primary image', '主图') }])
