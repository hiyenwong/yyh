import type { CollectionBeforeOperationHook, PayloadRequest } from 'payload'
import {
  defaultLockWatchdogMs,
  holdWriteLock,
  releaseWriteLock,
  writeTargetKey,
  type WriteTarget,
} from '../payload/serialized-write'

// Per-media.id FIFO write lock backed directly by HIY-78's `src/lib/payload/serialized-write.ts`.
// All writers targeting `collection:media:<id>` share the exact same in-process `writeQueues` map
// and `req.context.hiy78WriteLock` re-entry state across `Media` hooks and `language-pair.ts`.

export { defaultLockWatchdogMs as defaultMediaLockWatchdogMs, holdWriteLock, releaseWriteLock, writeTargetKey }
export type { WriteTarget }

export interface WriteLockAdapter {
  writeTargetKey: (target: WriteTarget) => string
  holdWriteLock: (req: PayloadRequest, target: WriteTarget, watchdogMs?: number) => Promise<() => void>
  releaseWriteLock: (req: PayloadRequest) => void
}

type FinallyCallback = () => void | Promise<void>
const finallyContextKey = '__hiy73Finally'

export const defaultMediaWriteLockAdapter: WriteLockAdapter = {
  writeTargetKey,
  holdWriteLock,
  releaseWriteLock,
}

export function registerOperationFinally(req: PayloadRequest, callback: FinallyCallback): void {
  const context = req.context as Record<string, unknown>
  const list = (context[finallyContextKey] as FinallyCallback[] | undefined) ?? []
  list.push(callback)
  context[finallyContextKey] = list
}

export function parseNumericDocId(rawId: unknown): number | undefined {
  const id = typeof rawId === 'number' ? rawId : typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : undefined
  return id !== undefined && Number.isSafeInteger(id) ? id : undefined
}

export function createAcquireMediaWriteLock(adapter: WriteLockAdapter = defaultMediaWriteLockAdapter): CollectionBeforeOperationHook {
  return async ({ args, collection, operation, req }) => {
    const isMutatingById = operation === 'update' || operation === 'updateByID' || operation === 'delete' || operation === 'deleteByID'
    if (!isMutatingById || req.context.isPairWrite || req.context.isMediaCompensation) return args
    const id = parseNumericDocId((args as { id?: unknown }).id)
    if (id === undefined) return args
    const release = await adapter.holdWriteLock(req, { collection: collection.slug, id })
    registerOperationFinally(req, () => {
      release()
      adapter.releaseWriteLock(req)
    })
    return args
  }
}

export const acquireMediaWriteLock: CollectionBeforeOperationHook = createAcquireMediaWriteLock()
