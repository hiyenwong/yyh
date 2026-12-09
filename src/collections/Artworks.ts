import { protectReferences } from '../lib/content/references'
import { previewLink } from '../lib/content/preview'
import type { CollectionBeforeChangeHook, CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { dateFields } from '../fields/date'
import { seoField } from '../fields/seo'
import { editorialFields, failField, readPublished, requireBilingualTitle, setSlug } from '../fields/publishing'
import { deriveYear, validDate } from '../lib/content/dates'

function taxonomyField(name: 'genre' | 'medium' | 'support'): Field {
  return {
    name, type: 'relationship', relationTo: 'taxonomyTerms', hasMany: true,
    filterOptions: { kind: { equals: name } },
  }
}

const validateArtwork: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const value = { ...originalDoc, ...data }
  if (value.dateValue || value.datePrecision) {
    if (typeof value.dateValue !== 'string' || !validDate(value.dateValue, value.datePrecision)) {
      failField('dateValue', 'Enter a valid date that matches the selected precision.')
    }
    data.year = deriveYear(value.dateValue)
  } else {
    data.year = null
  }
  if (value._status === 'published' && !value.images?.length) {
    failField('images', 'Add a primary image before publishing.')
  }
  const longest = Math.max(value.width ?? 0, value.height ?? 0, value.depth ?? 0)
  data.sizeBucket = longest === 0 ? 'unknown' : longest < 60 ? 's' : longest < 120 ? 'm' : 'l'
  return data
}

export const Artworks: CollectionConfig = {
  slug: 'artworks',
  admin: { useAsTitle: 'title', preview: previewLink('artworks'), defaultColumns: ['title', 'year', 'sizeBucket', '_status'] },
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
      { global: 'homePage', fields: ['featuredArtwork', 'featuredWorks'] },
    ])],
  },
  fields: [
    ...editorialFields,
    { name: 'catalogueNumber', type: 'text' },
    ...dateFields,
    { name: 'displayOrder', type: 'number', min: 0, admin: { description: 'Optional order for works with the same creation date.' } },
    taxonomyField('genre'), taxonomyField('medium'), taxonomyField('support'),
    { name: 'height', type: 'number', min: 0.01 },
    { name: 'width', type: 'number', min: 0.01 },
    { name: 'depth', type: 'number', min: 0.01 },
    { name: 'unit', type: 'select', options: ['cm'], defaultValue: 'cm' },
    { name: 'sizeBucket', type: 'select', options: ['s', 'm', 'l', 'unknown'], index: true, admin: { readOnly: true } },
    { name: 'images', type: 'upload', relationTo: 'media', hasMany: true },
    seoField,
  ],
}
