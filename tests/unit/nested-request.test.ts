import { describe, expect, it } from 'vitest'
import type { PayloadRequest } from 'payload'
import { nestedRequest } from '../../src/fields/publishing'
import { nestedPairRequest } from '../../src/fields/language-pair'

describe('nestedRequest and nestedPairRequest upload isolation', () => {
  const makeOuterReq = () => {
    const uploadEdits = {
      crop: { x: 0, y: 0, width: 50, height: 50 },
      widthInPixels: 1200,
      heightInPixels: 800,
      focalPoint: { x: 50, y: 50 },
    }
    const file = {
      name: 'plate.png',
      data: Buffer.from('original-bytes'),
      size: 14,
      mimetype: 'image/png',
    }
    const payloadUploadSizes = {
      thumbnail: Buffer.from('thumb-bytes'),
    }
    const req = {
      locale: 'zh',
      fallbackLocale: false,
      payloadDataLoader: { id: 'outer-loader' },
      context: { outerKey: true },
      query: { locale: 'zh', draft: 'false', uploadEdits },
      file,
      payloadUploadSizes,
    } as unknown as PayloadRequest
    return { req, uploadEdits, file, payloadUploadSizes }
  }

  it('strips uploadEdits and isolates file and payloadUploadSizes in nestedRequest without mutating outer req', () => {
    const { req, uploadEdits, file, payloadUploadSizes } = makeOuterReq()
    const nested = nestedRequest(req)

    expect(nested.query).toEqual({ locale: 'zh', draft: 'false' })
    expect(nested.query).not.toHaveProperty('uploadEdits')
    expect(nested.file).toBeUndefined()
    expect(nested.payloadUploadSizes).toBeUndefined()
    expect('file' in nested).toBe(false)
    expect('payloadUploadSizes' in nested).toBe(false)

    // Payload's local update sets `req.file = file ?? await getFileByPath(filePath)` (undefined).
    nested.file = undefined
    nested.payloadUploadSizes = { card: Buffer.from('nested-card') }
    nested.query.depth = 0

    expect(req.file).toBe(file)
    expect(req.payloadUploadSizes).toBe(payloadUploadSizes)
    expect(req.query.uploadEdits).toBe(uploadEdits)
    expect(req.query.depth).toBeUndefined()
  })

  it('isolates context and upload state in nestedPairRequest without leaking into outer req', () => {
    const { req, uploadEdits, file, payloadUploadSizes } = makeOuterReq()
    const nested = nestedPairRequest(req, { isPairWrite: true })

    expect(nested.context).toEqual({ isPairWrite: true })
    expect(nested.query).not.toHaveProperty('uploadEdits')
    expect(nested.file).toBeUndefined()
    expect(nested.payloadUploadSizes).toBeUndefined()

    nested.file = undefined
    nested.payloadUploadSizes = {}
    nested.context.extra = 'nested-only'

    expect(req.context).toEqual({ outerKey: true })
    expect(req.file).toBe(file)
    expect(req.payloadUploadSizes).toBe(payloadUploadSizes)
    expect(req.query.uploadEdits).toBe(uploadEdits)
  })
})
