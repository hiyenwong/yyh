import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { DELETE, GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Awaited<ReturnType<typeof getPayloadClient>>
let token = ''
const origin = 'http://localhost:3000'

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'hiy73-404-admin@example.test', password: 'temporary-local-test-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'admin' } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

const dir = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)

const plate = async (name: string, color = '#667788') => {
  const data = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: color } }).png().toBuffer()
  return { name, data, size: data.length, mimetype: 'image/png' }
}

type StoredMedia = {
  id: number
  filename?: string | null
  width?: number | null
  height?: number | null
  sizes?: Record<string, { filename?: string | null }>
}

const fileNames = (doc: StoredMedia): string[] => [
  doc.filename,
  ...Object.values(doc.sizes ?? {}).map((size) => size.filename),
].filter((name): name is string => typeof name === 'string' && name.length > 0)

const getMediaFile = (rawFilename: string, extraHeaders?: Record<string, string>) => {
  const url = new URL(`/api/media/file/${rawFilename}`, origin)
  return GET(
    new Request(url, { headers: { Origin: origin, ...extraHeaders } }),
    { params: Promise.resolve({ slug: ['media', 'file', decodeURIComponent(rawFilename)] }) },
  )
}

async function seedMedia(name: string) {
  return await cms.create({
    collection: 'media',
    locale: 'zh',
    data: { alt: '初始替代文字', _other_alt: 'Initial alt', credit: 'Studio', copyright: 'Studio' } as never,
    file: await plate(name),
  }) as unknown as StoredMedia
}

