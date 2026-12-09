import type { CollectionConfig } from 'payload'
import { slugDescription, validateSlug } from '../fields/publishing'
import { adminLabel, adminOption } from '../i18n/admin'
import { assertUnreferenced, protectReferences, taxonomyReferences } from '../lib/content/references'
import { isAuthenticated } from '../access/isAuthenticated'

export const TaxonomyTerms: CollectionConfig = {
  slug: 'taxonomyTerms',
  labels: { singular: adminLabel('Taxonomy Term', '分类词条'), plural: adminLabel('Taxonomy Terms', '分类词条') },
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
    { name: 'kind', label: adminLabel('Kind', '分类类型'), type: 'select', required: true, options: [adminOption('genre', 'Genre', '题材'), adminOption('medium', 'Medium', '媒介'), adminOption('support', 'Support', '基底')] },
    {
      name: 'slug', label: adminLabel('Slug', '网址标识'), type: 'text', required: true,
      validate: validateSlug,
      admin: { description: slugDescription },
    },
    { name: 'name', label: adminLabel('Name', '名称'), type: 'text', localized: true, required: true },
  ],
}
