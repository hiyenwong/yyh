import type { CollectionConfig } from 'payload'
import { assertUnreferenced, protectReferences, taxonomyReferences } from '../lib/content/references'
import { isAuthenticated } from '../access/isAuthenticated'

export const TaxonomyTerms: CollectionConfig = {
  slug: 'taxonomyTerms',
  admin: { useAsTitle: 'name' },
  access: { read: () => true, create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated },
  hooks: {
    beforeDelete: [protectReferences(taxonomyReferences)],
    beforeChange: [async ({ data, originalDoc, operation, req }) => {
      if (operation === 'update' && originalDoc && data.kind && originalDoc.kind !== data.kind) {
        await assertUnreferenced(req, originalDoc.id, taxonomyReferences)
      }
      return data
    }],
  },
  indexes: [{ fields: ['kind', 'slug'], unique: true }],
  fields: [
    { name: 'kind', type: 'select', required: true, options: ['genre', 'medium', 'support'] },
    {
      name: 'slug', type: 'text', required: true,
      validate: (value: string | null | undefined) =>
        Boolean(value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) || 'Use lowercase letters, numbers and hyphens.',
    },
    { name: 'name', type: 'text', localized: true, required: true },
  ],
}
