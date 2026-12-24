import { APIError, type CollectionBeforeOperationHook } from 'payload'

function paths(where: unknown): string[] {
  if (typeof where !== 'object' || where === null) return []
  return Object.entries(where).flatMap(([key, value]) =>
    ['and', 'or'].includes(key.toLowerCase()) && typeof value === 'object' && value !== null ? Object.values(value).flatMap(paths) : [key])
}

// A path such as "title.en" or "relatedArtworks.title" reaches another language or another record,
// where the text may not be published. Its results would tell visitors what that text says.
export const limitVisitorQueries: CollectionBeforeOperationHook = ({ args, operation, overrideAccess, req }) => {
  if (overrideAccess || req.user || !['read', 'count', 'readDistinct'].includes(operation)) return args
  const options = args as { where?: unknown; sort?: string | string[]; field?: string }
  const used = [...paths(options.where), ...[options.sort ?? []].flat().flatMap((sort) => sort.split(',')), options.field ?? '']
  if (used.some((path) => path.includes('.') || path.includes('__'))) throw new APIError('This filter is available to signed-in editors only.', 400)
  return args
}
