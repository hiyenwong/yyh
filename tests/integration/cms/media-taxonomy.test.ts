import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { validateUpload } from '../../../src/lib/media/validate-upload'

describe('managed media and taxonomy', () => {
  let cms: Payload

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it.each([
    ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'], ['avif', 'image/avif'],
  ] as const)('accepts and decodes %s', async (format, mimetype) => {
    const data = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#68665c' } })
      .toFormat(format).toBuffer()
    const validated = await validateUpload({ data, mimetype, name: `art.${format}`, size: data.length })
    await expect(sharp(validated.data).metadata()).resolves.toMatchObject({ width: 32, height: 24 })
    await expect(validateUpload({ data, mimetype, name: '../art.jpg', size: data.length })).rejects.toThrow()
    await expect(validateUpload({ data, mimetype: 'image/svg+xml', name: 'art.svg', size: data.length })).rejects.toThrow()
    await expect(validateUpload({ data, mimetype, name: 'art.jpg', size: 21 * 1024 * 1024 })).rejects.toThrow()
    await expect(validateUpload({
      data: Buffer.from('<html>'), mimetype, name: 'art.jpg', size: 6,
    })).rejects.toThrow()
  })

  it('persists derivatives and rights metadata', async () => {
    const data = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#68665c' } })
      .jpeg().toBuffer()
    const file = { data, mimetype: 'image/jpeg', name: 'art.jpg', size: data.length }
    // Rights information is optional; the description of the image is not.
    await expect(cms.create({ collection: 'media', file, data: { credit: 'Studio', copyright: 'Studio' } as never })).rejects.toThrow()
    const bare = await cms.create({ collection: 'media', file, locale: 'en', data: { alt: 'Artwork' } })
    expect(bare).toMatchObject({ credit: null, copyright: null })
    await cms.delete({ collection: 'media', id: bare.id })
    const media = await cms.create({
      collection: 'media', file, locale: 'en',
      data: { alt: 'Artwork', credit: 'Studio', copyright: 'Artist estate' },
    })
    expect(media).toMatchObject({
      width: 2000, height: 1000, sizes: { thumbnail: { width: 480 }, card: { width: 960 }, detail: { width: 1920 } },
    })
    await cms.update({ collection: 'media', id: media.id, locale: 'zh', data: { alt: '作品' } })
    const translated = await cms.findByID({ collection: 'media', id: media.id, locale: 'zh' })
    expect(translated.alt).toBe('作品')
  })

  it('enforces unique slugs within each taxonomy kind', async () => {
    const data = { kind: 'genre', slug: 'oil', name: 'Oil' } as const
    await cms.create({ collection: 'taxonomyTerms', data })
    await expect(cms.create({ collection: 'taxonomyTerms', data })).rejects.toThrow()
    await expect(cms.create({
      collection: 'taxonomyTerms', data: { ...data, kind: 'medium' },
    })).resolves.toMatchObject({ kind: 'medium', slug: 'oil' })
  })

  it('updates derivatives and focal point without changing the linked media identity', async () => {
    const data = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#666' } })
      .png().toBuffer()
    const original = await cms.create({
      collection: 'media',
      file: { data, size: data.length, name: 'original.png', mimetype: 'image/png' },
      data: { alt: 'Archive image', credit: 'Studio', copyright: 'Studio' },
    })
    const item = await cms.create({
      collection: 'artworks', draft: true, data: { title: 'Work with replacement image', images: [original.id] },
    })
    const replacement = await sharp({ create: { width: 1000, height: 500, channels: 3, background: '#444' } })
      .webp().toBuffer()
    await cms.update({
      collection: 'media', id: original.id,
      file: { data: replacement, size: replacement.length, name: 'replacement.webp', mimetype: 'image/webp' },
      data: { alt: 'Replacement image', focalX: 25, focalY: 75 },
    })
    const linked = await cms.findByID({ collection: 'artworks', id: item.id, draft: true, depth: 1 })
    expect(linked.images).toMatchObject([{
      id: original.id, alt: 'Replacement image', credit: 'Studio', copyright: 'Studio',
      width: 1000, height: 500, focalX: 25, focalY: 75, sizes: { card: { width: 960, height: 480 } },
    }])
  })
})
