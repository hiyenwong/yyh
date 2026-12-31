import { Forbidden, type CollectionBeforeOperationHook } from 'payload'
import { canManageAny } from '../../access/collections'
import { sameValue } from '../content/languages'
import { nestedRequest } from '../../fields/publishing'

export const mediaTextFields = ['alt', 'caption', 'gallerySection', 'credit', 'copyright'] as const
const textKeys = new Set(mediaTextFields.flatMap((key) => [key, `_other_${key}`, `_base_${key}`, `_orig_${key}`]))

function hasEdits(value: unknown): boolean {
  if (typeof value === 'string') {
    try { return hasEdits(JSON.parse(value)) } catch { return Boolean(value) }
  }
  return Boolean(value && (typeof value !== 'object' || Object.keys(value).length))
}

// This must precede every paired-language check and generateFileData: Payload
// deletes existing image files before running ordinary field validation.
export const guardEditorMedia: CollectionBeforeOperationHook = async ({ args, operation, overrideAccess, req }) => {
  if (overrideAccess || req.user?.role === 'admin' || !['create', 'update', 'delete'].includes(operation)) return args
  if (!canManageAny(req.user) || operation === 'delete') throw new Forbidden(req.t)
  const incoming = args as { id?: number | string; data?: Record<string, unknown>; uploadEdits?: unknown }
  const data = incoming.data ?? {}
  if (hasEdits(req.query?.uploadEdits) || hasEdits(incoming.uploadEdits) || hasEdits(data.uploadEdits)) throw new Forbidden(req.t)
  if (operation === 'update' && req.file) throw new Forbidden(req.t)
  const saved = operation === 'update' && incoming.id !== undefined
    // The real form sends generated URL/thumbnail/size URL fields too. Compare
    // against the same computed document, not only the raw SQL columns.
    ? await req.payload.findByID({ collection: 'media', id: Number(incoming.id), locale: 'all', fallbackLocale: false, depth: 0, overrideAccess: true, disableErrors: true, req: nestedRequest(req) }) as unknown as Record<string, unknown> | null
    : null
  for (const [key, value] of Object.entries(data)) {
    if (textKeys.has(key) || key === 'file' && operation === 'create') continue
    if (key === 'uploadEdits' && !hasEdits(value)) continue
    if (operation === 'create' && ['focalX', 'focalY'].includes(key) && (value === 50 || value == null)) continue
    if (saved && sameValue(value, saved[key])) continue
    // Bulk updates have no single original: no metadata is allowed in that case.
    throw new Forbidden(req.t)
  }
  return args
}
