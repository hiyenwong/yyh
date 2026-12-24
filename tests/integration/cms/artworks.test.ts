import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

it('derives catalogue metadata and keeps drafts private until each language is published', async () => {
  const buffer = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#af8768' } })
    .png().toBuffer()
  const media = await cms.create({
    collection: 'media', file: { data: buffer, size: buffer.length, name: 'art.png', mimetype: 'image/png' },
    data: { alt: 'Work', credit: 'Studio', copyright: 'Studio' },
  })
  const artwork = await cms.create({
    collection: 'artworks', draft: true, locale: 'en',
    data: { title: 'Spring', dateValue: '1989-01', datePrecision: 'month', width: 85, images: [media.id] },
  })
  expect(artwork).toMatchObject({ slug: 'spring', year: 1989, sizeBucket: 'm' })
  const listPublic = () => cms.find({ collection: 'artworks', overrideAccess: false, draft: false, locale: 'en' })
  expect((await listPublic()).docs).toHaveLength(0)
  await expect(cms.update({
    collection: 'artworks', id: artwork.id, locale: 'zh', data: { _status: 'published' },
  })).rejects.toThrow()
  await cms.update({ collection: 'artworks', id: artwork.id, draft: true, locale: 'zh', data: { title: '春' } })
  await cms.update({ collection: 'artworks', id: artwork.id, locale: 'en', data: { _status: 'published' } })
  expect((await listPublic()).docs).toMatchObject([{ slug: 'spring', title: 'Spring' }])
})

it('protects taxonomy and media referenced by work drafts', async () => {
  const term = await cms.create({
    collection: 'taxonomyTerms', data: { kind: 'genre', slug: 'abstract', name: 'Abstract' },
  })
  const buffer = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#af8768' } })
    .jpeg().toBuffer()
  const media = await cms.create({
    collection: 'media', file: { data: buffer, size: buffer.length, name: 'draft-ref.jpg', mimetype: 'image/jpeg' },
    data: { alt: 'Work', credit: 'Studio', copyright: 'Studio' },
  })
  const work = await cms.create({
    collection: 'artworks', draft: true,
    data: { title: 'Referenced draft', genre: [term.id], images: [media.id] },
  })
  await expect(cms.update({
    collection: 'taxonomyTerms', id: term.id, data: { kind: 'support' },
  })).rejects.toThrow(/Referenced/)
  await expect(cms.delete({ collection: 'taxonomyTerms', id: term.id })).rejects.toThrow(/Referenced/)
  await expect(cms.delete({ collection: 'media', id: media.id })).rejects.toThrow(/Referenced/)
  await cms.delete({ collection: 'artworks', id: work.id })
  await expect(cms.delete({ collection: 'taxonomyTerms', id: term.id })).resolves.toMatchObject({ id: term.id })
})
