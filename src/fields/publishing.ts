import { randomUUID } from 'node:crypto'
import type { Access, CollectionBeforeChangeHook, CollectionBeforeValidateHook, CollectionSlug, Field, PayloadRequest, TextFieldSingleValidation } from 'payload'
import { isolateObjectProperty, ValidationError } from 'payload'
import { adminLabel, adminMessage } from '../i18n/admin'
import { normalizeSlug } from '../lib/content/slug'

export const readPublished: Access = ({ req }) => req.user ? true : { _status: { equals: 'published' } }

export const slugDescription = adminLabel('Use lowercase letters, numbers and hyphens.', '请使用小写英文字母、数字和连字符。')

export const validateSlug: TextFieldSingleValidation = (value, { req }) =>
  Boolean(value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) || req.t('validation:invalidInput')

export const slugField: Field = {
  name: 'slug', label: adminLabel('Slug', '网址标识'), type: 'text', unique: true, index: true, required: true,
  validate: validateSlug,
  admin: { description: slugDescription },
}

export const editorialFields: Field[] = [
  { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true, required: true },
  slugField,
  { name: 'summary', label: adminLabel('Summary', '摘要'), type: 'textarea', localized: true },
  { name: 'body', label: adminLabel('Body', '正文'), type: 'richText', localized: true },
]

export const setSlug: CollectionBeforeValidateHook = ({ data, operation }) => {
  if (operation === 'create' && data && !data.slug) {
    data.slug = (typeof data.title === 'string' && normalizeSlug(data.title)) || randomUUID()
  }
  return data
}

export function failField(req: PayloadRequest, path: string, message: string): never {
  throw new ValidationError({ errors: [{ path, message }] }, req.t)
}

// A nested query sets the locale and depth on the request it receives, and related records
// are loaded through a loader tied to that request. Sharing any of them with the save in
// progress would store the submitted text in the wrong language or drop it.
export function nestedRequest(req: PayloadRequest): PayloadRequest {
  const nested = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'payloadDataLoader', 'query'])
  Reflect.deleteProperty(nested, 'payloadDataLoader')
  nested.query = { ...req.query }
  return nested
}

export function findSavedLocales(req: PayloadRequest, collection: CollectionSlug, id: number | string) {
  return req.payload.findByID({
    collection, id, locale: 'all', fallbackLocale: false, draft: true, depth: 0, req: nestedRequest(req),
  })
}

type LanguagesToCheck = (req: PayloadRequest, data: Record<string, unknown>) => readonly ('en' | 'zh')[]

// Checks the text saved for each language itself, never a value borrowed from the other one.
export function requireTitles(languagesToCheck: LanguagesToCheck): CollectionBeforeChangeHook {
  return async ({ collection, data, originalDoc, req }) => {
    const required = languagesToCheck(req, data)
    if (!required.length) return data
    // Payload passes an empty original when a record is created.
    const previous = originalDoc?.id !== undefined && await findSavedLocales(req, collection.slug, originalDoc.id)
    const submitted = data.title
    const current = req.locale ?? 'en'
    for (const locale of required) {
      const existingTitle = previous && 'title' in previous && previous.title
      const value = submitted && typeof submitted === 'object' && locale in submitted
        ? submitted[locale]
        : current === locale && typeof submitted === 'string'
          ? submitted
          : existingTitle && typeof existingTitle === 'object' && locale in existingTitle
            ? Reflect.get(existingTitle, locale)
            : undefined
      if (typeof value !== 'string' || !value.trim()) failField(req, 'title', adminMessage(req.i18n.language,
        `Enter a title in ${locale} before publishing.`,
        `发布前请填写${locale === 'zh' ? '中文' : '英文'}标题。`,
      ))
    }
    return data
  }
}

export const requireBilingualTitle = requireTitles((_, data) => data._status === 'published' ? ['en', 'zh'] : [])
