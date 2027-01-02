import { randomUUID } from 'node:crypto'
import type { CollectionConfig, Field } from 'payload'
import { canManage, guardManagedOperations, manageAccess } from '../access/collections'
import { readPublishedForReaders } from '../access/drafts'
import { limitVisitorQueries } from '../access/visitorQueries'
import {
  baseLocaleField, finishLanguageChange, forgetReview, hideUnpublishedLanguages, languageEndpoints, lockPublishedSlug,
  prepareLanguageChange, publishedOnceField, readPublishedLanguage, rememberPublication, requireForPublication, setBaseLocale, statusField,
  type Requirement,
} from '../fields/languages'
import { withPairColumns, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage, setPairedSlug } from '../fields/language-pair'
import { editorialFields, setSlug, slugField } from '../fields/publishing'
import { retiredAdmin } from '../fields/retired'
import { adminLabel } from '../i18n/admin'
import { asLanguage } from '../lib/content/languages'
import { previewLink, type PreviewCollection } from '../lib/content/preview'
import { bulkUnpublish } from '../lib/payload/bulk-unpublish'

// Payload's own suffix, " - Copy", is not a valid address.
const copiedSlugField = {
  ...slugField, hooks: { beforeDuplicate: [({ value }: { value?: unknown }) => `${value}-${randomUUID().slice(0, 8)}`] },
} as Field

type Config = Pick<CollectionConfig, 'labels' | 'fields'> & {
  slug: PreviewCollection
  defaultColumns?: string[]
  // What the list search matches; both titles of a paired collection by default.
  searchFields?: string[]
  // Shows Chinese and English next to each other, saved together as two drafts.
  isPaired?: boolean
  contentFields?: Field[]
  // editorialFields (title/slug/summary/body) the form no longer shows, kept in the database.
  retire?: string[]
  // A collection without a title in its form (HIY-65 biography events) publishes without one.
  requiredTitle?: boolean
  // What the edit view and list link call the record; a date when there is no title.
  titleField?: string
  hooks?: Pick<NonNullable<CollectionConfig['hooks']>, 'beforeValidate' | 'beforeChange' | 'beforeDelete'>
}

// Content whose Chinese and English are published separately. "required" lists what a language
// needs before it can be published, besides its title unless requiredTitle is false.
export function bilingualCollection({ slug, labels, fields, defaultColumns, hooks, isPaired = false, contentFields = editorialFields, retire, requiredTitle = true, titleField = 'title', searchFields = isPaired ? ['title', 'title.en'] : undefined }: Config, required: Requirement[] = []): CollectionConfig {
  // The form starts with the language it is opened in, as a record created through the API does.
  const original = { ...baseLocaleField, defaultValue: ({ locale }: { locale?: string }) => asLanguage(locale) } as Field
  const retired = new Set(retire ?? [])
  const editorial = contentFields.map((field): Field => 'name' in field && retired.has(field.name)
    ? { ...field, required: false, admin: { ...field.admin, ...retiredAdmin } } as Field : field)
  const content = [...editorial.filter((field) => field !== slugField), isPaired ? original : baseLocaleField, statusField, { ...publishedOnceField, access: { ...publishedOnceField.access, read: ({ req }) => canManage(req.user, slug) } } as Field, ...fields]
  const requirements = [...(requiredTitle ? [{ path: 'title', label: adminLabel('title', '标题') }] : []), ...required]
  return {
    slug, labels,
    admin: {
      useAsTitle: titleField, ...(searchFields && { listSearchableFields: searchFields }), preview: previewLink(slug), defaultColumns: isPaired && defaultColumns ? withPairColumns(defaultColumns) : defaultColumns,
      components: { beforeList: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/ListLanguage#ListLanguage'], edit: {
        // The default button wipes rich-text edits made while the save flies (HIY-81); this one merges like autosave.
        SaveDraftButton: '/components/admin/SaveDraftKeepingChanges#SaveDraftKeepingChanges',
        beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguageStatus#LanguageStatus', ...(isPaired ? ['/components/admin/LanguagePair#LanguagePair'] : [])],
        ...(isPaired ? { UnpublishButton: '/components/admin/NoUnpublish#NoUnpublish' } : {}),
        PreviewButton: isPaired ? '/components/admin/PreviewLanguages#PreviewLanguages' : undefined,
        PublishButton: isPaired ? '/components/admin/PublishPair#PublishPair' : '/components/admin/PublishLanguage#PublishLanguage',
        ...(slug === 'biographyEvents' ? { Status: '/components/admin/BiographyRestore#BiographyRestore' } : {}),
      } },
    },
    // Which text a visitor may receive depends on the status, so a query always reads it.
    forceSelect: { _status: true },
    versions: { drafts: { localizeStatus: true }, maxPerDoc: 50 },
    access: {
      read: readPublishedLanguage(slug), readVersions: manageAccess(slug),
      create: manageAccess(slug), update: manageAccess(slug), delete: manageAccess(slug),
    },
    hooks: {
      beforeOperation: [guardManagedOperations(slug), readPublishedForReaders, limitVisitorQueries, rememberPublication, ...(isPaired ? [rememberPair] : [])],
      beforeValidate: [...(isPaired ? [setPairedSlug] : []), setSlug, setBaseLocale, ...(hooks?.beforeValidate ?? [])],
      beforeChange: [...(isPaired ? [refusePairedPublication('language-drafts')] : []), ...(hooks?.beforeChange ?? []), requireForPublication(requirements), lockPublishedSlug, prepareLanguageChange],
      afterChange: [finishLanguageChange, ...(isPaired ? [savePairedLanguage('language-drafts')] : [])],
      beforeRead: [hideUnpublishedLanguages],
      beforeDelete: hooks?.beforeDelete,
      afterDelete: [forgetReview],
    },
    endpoints: [bulkUnpublish(slug), ...languageEndpoints(slug, requirements)],
    fields: [
      ...(isPaired ? languagePairs(content) : content),
      { type: 'collapsible', label: adminLabel('Advanced', '高级'), admin: { initCollapsed: true }, fields: [copiedSlugField] },
    ],
  }
}
