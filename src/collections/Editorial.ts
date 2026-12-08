import { protectReferences } from '../lib/content/references'
import { previewLink } from '../lib/content/preview'
import type { CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { dateFields } from '../fields/date'
import { editorialFields, failField, readPublished, requireBilingualTitle, setSlug } from '../fields/publishing'
import { seoField } from '../fields/seo'
import { deriveYear, validDate } from '../lib/content/dates'

const access = {
  read: readPublished, readVersions: isAuthenticated,
  create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
}
const drafts = { drafts: true, maxPerDoc: 25 }
const localizedText = (name: string): Field => ({ name, type: 'text', localized: true })
const media = (name: string, hasMany = false): Field => ({ name, type: 'upload', relationTo: 'media', hasMany })
const relatedArtworks = (name: string): Field => ({
  name, type: 'relationship', relationTo: 'artworks', hasMany: true,
  validate: (value: unknown) => !Array.isArray(value) || new Set(value).size === value.length || 'Remove duplicate artworks.',
})

export const Exhibitions: CollectionConfig = {
  slug: 'exhibitions', admin: { useAsTitle: 'title', preview: previewLink('exhibitions') }, access, versions: drafts,
  hooks: {
    beforeValidate: [setSlug],
    beforeDelete: [protectReferences([
      { collection: 'articles', fields: ['relatedExhibitions'] },
      { global: 'homePage', fields: ['featuredExhibitions'] },
    ])],
    beforeChange: [({ data, originalDoc }) => {
      const value = { ...originalDoc, ...data }
      if (value.startDate && value.endDate && Date.parse(value.startDate) > Date.parse(value.endDate)) {
        failField('endDate', 'An exhibition cannot end before it starts.')
      }
      if (value._status === 'published' && (!value.poster || !value.startDate)) {
        failField('poster', 'Add a poster and start date before publishing.')
      }
      return data
    }, requireBilingualTitle],
  },
  fields: [
    ...editorialFields,
    { name: 'startDate', type: 'date', index: true },
    { name: 'endDate', type: 'date' },
    localizedText('venue'), localizedText('city'), localizedText('country'), localizedText('curators'),
    media('poster'), media('gallery', true), relatedArtworks('artworks'), seoField,
  ],
}

export const Articles: CollectionConfig = {
  slug: 'articles', admin: { useAsTitle: 'title', preview: previewLink('articles') }, access, versions: drafts,
  hooks: {
    beforeValidate: [setSlug], beforeChange: [requireBilingualTitle],
    beforeDelete: [protectReferences([{ global: 'homePage', fields: ['quotes'] }])],
  },
  fields: [
    ...editorialFields,
    { name: 'type', type: 'select', options: ['literature', 'news'], defaultValue: 'literature', required: true },
    localizedText('author'), localizedText('source'),
    { name: 'publishedAt', type: 'date', index: true },
    media('image'), relatedArtworks('relatedArtworks'),
    { name: 'relatedExhibitions', type: 'relationship', relationTo: 'exhibitions', hasMany: true }, seoField,
  ],
}

export const Publications: CollectionConfig = {
  slug: 'publications', admin: { useAsTitle: 'title', preview: previewLink('publications') }, access, versions: drafts,
  hooks: {
    beforeValidate: [setSlug, ({ data }) => {
      if (typeof data?.isbn === 'string') data.isbn = data.isbn.replace(/[\s-]+/g, '').toUpperCase() || null
      return data
    }],
    beforeChange: [requireBilingualTitle],
  },
  fields: [
    ...editorialFields,
    { name: 'isbn', type: 'text', unique: true },
    { name: 'publishedAt', type: 'date', index: true },
    localizedText('authors'), localizedText('publisher'),
    media('cover'), media('gallery', true), media('backCover'),
    { name: 'contentsText', type: 'textarea', localized: true },
    { name: 'bibliography', type: 'textarea', localized: true },
    relatedArtworks('relatedArtworks'), seoField,
  ],
}

export const BiographyEvents: CollectionConfig = {
  slug: 'biographyEvents', admin: { useAsTitle: 'title', preview: previewLink('biographyEvents') }, access, versions: drafts,
  hooks: {
    beforeValidate: [setSlug],
    beforeChange: [({ data, originalDoc }) => {
      const value = { ...originalDoc, ...data }
      if (value.dateValue || value.datePrecision || value._status === 'published') {
        if (typeof value.dateValue !== 'string' || !validDate(value.dateValue, value.datePrecision)) {
          failField('dateValue', 'Enter a valid date that matches the selected precision.')
        }
        data.year = deriveYear(value.dateValue)
      } else {
        data.year = null
      }
      return data
    }, requireBilingualTitle],
  },
  fields: [...editorialFields, ...dateFields, media('image'), { name: 'sortOrder', type: 'number', defaultValue: 0 }],
}
