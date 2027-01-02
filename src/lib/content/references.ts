import { APIError } from 'payload'
import { adminMessage } from '../../i18n/admin'
import { publishedInAny } from './languages'
import type { CollectionBeforeDeleteHook, CollectionSlug, GlobalSlug, PayloadRequest } from 'payload'

// whilePublic: the stored copy of a record counts only while the record is public in some language. The latest draft
// always counts, so a use that an editor has not removed yet is never overlooked.
type Reference = { collection: CollectionSlug; fields: string[]; whilePublic?: true } | { global: GlobalSlug; fields: string[] }

function fieldAt(value: unknown, path: string): unknown {
  for (const part of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) return undefined
    value = Reflect.get(value, part)
  }
  return value
}

async function findMatching(req: PayloadRequest, id: number | string, references: Reference[]): Promise<string[]> {
  const matching: string[] = []
  for (const reference of references) {
    if ('global' in reference) {
      const published = await req.payload.findGlobal({ slug: reference.global, depth: 0, draft: false, req })
      const latest = await req.payload.findGlobal({ slug: reference.global, depth: 0, draft: true, req })
      const links = [published, latest].flatMap((global) => reference.fields.flatMap((path) => fieldAt(global, path)))
      if (links.includes(id)) matching.push(reference.global)
      continue
    }

    const uses = { or: reference.fields.map((field) => ({ [field]: { equals: id } })) }
    const options = { collection: reference.collection, depth: 0, req, limit: 10 }
    // Being public is part of the query, not checked on what it returns, so a limit cannot hide a public use.
    const published = await req.payload.find({ ...options, draft: false, where: reference.whilePublic ? { and: [uses, publishedInAny()] } : uses })
    const drafts = await req.payload.find({ ...options, draft: true, where: uses })
    for (const item of [...published.docs, ...drafts.docs]) {
      matching.push(`${reference.collection}/${item.id}`)
    }
  }
  return matching
}

export async function assertUnreferenced(
  req: PayloadRequest, id: number | string, references: Reference[],
): Promise<void> {
  let matching: string[]
  try {
    matching = await findMatching(req, id, references)
  } catch (err) {
    // Not knowing is not the same as not being used: nothing is deleted.
    req.payload.logger.error({ err, msg: `Could not check whether record ${id} is still referenced; it was not deleted.` })
    throw new APIError(adminMessage(req.i18n.language,
      'Could not check whether this record is still in use, so it was not deleted. Try again.',
      '无法确认这条记录是否仍在使用，所以没有删除。请重试。'), 503)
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
  // Retired field: only a public event keeps its stored image in use.
  { collection: 'biographyEvents', fields: ['image'], whilePublic: true },
  { global: 'aboutPage', fields: ['portrait', 'photos', 'collectionPhotos'] },
  { global: 'siteSettings', fields: ['seo.image'] },
  { global: 'homePage', fields: ['featuredPortrait', 'studioLogo', 'studioWechatQr'] },
]
