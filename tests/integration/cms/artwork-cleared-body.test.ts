import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { GET as searchRoute } from '../../../src/app/(frontend)/api/search/route'
import { getArchive } from '../../../src/lib/content/archive'
import { pageMetadata } from '../../../src/lib/content/metadata'
import { searchArchive } from '../../../src/lib/content/search'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

let cms: Payload
let imageId: number
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#765' } }).jpeg().toBuffer()
  const media = await cms.create({
    collection: 'media', file: { data, size: data.length, name: 'cleared.jpg', mimetype: 'image/jpeg' }, data: { alt: 'Plate' },
  })
  imageId = media.id
})
afterAll(async () => { await cms?.destroy() })

const retired = 'Retired summary that must stay private'

// The editor saves either no document at all or a document with one empty paragraph.
it.each([
  ['a null body', 'null-body', null],
  ['an empty paragraph', 'empty-paragraph', plainTextBody([''])],
] as const)('does not bring back the retired summary after publishing %s', async (_, suffix, cleared) => {
  const title = `Cleared ${suffix}`
  const artwork = await cms.create({
    collection: 'artworks', draft: true, locale: 'en',
    data: { title, summary: retired, body: plainTextBody(['Work introduction']), images: [imageId] },
  })
  await cms.update({ collection: 'artworks', id: artwork.id, draft: true, locale: 'zh', data: { title: `清空 ${suffix}`, summary: retired, body: plainTextBody(['作品简介']) } })
  await cms.update({ collection: 'artworks', id: artwork.id, publishAllLocales: true, data: { _status: 'published' } })
  for (const locale of ['en', 'zh'] as const) {
    await cms.update({ collection: 'artworks', id: artwork.id, draft: true, locale, data: { body: cleared } })
  }
  await cms.update({ collection: 'artworks', id: artwork.id, publishAllLocales: true, data: { _status: 'published' } })

  // The stored value is kept; only the website stops reading it.
  await expect(cms.findByID({ collection: 'artworks', id: artwork.id, locale: 'en' })).resolves.toMatchObject({ summary: retired })

  const entry = (await getArchive('en')).entries.find((item) => item.type === 'artwork' && item.slug === artwork.slug)
  expect(entry).toMatchObject({ title, body: null })
  expect(entry?.summary).toBeUndefined()
  const metadata = pageMetadata('en', `/works/${artwork.slug}`, title, entry?.summary, entry)
  expect(JSON.stringify(metadata)).not.toContain(retired)

  const found = await searchArchive('en', title, 1, ['work'])
  expect(found.docs).toMatchObject([{ slug: artwork.slug }])
  expect(found.docs[0].summary).toBeUndefined()

  const response = await searchRoute(new Request(`http://localhost:3000/api/search?locale=en&q=${encodeURIComponent(title)}`))
  expect(response.status).toBe(200)
  const payload = await response.text()
  expect(payload).toContain(title)
  expect(payload).not.toContain(retired)
})
