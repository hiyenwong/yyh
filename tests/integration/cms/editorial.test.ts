import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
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
    // A16 后文章按正文纯文字列搜索（search_text），摘要不再是发布条件也不是搜索字段。
    data: { title: 'Archive Review', body: plainTextBody(['Early paintings review']), author: 'Curator Liang' },
  })
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'zh', draft: true,
    data: { title: '档案评论', body: plainTextBody(['早期绘画评论']), author: '梁策展人' },
  })
  expect((await searchArchive('en', 'curator', 1)).totalDocs).toBe(0)
  await cms.update({
    collection: 'articles', id: draft.id, publishAllLocales: true, data: { _status: 'published' },
  })
  expect((await searchArchive('en', 'CURATOR', 1)).docs).toMatchObject([{ title: 'Archive Review' }])
  expect((await searchArchive('zh', '绘画', 1)).docs).toMatchObject([{ title: '档案评论' }])
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'en', draft: true, data: { title: 'Private revisions' },
  })
  expect((await searchArchive('en', 'revisions', 1)).totalDocs).toBe(0)
  expect((await searchArchive('en', 'curator', 2)).docs).toEqual([])
})

it('keeps text submitted together with a publish request in the language being edited', async () => {
  const draft = await cms.create({
    collection: 'articles', locale: 'zh', draft: true, data: { title: '旧标题', summary: '旧摘要', type: 'literature' },
  })
  await cms.update({ collection: 'articles', id: draft.id, locale: 'en', draft: true, data: { title: 'English title' } })
  await cms.update({
    collection: 'articles', id: draft.id, locale: 'zh',
    data: { title: '新标题', summary: '新摘要', body: plainTextBody(['新正文']), _status: 'published' },
  })
  expect(await cms.findByID({ collection: 'articles', id: draft.id, locale: 'all', draft: true })).toMatchObject({
    title: { zh: '新标题', en: 'English title' }, summary: { zh: '新摘要' }, body: { zh: plainTextBody(['新正文']) },
  })
  await expect(cms.update({
    collection: 'articles', id: draft.id, locale: 'zh', data: { title: '   ', _status: 'published' },
  })).rejects.toThrow()
})
