import { randomUUID } from 'node:crypto'
import type { Access, CollectionBeforeChangeHook, CollectionBeforeValidateHook, Field, PayloadRequest, TextFieldSingleValidation } from 'payload'
import { ValidationError } from 'payload'
import { adminLabel, adminMessage } from '../i18n/admin'
import { normalizeSlug } from '../lib/content/slug'

export const readPublished: Access = ({ req }) => req.user ? true : { _status: { equals: 'published' } }

export const slugDescription = adminLabel('Use lowercase letters, numbers and hyphens.', '请使用小写英文字母、数字和连字符。')

export const validateSlug: TextFieldSingleValidation = (value, { req }) =>
  Boolean(value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) || req.t('validation:invalidInput')

export const editorialFields: Field[] = [
  { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true, required: true },
  {
    name: 'slug', label: adminLabel('Slug', '网址标识'), type: 'text', unique: true, index: true, required: true,
    validate: validateSlug,
    admin: { description: slugDescription },
  },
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

export const requireBilingualTitle: CollectionBeforeChangeHook = async ({
  collection, data, originalDoc, req,
}) => {
  if (data._status !== 'published') return data
  const previous = originalDoc && await req.payload.findByID({
    collection: collection.slug, id: originalDoc.id, locale: 'all',
    fallbackLocale: false, draft: true, depth: 0, req,
  })
  const submitted = data.title
  const current = req.locale ?? 'en'
  for (const locale of ['en', 'zh']) {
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
