import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PayloadRequest } from 'payload'
import { handleMissingMediaFile } from '../../src/lib/media/missing-file-handler'

describe('handleMissingMediaFile', () => {
  let staticDir: string

  beforeAll(() => {
    staticDir = mkdtempSync(join(tmpdir(), 'yyh-missing-media-'))
    writeFileSync(join(staticDir, 'present.png'), Buffer.from('png-bytes'))
  })

  afterAll(() => {
    rmSync(staticDir, { recursive: true, force: true })
  })

  function makeReq(options?: {
    findOneResult?: unknown
    staticDir?: string
    imageSizes?: { name: string }[]
    upload?: unknown
    origin?: string
  }) {
    const findOne = vi.fn().mockResolvedValue(options?.findOneResult ?? null)
    const error = vi.fn()
    const headers = new Headers()
    if (options?.origin) headers.set('Origin', options.origin)
    const req = {
      headers,
      payload: {
        config: { cors: options?.origin ? [options.origin] : undefined },
        logger: { error },
        db: { findOne },
        collections: {
          media: {
            config: {
              slug: 'media',
              upload: options && 'upload' in options
                ? options.upload
                : {
                    staticDir: options?.staticDir ?? staticDir,
                    imageSizes: options?.imageSizes ?? [{ name: 'thumbnail' }, { name: 'card' }, { name: 'detail' }],
                  },
            },
          },
        },
      },
    } as unknown as PayloadRequest
    return { req, findOne, error }
  }

  it('returns undefined without querying the database when the file exists on disk', async () => {
    const { req, findOne, error } = makeReq()
    const result = await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'present.png' },
    })
    expect(result).toBeUndefined()
    expect(findOne).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('returns 404 with Cache-Control: no-store and no logger.error when disk file is missing and unreferenced in DB', async () => {
    const { req, findOne, error } = makeReq({ findOneResult: null, origin: 'http://localhost:3000' })
    const result = await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'old-replaced-480x320.png' },
    })
    expect(result).toBeInstanceOf(Response)
    if (!(result instanceof Response)) throw new Error('expected Response')
    expect(result.status).toBe(404)
    expect(result.headers.get('Cache-Control')).toBe('no-store')
    expect(result.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    expect(await result.json()).toEqual({ errors: [{ message: 'Not Found' }] })
    expect(findOne).toHaveBeenCalledWith({
      collection: 'media',
      req,
      where: {
        or: [
          { filename: { equals: 'old-replaced-480x320.png' } },
          { 'sizes.thumbnail.filename': { equals: 'old-replaced-480x320.png' } },
          { 'sizes.card.filename': { equals: 'old-replaced-480x320.png' } },
          { 'sizes.detail.filename': { equals: 'old-replaced-480x320.png' } },
        ],
      },
    })
    expect(error).not.toHaveBeenCalled()
  })

  it('falls through (returns undefined) when disk file is missing but still referenced in DB', async () => {
    const { req, findOne } = makeReq({ findOneResult: { id: 1, filename: 'corrupted.png' } })
    const result = await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'corrupted.png' },
    })
    expect(result).toBeUndefined()
    expect(findOne).toHaveBeenCalledTimes(1)
  })

  it('falls through without extra DB query when checkFileAccess already resolved doc', async () => {
    const { req, findOne } = makeReq()
    const result = await handleMissingMediaFile(req, {
      doc: { id: 7 } as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'missing.png' },
    })
    expect(result).toBeUndefined()
    expect(findOne).not.toHaveBeenCalled()
  })

  it('falls through without DB query for out-of-directory paths, missing upload config, or non-ENOENT errors', async () => {
    const { req, findOne } = makeReq()
    expect(await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: '../escape.png' },
    })).toBeUndefined()
    expect(await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: '/etc/passwd' },
    })).toBeUndefined()
    expect(await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: '' },
    })).toBeUndefined()
    // ENOTDIR: treating an existing file as a directory
    expect(await handleMissingMediaFile(req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'present.png/child.png' },
    })).toBeUndefined()

    const noUpload = makeReq({ upload: false })
    expect(await handleMissingMediaFile(noUpload.req, {
      doc: undefined as never,
      headers: new Headers(),
      params: { collection: 'media', filename: 'missing.png' },
    })).toBeUndefined()

    expect(findOne).not.toHaveBeenCalled()
    expect(noUpload.findOne).not.toHaveBeenCalled()
  })
})
