import { APIError } from 'payload'
import { adminMessage } from '../../i18n/admin'
import type { CollectionBeforeDeleteHook, CollectionSlug, GlobalSlug, PayloadRequest } from 'payload'

type Reference = { collection: CollectionSlug; fields: string[] } | { global: GlobalSlug; fields: string[] }

function fieldAt(value: unknown, path: string): unknown {
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) return undefined
    value = Reflect.get(value, part)
  }
  return value
}

export async function assertUnreferenced(
  req: PayloadRequest, id: number | string, references: Reference[],
): Promise<void> {
  const matching: string[] = []
  for (const reference of references) {
    if ('global' in reference) {
      const published = await req.payload.findGlobal({ slug: reference.global, depth: 0, draft: false, req })
      const latest = await req.payload.findGlobal({ slug: reference.global, depth: 0, draft: true, req })
      const links = [published, latest].flatMap((global) => reference.fields.flatMap((path) => fieldAt(global, path)))
      if (links.includes(id)) matching.push(reference.global)
      continue
    }

    const options = {
      collection: reference.collection,
      depth: 0,
      req,
      where: { or: reference.fields.map((field) => ({ [field]: { equals: id } })) },
      limit: 10,
    }
    const published = await req.payload.find({ ...options, draft: false })
    const drafts = await req.payload.find({ ...options, draft: true })
    for (const item of [...published.docs, ...drafts.docs]) {
      matching.push(`${reference.collection}/${item.id}`)
    }
  }
  if (matching.length) {
    const links = [...new Set(matching)].join(', ')
    throw new APIError(adminMessage(req.i18n.language, `Referenced by ${links}.`, `仍有内容引用此记录（${links}）。`), 409)
  }
}

export function protectReferences(references: Reference[]): CollectionBeforeDeleteHook {
  return ({ req, id }) => assertUnreferenced(req, id, references)
}

export const taxonomyReferences: Reference[] = [
  { collection: 'artworks', fields: ['genre', 'medium', 'support'] },
]

export const mediaReferences: Reference[] = [
  { collection: 'artworks', fields: ['images', 'seo.image'] },
  { collection: 'exhibitions', fields: ['poster', 'gallery', 'seo.image'] },
  { collection: 'articles', fields: ['image', 'seo.image'] },
  { collection: 'publications', fields: ['cover', 'gallery', 'backCover', 'seo.image'] },
  { collection: 'biographyEvents', fields: ['image'] },
  { global: 'aboutPage', fields: ['portrait', 'photos'] },
  { global: 'siteSettings', fields: ['seo.image', 'studioLogo'] },
  { global: 'homePage', fields: ['featuredPortrait'] },
]
