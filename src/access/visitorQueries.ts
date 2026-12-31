import { APIError, type CollectionBeforeOperationHook, type Where } from 'payload'
import { canManage } from './collections'
import { languages, textPaths } from '../lib/content/languages'

function paths(where: unknown): string[] {
  if (typeof where !== 'object' || where === null) return []
  return Object.entries(where).flatMap(([key, value]) =>
    ['and', 'or'].includes(key.toLowerCase()) && typeof value === 'object' && value !== null ? Object.values(value).flatMap(paths) : [key])
}

// A path such as "title.en" or "relatedArtworks.title" reaches another language or another record,
// where the text may not be published. Its results would tell visitors what that text says.
export const limitVisitorQueries: CollectionBeforeOperationHook = ({ args, collection, operation, overrideAccess, req }) => {
  if (overrideAccess || canManage(req.user, collection.slug) || !['read', 'count', 'readDistinct'].includes(operation)) return args
  const options = args as { where?: Where; sort?: string | string[]; field?: string }
  const used = [...paths(options.where), ...[options.sort ?? []].flat().flatMap((sort) => sort.split(',')), options.field ?? '']
  if (used.some((path) => path.includes('.') || path.includes('__'))) throw new APIError('This filter is available to signed-in editors only.', 400)
  // Read-only admin views include a record published in either language. Text
  // predicates/distinct/sorting must additionally require that text's locale to
  // be public; otherwise matching or ordering could reveal the hidden language.
  const localized = new Set(textPaths(collection.fields))
  if (used.some((path) => localized.has(path.replace(/^-/, '')))) {
    const publicText: Where = req.locale === 'all'
      ? { and: languages.map((language) => ({ [`_status.${language}`]: { equals: 'published' } })) }
      : { _status: { equals: 'published' } }
    options.where = { and: [options.where ?? {}, publicText] }
  }
  return args
}
