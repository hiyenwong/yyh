import { randomUUID } from 'node:crypto'
import type { Access, CollectionBeforeChangeHook, CollectionBeforeValidateHook, Field } from 'payload'
import { ValidationError } from 'payload'
import { normalizeSlug } from '../lib/content/slug'

export const readPublished: Access = ({ req }) => req.user ? true : { _status: { equals: 'published' } }

export const editorialFields: Field[] = [
  { name: 'title', type: 'text', localized: true, required: true },
  {
    name: 'slug', type: 'text', unique: true, index: true, required: true,
    validate: (value: string | null | undefined) =>
      Boolean(value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) || 'Use lowercase letters, numbers and hyphens.',
  },
  { name: 'summary', type: 'textarea', localized: true },
  { name: 'body', type: 'richText', localized: true },
]

export const setSlug: CollectionBeforeValidateHook = ({ data, operation }) => {
  if (operation === 'create' && data && !data.slug) {
    data.slug = (typeof data.title === 'string' && normalizeSlug(data.title)) || randomUUID()
  }
  return data
}

export function failField(path: string, message: string): never {
  throw new ValidationError({ errors: [{ path, message }] })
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
    if (typeof value !== 'string' || !value.trim()) failField('title', `Enter a title in ${locale} before publishing.`)
  }
  return data
}
