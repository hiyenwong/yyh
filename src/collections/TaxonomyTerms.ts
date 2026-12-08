import type { CollectionConfig } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'

export const TaxonomyTerms: CollectionConfig = {
  slug: 'taxonomyTerms',
  admin: { useAsTitle: 'name' },
  access: { read: () => true, create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated },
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
