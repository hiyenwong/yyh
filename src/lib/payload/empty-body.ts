import { APIError, Forbidden, type CollectionBeforeOperationHook, type CollectionConfig, type GlobalBeforeOperationHook, type GlobalConfig, type PayloadRequest } from 'payload'
import { adminMessage } from '../../i18n/admin'
import { releaseWriteLock } from './serialized-write'

// HIY-113: Payload reads a body only when its Content-Type names it. A write with an empty body and no type
// therefore has no data at all, and Payload 3.94.2 fails on it with a 500 (`data._status` of undefined).
// Such a request is refused with 400. It is not read as `{}`: an update that names no status takes the waiting
// draft's, which removes a published quote from the website. Someone who means that sends `{}` as JSON.
//
// A body that holds something is left alone, as before.
//
// Not covered: with ?publishAllLocales=true or ?unpublishAllLocales=true Payload reads the data before any
// beforeOperation hook runs, so such a request still answers 500.

async function hasNoContent(req: PayloadRequest): Promise<boolean> {
  if (!req.body) return true
  const length = req.headers.get('Content-Length')
  if (length !== null) return length === '0'
  if (req.bodyUsed) return false
  // No declared length: look only as far as the first byte.
  const reader = req.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return true
      if (value.byteLength) return false
    }
  } finally {
    await reader.cancel()
  }
}

type Access = (args: { id?: number | string; req: PayloadRequest }) => unknown
type Entity = { access?: { create?: Access; update?: Access } }

// A collection frees its record lock itself once the failure is handled, and must keep it until then: the
// media rollback runs under it. A global has no hook that runs after a failure, so its lock is freed here.
export const refuseEmptyBody: CollectionBeforeOperationHook & GlobalBeforeOperationHook = async (options) => {
  const { args, operation, overrideAccess, req } = options
  const { data, id } = args as { data?: unknown; id?: number | string }
  if ((operation !== 'create' && operation !== 'update') || data !== undefined || req.payloadAPI === 'local') return args
  const isGlobal = !('collection' in options)
  try {
    if (!await hasNoContent(req)) return args
    // Payload checks access after this hook, so ask first: someone who may not write is told that, with 403.
    const { access } = ('collection' in options ? options.collection : options.global) as Entity
    const rule = access?.[operation]
    const isAllowed = overrideAccess || Boolean(rule ? await rule({ id, req }) : req.user)
    if (!isAllowed) throw new Forbidden(req.t)
    throw new APIError(adminMessage(req.i18n.language,
      'Empty request body. Send JSON data; for a deliberate empty update send {} with Content-Type: application/json.',
      '空请求体，请提供 JSON 数据；如需显式空更新请发送带 Content-Type: application/json 的 {}。'), 400, undefined, true)
  } catch (err) {
    if (isGlobal) releaseWriteLock(req)
    throw err
  }
}

// Added last, so the permission guards of a collection or global still run first.
export function withEmptyBodyRefusal(collection: CollectionConfig): CollectionConfig {
  return { ...collection, hooks: { ...collection.hooks, beforeOperation: [...(collection.hooks?.beforeOperation ?? []), refuseEmptyBody] } }
}

export function withEmptyGlobalBodyRefusal(global: GlobalConfig): GlobalConfig {
  return { ...global, hooks: { ...global.hooks, beforeOperation: [...(global.hooks?.beforeOperation ?? []), refuseEmptyBody] } }
}
