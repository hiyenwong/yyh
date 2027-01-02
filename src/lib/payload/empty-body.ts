import type { CollectionBeforeOperationHook, CollectionConfig, GlobalBeforeOperationHook, GlobalConfig, PayloadRequest } from 'payload'

// HIY-113: Payload reads a body only when its Content-Type names it. A write with an empty body and no type
// therefore has no data at all, and Payload 3.94.2 fails on it with a 500 (`data._status` of undefined).
// Such a request is treated as the empty JSON object it would be with the header.
//
// A body that holds something is left alone: defaulting it would drop what was sent and answer success.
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

export const defaultEmptyBody: CollectionBeforeOperationHook & GlobalBeforeOperationHook = async ({ args, operation, req }) => {
  if ((operation !== 'create' && operation !== 'update') || (args as { data?: unknown }).data !== undefined) return args
  return await hasNoContent(req) ? { ...args, data: {} } : args
}

// Added last, so the permission guards of a collection or global still run first.
export function withEmptyBodyDefault(collection: CollectionConfig): CollectionConfig {
  return { ...collection, hooks: { ...collection.hooks, beforeOperation: [...(collection.hooks?.beforeOperation ?? []), defaultEmptyBody] } }
}

export function withEmptyGlobalBodyDefault(global: GlobalConfig): GlobalConfig {
  return { ...global, hooks: { ...global.hooks, beforeOperation: [...(global.hooks?.beforeOperation ?? []), defaultEmptyBody] } }
}
