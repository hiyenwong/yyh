import { describe, expect, it, vi } from 'vitest'
import { APIError, type PayloadRequest } from 'payload'
import {
  acquireMediaWriteLock,
  createAcquireMediaWriteLock,
  holdWriteLock,
  parseNumericDocId,
  registerOperationFinally,
  releaseWriteLock,
  writeTargetKey,
} from '../../src/lib/media/media-write-lock'
import { captureMediaRollbackSnapshot, recordCreatedMediaId } from '../../src/lib/media/media-rollback'
import {
  holdWriteLock as serializedHoldWriteLock,
  isLockHeldByRequest,
  releaseWriteLock as serializedReleaseWriteLock,
  withSerializedWrite,
  writeTargetKey as serializedWriteTargetKey,
} from '../../src/lib/payload/serialized-write'

function makeReq(overrides: Partial<PayloadRequest> = {}): PayloadRequest {
  return {
    context: {},
    payload: {
      logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
      db: {},
    },
    ...overrides,
  } as unknown as PayloadRequest
}

describe('media-write-lock (shared with HIY-78 serialized-write.ts)', () => {
  it('delegates directly to serialized-write.ts primitives and shares one in-process queue for collection:media:<id>', async () => {
    expect(holdWriteLock).toBe(serializedHoldWriteLock)
    expect(releaseWriteLock).toBe(serializedReleaseWriteLock)
    expect(writeTargetKey).toBe(serializedWriteTargetKey)
    expect(writeTargetKey({ collection: 'media', id: 42 })).toBe('collection:media:42')
    expect(parseNumericDocId(42)).toBe(42)
    expect(parseNumericDocId('42')).toBe(42)
    expect(parseNumericDocId('abc')).toBeUndefined()
    expect(parseNumericDocId(undefined)).toBeUndefined()

    // 1. Media beforeOperation lock blocks a concurrent serialized-write.ts caller on the same media ID.
    const key = writeTargetKey({ collection: 'media', id: 9101 })
    const events: string[] = []
    const mediaReq = makeReq()
    await acquireMediaWriteLock({ args: { id: 9101 }, collection: { slug: 'media' }, operation: 'update', req: mediaReq } as never)
    expect(isLockHeldByRequest(mediaReq, key)).toBe(true)
    events.push('media-lock-acquired')

    // Same-request re-entry via withSerializedWrite (as used by savePairedText) must NOT deadlock.
    await withSerializedWrite(key, async () => {
      events.push('same-req-reentered')
    }, mediaReq)

    // Independent concurrent caller on the same key must wait until mediaReq releases.
    const concurrentPromise = withSerializedWrite(key, async () => {
      events.push('concurrent-serialized-write-entered')
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(events).toEqual(['media-lock-acquired', 'same-req-reentered'])

    const finallyCallbacks = (mediaReq.context as Record<string, unknown>).__hiy73Finally as (() => void)[]
    expect(finallyCallbacks).toHaveLength(1)
    finallyCallbacks[0]()
    events.push('media-lock-released')
    await concurrentPromise
    expect(events).toEqual([
      'media-lock-acquired',
      'same-req-reentered',
      'media-lock-released',
      'concurrent-serialized-write-entered',
    ])

    // 2. Reverse direction: serialized-write.ts holding the key blocks acquireMediaWriteLock on the same media ID.
    const reverseKey = writeTargetKey({ collection: 'media', id: 9102 })
    const reverseEvents: string[] = []
    let releaseOuter!: () => void
    const outerGate = new Promise<void>((r) => {
      releaseOuter = r
    })
    const outerRun = withSerializedWrite(reverseKey, async () => {
      reverseEvents.push('serialized-outer-entered')
      await outerGate
      reverseEvents.push('serialized-outer-exiting')
    })
    await Promise.resolve()
    const waitingMediaReq = makeReq()
    const waitingHook = Promise.resolve(
      acquireMediaWriteLock({ args: { id: 9102 }, collection: { slug: 'media' }, operation: 'update', req: waitingMediaReq } as never),
    ).then(() => {
      reverseEvents.push('media-hook-entered')
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(reverseEvents).toEqual(['serialized-outer-entered'])
    releaseOuter()
    await Promise.all([outerRun, waitingHook])
    ;((waitingMediaReq.context as Record<string, unknown>).__hiy73Finally as (() => void)[])[0]()
    expect(reverseEvents).toEqual([
      'serialized-outer-entered',
      'serialized-outer-exiting',
      'media-hook-entered',
    ])
  })

  it('skips non-mutating, pair-write, or non-numeric requests and supports custom adapter injection', async () => {
    const adapter = {
      writeTargetKey,
      holdWriteLock: vi.fn(async () => vi.fn()),
      releaseWriteLock: vi.fn(),
    }
    const hook = createAcquireMediaWriteLock(adapter)
    const req = makeReq()
    await hook({ args: { id: 1 }, collection: { slug: 'media' }, operation: 'read', req } as never)
    await hook({ args: { id: 'bad' }, collection: { slug: 'media' }, operation: 'update', req } as never)
    await hook({ args: { id: 1 }, collection: { slug: 'media' }, operation: 'update', req: makeReq({ context: { isPairWrite: true } }) } as never)
    expect(adapter.holdWriteLock).not.toHaveBeenCalled()

    const reqOk = makeReq()
    await hook({ args: { id: 7 }, collection: { slug: 'media' }, operation: 'update', req: reqOk } as never)
    expect(adapter.holdWriteLock).toHaveBeenCalledTimes(1)
    const finallyCallbacks = (reqOk.context as Record<string, unknown>).__hiy73Finally as (() => void)[]
    expect(finallyCallbacks).toHaveLength(1)
    finallyCallbacks[0]()
    expect(adapter.releaseWriteLock).toHaveBeenCalledWith(reqOk)

    const reqFin = makeReq()
    const cb = vi.fn()
    registerOperationFinally(reqFin, cb)
    expect(((reqFin.context as Record<string, unknown>).__hiy73Finally as unknown[]).length).toBe(1)
  })
})

describe('media-rollback edge cases', () => {
  it('logs HIY73_MEDIA_COMPENSATION_FAILED and preserves created files when update or create compensation fails', async () => {
    const execute = vi
      .fn()
      // Initial snapshot read: media + media_locales
      .mockResolvedValueOnce({ columns: ['id', 'filename'], rows: [{ id: 1, filename: 'old.png' }] })
      .mockResolvedValueOnce({ columns: ['id', '_locale', '_parent_id', 'alt'], rows: [{ id: 10, _locale: 'zh', _parent_id: 1, alt: '旧' }] })
      // Compensation read fails with disk error
      .mockRejectedValueOnce(new Error('SQLITE_IOERR'))
    const connect = vi.fn().mockRejectedValue(new Error('reconnect failed'))
    const req = makeReq({
      payload: {
        logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
        db: { client: { execute, close: vi.fn() }, connect },
      } as never,
    })

    await captureMediaRollbackSnapshot({ args: { id: 1 }, operation: 'update', req } as never)
    const rollback = (req.context as Record<string, unknown>).__hiy73Rollback as (err: unknown, info: { hadTransaction: boolean }) => Promise<boolean>
    // Skips when an outer DB transaction owns rollback
    expect(await rollback(new Error('tx err'), { hadTransaction: true })).toBe(false)
    // Fails compensation when eviction/SQLite errors -> preserves newly created files & logs alert
    const preserve = await rollback(new Error('downstream failure'), { hadTransaction: false })
    expect(preserve).toBe(true)
    expect((req.context as Record<string, unknown>).__payloadPreserveCreatedFilesOnError).toBe(true)
    expect(req.payload.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ hiy73Event: 'HIY73_MEDIA_COMPENSATION_FAILED', operation: 'update' }),
    )

    // Create compensation failure path
    const createExecute = vi.fn().mockRejectedValue(new Error('SQLITE_FULL'))
    const reqCreate = makeReq({
      payload: {
        logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
        db: { client: { execute: createExecute, close: vi.fn() } },
      } as never,
    })
    await captureMediaRollbackSnapshot({ args: {}, operation: 'create', req: reqCreate } as never)
    recordCreatedMediaId({ doc: { id: 99 }, operation: 'create', req: reqCreate } as never)
    const createRollback = (reqCreate.context as Record<string, unknown>).__hiy73Rollback as (err: unknown, info: { hadTransaction: boolean }) => Promise<boolean>
    const preserveCreate = await createRollback(new APIError('validation', 400), { hadTransaction: false })
    expect(preserveCreate).toBe(true)
    expect((reqCreate.context as Record<string, unknown>).__payloadPreserveCreatedFilesOnError).toBe(true)
    expect(reqCreate.payload.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ hiy73Event: 'HIY73_MEDIA_COMPENSATION_FAILED', operation: 'create' }),
    )
  })
})
