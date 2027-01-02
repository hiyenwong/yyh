import { APIError, type CollectionBeforeDeleteHook, type CollectionConfig } from 'payload'
import { failField, nestedRequest, setSlug, slugDescription, takenSlugs, validateSlug } from '../fields/publishing'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { fixedGenreText, addressLabel } from '../lib/content/address-text'
import { allowsTermChange, duplicateSlug } from '../lib/content/slug'
import { assertUnreferenced, protectReferences, taxonomyReferences } from '../lib/content/references'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { isAdmin } from '../access/isAdmin'
import { checkPairedLanguage, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage } from '../fields/language-pair'

const fixedGenre = fixedGenreText.refusal

// HIY-67: judged by the stored kind and address, so a request cannot rename its way out.
const keepNamedGenre: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { kind, slug } = await req.payload.findByID({ collection: 'taxonomyTerms', id, depth: 0, req: nestedRequest(req) })
  if (!allowsTermChange({ kind, slug }, 'delete')) throw new APIError(adminMessage(req.i18n.language, fixedGenre.en, fixedGenre.zh), 409)
}

export const TaxonomyTerms: CollectionConfig = {
  slug: 'taxonomyTerms',
  labels: { singular: adminLabel('Taxonomy Term', '分类词条'), plural: adminLabel('Taxonomy Terms', '分类词条') },
  admin: {
    useAsTitle: 'name', listSearchableFields: ['name', 'name.en'], defaultColumns: ['name', '_other_name', 'kind', 'slug'],
    components: { beforeList: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/ListLanguage#ListLanguage'], afterListTable: ['/components/admin/FixedGenre#FixedGenreListNote'], edit: { editMenuItems: ['/components/admin/FixedGenre#FixedGenreMenu'], beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/SavedAtOnce#SavedAtOnce'], SaveButton: '/components/admin/SaveAtOnce#SaveAtOnce' } },
  },
  access: { read: () => true, create: manageAccess('artworks'), update: manageAccess('artworks'), delete: isAdmin },
  hooks: {
    beforeOperation: [guardManagedOperations('artworks'), rememberPair],
    afterChange: [savePairedLanguage('immediate')],
    beforeDelete: [keepNamedGenre, protectReferences(taxonomyReferences)],
    beforeValidate: [setSlug],
    beforeChange: [refusePairedPublication('immediate'), checkPairedLanguage('immediate'), async ({ data, originalDoc, operation, req }) => {
      if (operation === 'update' && originalDoc && !allowsTermChange({ kind: originalDoc.kind, slug: originalDoc.slug }, { kind: data.kind })) {
        failField(req, 'kind', adminMessage(req.i18n.language, fixedGenre.en, fixedGenre.zh))
      }
      if (operation === 'update' && originalDoc && data.kind && originalDoc.kind !== data.kind) {
        await assertUnreferenced(req, originalDoc.id, taxonomyReferences)
      }
      return data
    }],
  },
  indexes: [{ fields: ['kind', 'slug'], unique: true }],
  fields: languagePairs([
    { name: 'fixedGenreNotice', type: 'ui', admin: { disableListColumn: true, components: { Field: '/components/admin/FixedGenre#FixedGenreNotice' } } },
    { name: 'kind', label: adminLabel('Kind', '分类类型'), type: 'select', required: true, options: [adminOption('genre', 'Genre', '题材'), adminOption('medium', 'Medium', '媒介'), adminOption('support', 'Support', '基底')], admin: { components: { Field: '/components/admin/FixedGenre#TermKindField' } } },
    {
      name: 'slug', label: addressLabel, type: 'text', required: true,
      validate: validateSlug,
      // A copy gets a random suffix, as the other collections do. The copy of a fixed genre
      // is an ordinary term.
      hooks: { beforeDuplicate: [async ({ collection, req, siblingData, value }) =>
        duplicateSlug(String(value ?? ''), await takenSlugs(req, collection!, undefined, siblingData.kind))] },
      admin: { description: slugDescription, components: { Field: '/components/admin/SlugField#SlugField', Cell: '/components/admin/TermSlugCell#TermSlugCell' } },
    },
    { name: 'name', label: adminLabel('Name', '名称'), type: 'text', localized: true, required: true },
  ]),
}
