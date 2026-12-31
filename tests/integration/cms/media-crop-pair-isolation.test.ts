import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import sharp from 'sharp'
import { GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Awaited<ReturnType<typeof getPayloadClient>>
let token = ''
const origin = 'http://localhost:3000'

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'hiy73-m2-admin@example.test', password: 'temporary-local-test-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'admin' } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

const dir = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)

// Four-quadrant 2400x1600 synthetic plate so any unintended second crop is detectable by both dimensions and pixels.
async function quadrantPlate(name: string) {
  const data = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#224466' } })
    .composite([
      {
        input: await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#cc4422' } }).png().toBuffer(),
        left: 1200,
        top: 800,
      },
    ])
    .png()
    .toBuffer()
  return { name, data, size: data.length, mimetype: 'image/png' }
}

type StoredMedia = {
  id: number
  filename?: string | null
  width?: number | null
  height?: number | null
  alt?: Record<string, string | null>
  sizes?: Record<string, { filename?: string | null }>
}

describe('nestedPairRequest uploadEdits and req.file isolation (HIY-73 Phase 2A M2)', () => {
  it('crops exactly once when a single save both crops an image and edits the paired language', async () => {
    const created = await cms.create({
      collection: 'media',
      locale: 'zh',
      data: { alt: '原中文', _other_alt: 'Original English', credit: 'Studio', copyright: 'Studio' } as never,
      file: await quadrantPlate('crop-with-pair.png'),
    }) as unknown as StoredMedia
    const oldDetail = created.sizes?.detail?.filename
    expect(oldDetail).toBeTruthy()

    // Crop bottom-right quadrant (50%..100% -> 1200x800, red #cc4422) AND edit _other_alt in the same request.
    const cropQuery = 'locale=zh&uploadEdits[crop][x]=50&uploadEdits[crop][y]=50&uploadEdits[crop][width]=50&uploadEdits[crop][height]=50&uploadEdits[widthInPixels]=1200&uploadEdits[heightInPixels]=800&uploadEdits[focalPoint][x]=50&uploadEdits[focalPoint][y]=50'
    const res = await PATCH(
      new Request(new URL(`/api/media/${created.id}?${cropQuery}`, origin), {
        method: 'PATCH',
        body: JSON.stringify({
          alt: '裁剪后的中文',
          _orig_alt: '原中文',
          _other_alt: 'Cropped English',
          _base_alt: 'Original English',
        }),
        headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` },
      }),
      { params: Promise.resolve({ slug: ['media', String(created.id)] }) },
    )
    expect(res.status, await res.clone().text()).toBe(200)

    const saved = await cms.findByID({
      collection: 'media',
      id: created.id,
      locale: 'all',
      fallbackLocale: false,
      depth: 0,
    }) as unknown as StoredMedia

    expect(saved.alt).toMatchObject({ zh: '裁剪后的中文', en: 'Cropped English' })
    expect([saved.width, saved.height]).toEqual([1200, 800])

    // Confirm on-disk file dimensions and pixel color prove the crop ran once (not re-cropped to 600x400).
    const filePath = join(dir(), saved.filename!)
    const meta = await sharp(filePath).metadata()
    expect([meta.width, meta.height]).toEqual([1200, 800])
    const { data: pixel } = await sharp(filePath)
      .extract({ left: 10, top: 10, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect([pixel[0], pixel[1], pixel[2]]).toEqual([0xcc, 0x44, 0x22])

    // Removed 1920px detail size returns 404 + Cache-Control: no-store.
    const oldDetailRes = await GET(
      new Request(new URL(`/api/media/file/${oldDetail}`, origin), { headers: { Origin: origin } }),
      { params: Promise.resolve({ slug: ['media', 'file', oldDetail!] }) },
    )
    expect(oldDetailRes.status).toBe(404)
    expect(oldDetailRes.headers.get('Cache-Control')).toBe('no-store')
  })

  it('preserves outer req.file across the paired second-language write during file replacement', async () => {
    const created = await cms.create({
      collection: 'media',
      locale: 'zh',
      data: { alt: '原中文', _other_alt: 'Original English', credit: 'Studio', copyright: 'Studio' } as never,
      file: await quadrantPlate('replace-pair-origin.png'),
    }) as unknown as StoredMedia

    const observedOuterFiles: unknown[] = []
    const mediaHooks = cms.collections.media.config.hooks
    const originalAfterChange = mediaHooks.afterChange
    mediaHooks.afterChange = [
      ...originalAfterChange,
      ({ doc, req }) => {
        if (!req.context.isPairWrite) observedOuterFiles.push(req.file)
        return doc
      },
    ]

    try {
      const replacement = await quadrantPlate('replace-pair-new.png')
      const form = new FormData()
      form.set('_payload', JSON.stringify({
        alt: '新中文',
        _orig_alt: '原中文',
        _other_alt: 'Updated English',
        _base_alt: 'Original English',
      }))
      form.set('file', new Blob([new Uint8Array(replacement.data)], { type: 'image/png' }), replacement.name)

      const res = await PATCH(
        new Request(new URL(`/api/media/${created.id}?locale=zh`, origin), {
          method: 'PATCH',
          body: form,
          headers: { Origin: origin, Authorization: `JWT ${token}` },
        }),
        { params: Promise.resolve({ slug: ['media', String(created.id)] }) },
      )
      expect(res.status, await res.clone().text()).toBe(200)
      expect(observedOuterFiles).toHaveLength(1)
      expect(observedOuterFiles[0]).toMatchObject({ name: 'replace-pair-new.png', mimetype: 'image/png' })

      const saved = await cms.findByID({
        collection: 'media',
        id: created.id,
        locale: 'all',
        fallbackLocale: false,
        depth: 0,
      }) as unknown as StoredMedia
      expect(saved.alt).toMatchObject({ zh: '新中文', en: 'Updated English' })
      expect(saved.filename).not.toBe(created.filename)
    } finally {
      mediaHooks.afterChange = originalAfterChange
    }
  })
})
