import { randomUUID } from 'node:crypto'
import type { CollectionConfig, Field } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { limitVisitorQueries } from '../access/visitorQueries'
import {
  baseLocaleField, finishLanguageChange, forgetReview, hideUnpublishedLanguages, languageEndpoints, lockPublishedSlug,
  prepareLanguageChange, publishedOnceField, readPublishedLanguage, rememberPublication, requireForPublication, setBaseLocale, statusField,
  type Requirement,
} from '../fields/languages'
import { editorialFields, setSlug, slugField } from '../fields/publishing'
import { adminLabel } from '../i18n/admin'
import { previewLink, type PreviewCollection } from '../lib/content/preview'
import { bulkUnpublish } from '../lib/payload/bulk-unpublish'

// Payload's own suffix, " - Copy", is not a valid address.
const copiedSlugField = {
  ...slugField, hooks: { beforeDuplicate: [({ value }: { value?: unknown }) => `${value}-${randomUUID().slice(0, 8)}`] },
} as Field

type Config = Pick<CollectionConfig, 'labels' | 'fields'> & {
  slug: PreviewCollection
  defaultColumns?: string[]
  hooks?: Pick<NonNullable<CollectionConfig['hooks']>, 'beforeValidate' | 'beforeChange' | 'beforeDelete'>
}

// Content whose Chinese and English are published separately. "required" lists what a language
// needs before it can be published, besides its title.
export function bilingualCollection({ slug, labels, fields, defaultColumns, hooks }: Config, required: Requirement[] = []): CollectionConfig {
  const requirements = [{ path: 'title', label: adminLabel('title', '标题') }, ...required]
  return {
    slug, labels,
    admin: {
      useAsTitle: 'title', preview: previewLink(slug), defaultColumns,
      components: { edit: {
        beforeDocumentControls: ['/components/admin/LanguageStatus#LanguageStatus'],
        PublishButton: '/components/admin/PublishLanguage#PublishLanguage',
      } },
    },
    // Which text a visitor may receive depends on the status, so a query always reads it.
    forceSelect: { _status: true },
    versions: { drafts: { localizeStatus: true }, maxPerDoc: 25 },
    access: {
      read: readPublishedLanguage, readVersions: isAuthenticated,
      create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
    },
    hooks: {
      beforeOperation: [limitVisitorQueries, rememberPublication],
      beforeValidate: [setSlug, setBaseLocale, ...(hooks?.beforeValidate ?? [])],
      beforeChange: [...(hooks?.beforeChange ?? []), requireForPublication(requirements), lockPublishedSlug, prepareLanguageChange],
      afterChange: [finishLanguageChange],
      beforeRead: [hideUnpublishedLanguages],
      beforeDelete: hooks?.beforeDelete,
      afterDelete: [forgetReview],
    },
    endpoints: [bulkUnpublish(slug), ...languageEndpoints(slug, requirements)],
    fields: [
      ...editorialFields.filter((field) => field !== slugField),
      baseLocaleField, statusField, publishedOnceField,
      ...fields,
      { type: 'collapsible', label: adminLabel('Advanced', '高级'), admin: { initCollapsed: true }, fields: [copiedSlugField] },
    ],
  }
}
