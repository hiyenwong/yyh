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