describe('missing media file GET 404 semantics (HIY-73 Phase 2A M1)', () => {
  it('serves existing media files (200 and 206 Range) with zero database queries on the hot path', async () => {
    const doc = await seedMedia('hot-path.png')
    const names = fileNames(doc)
    expect(names.length).toBe(4)

    const findOneSpy = vi.spyOn(cms.db, 'findOne')
    const findSpy = vi.spyOn(cms.db, 'find')
    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      for (const name of names) {
        const res = await getMediaFile(name)
        expect(res.status, name).toBe(200)
        expect(res.headers.get('Accept-Ranges')).toBe('bytes')
        expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
      }

      const rangeRes = await getMediaFile(doc.filename!, { Range: 'bytes=0-99' })
      expect(rangeRes.status).toBe(206)
      expect(rangeRes.headers.get('Content-Range')).toMatch(/^bytes 0-99\/\d+$/)
      expect((await rangeRes.arrayBuffer()).byteLength).toBe(100)

      expect(findOneSpy).not.toHaveBeenCalled()
      expect(findSpy).not.toHaveBeenCalled()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      findOneSpy.mockRestore()
      findSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })

  it('returns 404 with Cache-Control: no-store and no logger.error for old filenames after replacement', async () => {
    const before = await seedMedia('replace-old.png')
    const oldNames = fileNames(before)
    expect(oldNames.length).toBe(4)

    const replacement = await plate('replace-new.png', '#aa3344')
    const form = new FormData()
    form.set('_payload', JSON.stringify({ alt: '替换后中文' }))
    form.set('file', new Blob([new Uint8Array(replacement.data)], { type: 'image/png' }), replacement.name)

    const patchRes = await PATCH(
      new Request(new URL(`/api/media/${before.id}?locale=zh`, origin), {
        method: 'PATCH',
        body: form,
        headers: { Origin: origin, Authorization: `JWT ${token}` },
      }),
      { params: Promise.resolve({ slug: ['media', String(before.id)] }) },
    )
    expect(patchRes.status).toBe(200)

    const after = await cms.findByID({ collection: 'media', id: before.id, depth: 0 }) as unknown as StoredMedia
    const newNames = fileNames(after)
    expect(newNames.length).toBe(4)

    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      for (const oldName of oldNames) {
        const res = await getMediaFile(oldName)
        expect(res.status, oldName).toBe(404)
        expect(res.headers.get('Cache-Control'), oldName).toBe('no-store')
        expect(await res.json()).toEqual({ errors: [{ message: 'Not Found' }] })
      }
      expect(errorSpy).not.toHaveBeenCalled()

      for (const newName of newNames) {
        const res = await getMediaFile(newName)
        expect(res.status, newName).toBe(200)
      }
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('returns 404 with Cache-Control: no-store and no logger.error for removed derived filenames after crop', async () => {
    const before = await seedMedia('crop-old.png')
    const oldNames = fileNames(before)
    expect(oldNames.length).toBe(4)

    // Crop 2400x1600 to 1200x1200 (1:1 aspect ratio). With HIY-73 Phase 2B immutable crop filenames,
    // all 4 old files (original + 480x320, 960x640, 1920x1280) are superseded and return 404 (G02).
    const cropQuery = 'locale=zh&uploadEdits[crop][x]=0&uploadEdits[crop][y]=0&uploadEdits[crop][width]=50&uploadEdits[crop][height]=75&uploadEdits[widthInPixels]=1200&uploadEdits[heightInPixels]=1200&uploadEdits[focalPoint][x]=50&uploadEdits[focalPoint][y]=50'
    const patchRes = await PATCH(
      new Request(new URL(`/api/media/${before.id}?${cropQuery}`, origin), {
        method: 'PATCH',
        body: JSON.stringify({ alt: '裁剪后中文' }),
        headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` },
      }),
      { params: Promise.resolve({ slug: ['media', String(before.id)] }) },
    )
    expect(patchRes.status).toBe(200)

    const after = await cms.findByID({ collection: 'media', id: before.id, depth: 0 }) as unknown as StoredMedia
    expect([after.width, after.height]).toEqual([1200, 1200])
    const currentNames = new Set(fileNames(after))
    const removedNames = oldNames.filter((name) => !currentNames.has(name))
    expect(removedNames.length).toBe(4)

    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      for (const removed of removedNames) {
        const res = await getMediaFile(removed)
        expect(res.status, removed).toBe(404)
        expect(res.headers.get('Cache-Control'), removed).toBe('no-store')
        expect(await res.json()).toEqual({ errors: [{ message: 'Not Found' }] })
      }
      expect(errorSpy).not.toHaveBeenCalled()

      for (const current of currentNames) {
        const res = await getMediaFile(current)
        expect(res.status, current).toBe(200)
      }
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('returns 404 with Cache-Control: no-store and no logger.error for all filenames after media deletion', async () => {
    const before = await seedMedia('delete-old.png')
    const oldNames = fileNames(before)
    expect(oldNames.length).toBe(4)

    const delRes = await DELETE(
      new Request(new URL(`/api/media/${before.id}`, origin), {
        method: 'DELETE',
        headers: { Origin: origin, Authorization: `JWT ${token}` },
      }),
      { params: Promise.resolve({ slug: ['media', String(before.id)] }) },
    )
    expect(delRes.status).toBe(200)

    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      for (const name of oldNames) {
        const res = await getMediaFile(name)
        expect(res.status, name).toBe(404)
        expect(res.headers.get('Cache-Control'), name).toBe('no-store')
        expect(await res.json()).toEqual({ errors: [{ message: 'Not Found' }] })
      }
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('returns 404 with Cache-Control: no-store and no logger.error for non-existent paths', async () => {
    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      for (const raw of ['never-existed.png', '%E6%B5%8B%E8%AF%95.png', 'missing%20image.png']) {
        const res = await getMediaFile(raw)
        expect(res.status, raw).toBe(404)
        expect(res.headers.get('Cache-Control'), raw).toBe('no-store')
        expect(await res.json()).toEqual({ errors: [{ message: 'Not Found' }] })
      }
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('keeps path traversal rejections (403/400) intact', async () => {
    const traversal = await getMediaFile('..%2Fyyh.db')
    expect(traversal.status).toBe(403)

    const absolute = await getMediaFile('%2Fetc%2Fpasswd')
    expect(absolute.status).toBe(400)
  })

  it('keeps HTTP 500 and logger.error when disk file is missing while DB still references original or size', async () => {
    const doc = await seedMedia('corrupted-disk.png')
    const thumb = doc.sizes?.thumbnail?.filename
    expect(doc.filename).toBeTruthy()
    expect(thumb).toBeTruthy()

    await unlink(join(dir(), doc.filename!))
    await unlink(join(dir(), thumb!))

    const errorSpy = vi.spyOn(cms.logger, 'error').mockImplementation(() => undefined)
    try {
      const origRes = await getMediaFile(doc.filename!)
      expect(origRes.status).toBe(500)
      expect(await origRes.json()).toEqual({ errors: [{ message: 'Something went wrong.' }] })

      const thumbRes = await getMediaFile(thumb!)
      expect(thumbRes.status).toBe(500)
      expect(await thumbRes.json()).toEqual({ errors: [{ message: 'Something went wrong.' }] })

      expect(errorSpy).toHaveBeenCalledTimes(2)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
