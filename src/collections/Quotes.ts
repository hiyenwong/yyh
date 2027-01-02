import type { CollectionBeforeChangeHook, CollectionConfig, CollectionSlug, PayloadRequest, TextFieldSingleValidation } from 'payload'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { readPublishedForReaders } from '../access/drafts'
import { limitVisitorQueries } from '../access/visitorQueries'
import { checkPairedLanguage, languagePairs, pairName, rememberPair, refusePairedPublication, savePairedLanguage } from '../fields/language-pair'
import { failField, findSavedLocales, readPublished } from '../fields/publishing'
import { adminLabel, adminMessage } from '../i18n/admin'
import { protectReferences } from '../lib/content/references'
import { keptPublicValue, publicBeforeOf, publishOneLanguage } from '../lib/payload/publish-one-language'
import { releaseLockOnError, releaseLockOnValidationFailure } from '../lib/payload/serialized-write'
import { blockNativeRestore, discardCollectionDraft, restoreCollectionVersionAsDraft } from '../lib/payload/discard-draft'
import { bulkUnpublish } from '../lib/payload/bulk-unpublish'

const validateSourceUrl: TextFieldSingleValidation = (value, { req }) => {
  if (!value) return true
  const message = adminMessage(req.i18n.language, 'Enter a full http or https address.', '请输入完整的 http 或 https 网址。')
  if (!URL.canParse(value)) return message
  return ['http:', 'https:'].includes(new URL(value).protocol) || message
}

const isFilled = (value: unknown): boolean => typeof value === 'string' && Boolean(value.trim())

const failEmptyText = (req: PayloadRequest): never => failField(req, 'text', adminMessage(req.i18n.language,
  'Enter the quote in at least one language before publishing.',
  '发布前请至少填写一种语言的引文。',
))

async function savedText(req: PayloadRequest, slug: string, id: number, language: string): Promise<unknown> {
  const saved = await findSavedLocales(req, slug as CollectionSlug, id)
  const value: unknown = saved && 'text' in saved ? saved.text : undefined
  return typeof value === 'object' && value !== null ? Reflect.get(value, language) : undefined
}

// A quote needs text in one language. The edit page submits both, so a submitted text replaces the saved one.
const requireQuoteText: CollectionBeforeChangeHook = async ({ collection, data, originalDoc, req }) => {
  if (data._status !== 'published') return data
  const only = publicBeforeOf(req)
  if (only) {
    // Publishing one language makes public that language's text and the other language's text that is public now.
    const kept = keptPublicValue(only, 'text')
    const own = req.locale === only.language && data.text !== undefined ? data.text
      : await savedText(req, collection.slug, only.id as number, only.language)
    if (!isFilled(own) && !isFilled(kept)) failEmptyText(req)
    return data
  }
  const editing = req.locale ?? 'en'
  const other = editing === 'zh' ? 'en' : 'zh'
  if (isFilled(data.text) || isFilled(data[pairName('text')])) return data
  // A new record has an empty original with no id.
  const previous = originalDoc?.id !== undefined ? await findSavedLocales(req, collection.slug, originalDoc.id) : undefined
  const saved: unknown = previous && 'text' in previous ? previous.text : undefined
  const sent = (req.context.pairSubmitted ?? {}) as Record<string, unknown>
  const hasText = ['en', 'zh'].some((locale) => {
    // The submitted value replaces the saved one for the language it was submitted in.
    if (locale === editing && data.text !== undefined) return false
    if (locale === other && sent.text !== undefined) return false
    const value: unknown = typeof saved === 'object' && saved !== null ? Reflect.get(saved, locale) : undefined
    return isFilled(value)
  })
  if (!hasText) failEmptyText(req)
  return data
}

const oneLanguage = publishOneLanguage({ collection: 'quotes' }, ['text', 'author'])

export const Quotes: CollectionConfig = {
  slug: 'quotes',
  labels: { singular: adminLabel('Quote', '金句'), plural: adminLabel('Quotes', '金句') },
  admin: {
    useAsTitle: 'text', listSearchableFields: ['text', 'text.en'], defaultColumns: ['text', '_other_text', 'author', 'sourceArticle', '_status'],
    components: {
      beforeList: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/ListLanguage#ListLanguage', '/components/admin/QuoteWithdrawal#QuoteListWithdrawal'],
      edit: {
        // The default button wipes rich-text edits made while the save flies (HIY-81); this one merges like autosave.
        SaveDraftButton: '/components/admin/SaveDraftKeepingChanges#SaveDraftKeepingChanges',
        beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair'], PublishButton: '/components/admin/PublishMenu#PublishMenu', UnpublishButton: '/components/admin/QuoteWithdrawal#UnpublishQuote', Status: '/components/admin/RevertToPublished#RevertToPublished',
      },
    },
  },
  versions: { drafts: true, maxPerDoc: 50 },
  access: {
    read: readPublished('quotes'), readVersions: manageAccess('quotes'),
    create: manageAccess('quotes'), update: manageAccess('quotes'), delete: manageAccess('quotes'),
  },
  endpoints: [bulkUnpublish('quotes'), discardCollectionDraft('quotes'), restoreCollectionVersionAsDraft('quotes')],
  hooks: {
    beforeOperation: [guardManagedOperations('quotes'), readPublishedForReaders, limitVisitorQueries, blockNativeRestore, rememberPair, oneLanguage.beforeOperation],
    beforeChange: [
      releaseLockOnError(refusePairedPublication('shared-status')),
      releaseLockOnError(checkPairedLanguage('shared-status')),
      releaseLockOnError(requireQuoteText),
    ],
    // The public record is put right first, so a later failure cannot leave the other language's draft public.
    // The write lock ends after the pair-language save; a failed publish releases it in afterError or releaseLockOnError.
    afterChange: [oneLanguage.afterChange, releaseLockOnError(savePairedLanguage('shared-status')), oneLanguage.releaseLock],
    afterError: [oneLanguage.afterErrorHook],
    beforeDelete: [protectReferences([{ global: 'homePage', fields: ['quotes'] }, { global: 'aboutPage', fields: ['quotes'] }])],
  },
  fields: languagePairs([
    // Whether the about page uses this quote, and the question before it is withdrawn (HIY-128). No data of its own.
    { name: 'aboutReference', type: 'ui', admin: { disableListColumn: true, disableBulkEdit: true, components: { Field: '/components/admin/QuoteWithdrawal#QuoteReference' } } },
    {
      name: 'text', label: adminLabel('Quote', '引文'), type: 'textarea', localized: true,
      admin: { description: adminLabel(
        'Shown on the home page only in the languages filled in here.',
        '填写了哪种语言，就只在哪种语言的首页显示。',
      ) },
    },
    { name: 'author', label: adminLabel('Author', '署名'), type: 'text', localized: true },
    {
      name: 'sourceArticle', label: adminLabel('Source Article', '出处文章'), type: 'relationship', relationTo: 'articles',
      admin: { description: adminLabel('The quote links to this article once it is published.', '文章发布后，金句会链接到该文章。') },
    },
    {
      name: 'sourceUrl', label: adminLabel('Source URL', '外部出处'), type: 'text', validate: releaseLockOnValidationFailure(validateSourceUrl),
      admin: { description: adminLabel('Used when no published article is selected.', '未选择已发布的文章时使用。') },
    },
  ], { trackShared: true }),
}
