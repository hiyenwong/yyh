import type { CollectionConfig } from 'payload'
import { slugDescription, validateSlug } from '../fields/publishing'
import { adminLabel, adminOption } from '../i18n/admin'
import { assertUnreferenced, protectReferences, taxonomyReferences } from '../lib/content/references'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { isAdmin } from '../access/isAdmin'
import { checkPairedLanguage, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage } from '../fields/language-pair'

export const TaxonomyTerms: CollectionConfig = {
  slug: 'taxonomyTerms',
  labels: { singular: adminLabel('Taxonomy Term', '分类词条'), plural: adminLabel('Taxonomy Terms', '分类词条') },
  admin: {
    useAsTitle: 'name', listSearchableFields: ['name', 'name.en'], defaultColumns: ['name', '_other_name', 'kind', 'slug'],
    components: { beforeList: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/ListLanguage#ListLanguage'], edit: { beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/SavedAtOnce#SavedAtOnce'], SaveButton: '/components/admin/SaveAtOnce#SaveAtOnce' } },
  },
  access: { read: () => true, create: manageAccess('artworks'), update: manageAccess('artworks'), delete: isAdmin },
  hooks: {
    beforeOperation: [guardManagedOperations('artworks'), rememberPair],
    afterChange: [savePairedLanguage('immediate')],
    beforeDelete: [protectReferences(taxonomyReferences)],
    beforeChange: [refusePairedPublication('immediate'), checkPairedLanguage('immediate'), async ({ data, originalDoc, operation, req }) => {
      if (operation === 'update' && originalDoc && data.kind && originalDoc.kind !== data.kind) {
        await assertUnreferenced(req, originalDoc.id, taxonomyReferences)
      }
      return data
    }],
  },
  indexes: [{ fields: ['kind', 'slug'], unique: true }],
  fields: languagePairs([
    { name: 'kind', label: adminLabel('Kind', '分类类型'), type: 'select', required: true, options: [adminOption('genre', 'Genre', '题材'), adminOption('medium', 'Medium', '媒介'), adminOption('support', 'Support', '基底')] },
    {
      name: 'slug', label: adminLabel('Slug', '网址标识'), type: 'text', required: true,
      validate: validateSlug,
      admin: { description: slugDescription },
    },
    { name: 'name', label: adminLabel('Name', '名称'), type: 'text', localized: true, required: true },
  ]),
}
