import type { CollectionBeforeChangeHook, CollectionConfig, CollectionSlug, PayloadRequest, TextFieldSingleValidation } from 'payload'
import { isAuthenticated } from '../access/isAuthenticated'
import { limitVisitorQueries } from '../access/visitorQueries'
import { failField, findSavedLocales, readPublished } from '../fields/publishing'
import { adminLabel, adminMessage } from '../i18n/admin'
import { protectReferences } from '../lib/content/references'
import { keptPublicValue, publicBeforeOf, publishOneLanguage } from '../lib/payload/publish-one-language'
import { blockNativeRestore, discardCollectionDraft, restoreCollectionVersionAsDraft } from '../lib/payload/discard-draft'
import { bulkUnpublish } from '../lib/payload/bulk-unpublish'

const validateSourceUrl: TextFieldSingleValidation = (value, { req }) => {
  if (!value) return true
  const message = adminMessage(req.i18n.language, 'Enter a full http or https address.', '请输入完整的 http 或 https 网址。')
  if (!URL.canParse(value)) return message
  return ['http:', 'https:'].includes(new URL(value).protocol) || message
}

const failEmptyText = (req: PayloadRequest): never => failField(req, 'text', adminMessage(req.i18n.language,
  'Enter the quote in at least one language before publishing.',
  '发布前请至少填写一种语言的引文。',
))

async function savedText(req: PayloadRequest, slug: string, id: number, language: string): Promise<unknown> {
  const saved = await findSavedLocales(req, slug as CollectionSlug, id)
  const value: unknown = saved && 'text' in saved ? saved.text : undefined
  return typeof value === 'object' && value !== null ? Reflect.get(value, language) : undefined
}

const requireQuoteText: CollectionBeforeChangeHook = async ({ collection, data, originalDoc, req }) => {
  if (data._status !== 'published') return data
  const only = publicBeforeOf(req)
  if (only) {
    // Publishing one language makes public that language's text and the other language's text that is public now.
    const kept = keptPublicValue(only, 'text')
    const own = req.locale === only.language && data.text !== undefined ? data.text
      : await savedText(req, collection.slug, only.id, only.language)
    const isText = (value: unknown): boolean => typeof value === 'string' && Boolean(value.trim())
    if (!isText(own) && !isText(kept)) failEmptyText(req)
    return data
  }
  if (typeof data.text === 'string' && data.text.trim()) return data
  const previous = originalDoc && await findSavedLocales(req, collection.slug, originalDoc.id)
  const saved: unknown = previous && 'text' in previous ? previous.text : undefined
  const editing = req.locale ?? 'en'
  const hasText = ['en', 'zh'].some((locale) => {
    // The submitted value replaces the saved one for the language being edited.
    if (locale === editing && data.text !== undefined) return false
    const value: unknown = typeof saved === 'object' && saved !== null ? Reflect.get(saved, locale) : undefined
    return typeof value === 'string' && Boolean(value.trim())
  })
  if (!hasText) failEmptyText(req)
  return data
}

const oneLanguage = publishOneLanguage('quotes', ['text', 'author'])

export const Quotes: CollectionConfig = {
  slug: 'quotes',
  labels: { singular: adminLabel('Quote', '金句'), plural: adminLabel('Quotes', '金句') },
  admin: {
    useAsTitle: 'text', defaultColumns: ['text', 'author', 'sourceArticle', '_status'],
    components: { edit: { Status: '/components/admin/RevertToPublished#RevertToPublished' } },
  },
  versions: { drafts: true, maxPerDoc: 25 },
  access: {
    read: readPublished, readVersions: isAuthenticated,
    create: isAuthenticated, update: isAuthenticated, delete: isAuthenticated,
  },
  endpoints: [bulkUnpublish('quotes'), discardCollectionDraft('quotes'), restoreCollectionVersionAsDraft('quotes')],
  hooks: {
    beforeOperation: [limitVisitorQueries, blockNativeRestore, oneLanguage.beforeOperation],
    beforeChange: [requireQuoteText],
    afterChange: [oneLanguage.afterChange],
    beforeDelete: [protectReferences([{ global: 'homePage', fields: ['quotes'] }])],
  },
  fields: [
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
      name: 'sourceUrl', label: adminLabel('Source URL', '外部出处'), type: 'text', validate: validateSourceUrl,
      admin: { description: adminLabel('Used when no published article is selected.', '未选择已发布的文章时使用。') },
    },
  ],
}
