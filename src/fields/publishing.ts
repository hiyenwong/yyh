import { randomUUID } from 'node:crypto'
import type { Access, CollectionBeforeValidateHook, CollectionSlug, Field, PayloadRequest, TextFieldSingleValidation } from 'payload'
import { isolateObjectProperty, ValidationError } from 'payload'
import { adminLabel } from '../i18n/admin'
import { normalizeSlug } from '../lib/content/slug'
import { canManage } from '../access/collections'

export const readPublished = (key: string): Access => ({ req }) => canManage(req.user, key) ? true : { _status: { equals: 'published' } }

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

export function failField(
  req: PayloadRequest,
  path: string,
  message: string,
  label?: string | Record<string, string>,
): never {
  throw new ValidationError({
    errors: [{ path, message, ...(label !== undefined && { label }) }],
    req,
  }, req.t)
}

// A nested query sets the locale and depth on the request it receives, and related records
// are loaded through a loader tied to that request. Sharing any of them with the save in
// progress would store the submitted text in the wrong language or drop it. Upload state
// (file, payloadUploadSizes, query.uploadEdits) belongs strictly to the outer operation:
// leaking it into a nested write would re-process image edits or clear the outer req.file.
export function nestedRequest(req: PayloadRequest): PayloadRequest {
  const nested = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'payloadDataLoader', 'query', 'file', 'payloadUploadSizes'])
  Reflect.deleteProperty(nested, 'payloadDataLoader')
  Reflect.deleteProperty(nested, 'file')
  Reflect.deleteProperty(nested, 'payloadUploadSizes')
  const query = { ...req.query }
  delete query.uploadEdits
  nested.query = query
  return nested
}

export function findSavedLocales(req: PayloadRequest, collection: CollectionSlug, id: number | string) {
  return req.payload.findByID({
    collection, id, locale: 'all', fallbackLocale: false, draft: true, depth: 0, req: nestedRequest(req),
  })
}
