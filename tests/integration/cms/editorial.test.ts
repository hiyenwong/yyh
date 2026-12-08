import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

it('rejects backwards exhibition dates and keeps editorial drafts private', async () => {
  await expect(cms.create({
    collection: 'exhibitions', draft: true,
    data: { title: 'Exhibition', startDate: '2025-01-02', endDate: '2025-01-01' },
  })).rejects.toThrow()
  await cms.create({ collection: 'articles', draft: true, data: { title: 'Private draft', type: 'news' } })
  const { docs } = await cms.find({ collection: 'articles', overrideAccess: false, draft: false, locale: 'en' })
  expect(docs).toEqual([])
})

it('normalizes ISBNs and enforces uniqueness', async () => {
  const first = await cms.create({
    collection: 'publications', draft: true, data: { title: 'Catalogue', isbn: '978-1-234 56789-7' },
  })
  expect(first.isbn).toBe('9781234567897')
  await expect(cms.create({
    collection: 'publications', draft: true, data: { title: 'Duplicate', isbn: '9781234567897' },
  })).rejects.toThrow()
})

it('searches locale-specific public fields in SQLite and excludes unpublished edits', async () => {
  const { searchArchive } = await import('../../../src/lib/content/search')
  const draft = await cms.create({
    collection: 'articles', draft: true, locale: 'en',
    data: { title: 'Archive Review', summary: 'Early paintings', author: 'Curator Liang' },
  })
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'zh', draft: true,
    data: { title: '档案评论', summary: '早期绘画', author: '梁策展人' },
  })
  expect((await searchArchive('en', 'curator', 1)).totalDocs).toBe(0)
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'en', data: { _status: 'published' },
  })
  expect((await searchArchive('en', 'CURATOR', 1)).docs).toMatchObject([{ title: 'Archive Review' }])
  expect((await searchArchive('zh', '绘画', 1)).docs).toMatchObject([{ title: '档案评论' }])
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'en', draft: true, data: { title: 'Private revisions' },
  })
  expect((await searchArchive('en', 'revisions', 1)).totalDocs).toBe(0)
  expect((await searchArchive('en', 'curator', 2)).docs).toEqual([])
})
