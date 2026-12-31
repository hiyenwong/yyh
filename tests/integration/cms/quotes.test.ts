import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getArchive } from '../../../src/lib/content/archive'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

it('renders an empty archive before the home page is first published', async () => {
  const empty = await getArchive('en')
  expect(empty).toMatchObject({ entries: [], featuredQuotes: [] })
  expect([empty.homeWorks, empty.featuredExhibitions]).toEqual([undefined, undefined])
})

it('requires text in one language to publish and accepts only web source addresses', async () => {
  await expect(cms.create({ collection: 'quotes', locale: 'zh', data: { author: '作者', _status: 'published' } })).rejects.toThrow()
  await expect(cms.create({ collection: 'quotes', locale: 'zh', data: { text: '   ', _status: 'published' } })).rejects.toThrow()
  for (const sourceUrl of ['javascript:alert(1)', 'example.test/review']) {
    await expect(cms.create({ collection: 'quotes', data: { text: 'Quote', sourceUrl, _status: 'published' } })).rejects.toThrow()
  }
  const draft = await cms.create({ collection: 'quotes', locale: 'zh', draft: true, data: { text: '先写中文' } })
  await cms.update({ collection: 'quotes', id: draft.id, locale: 'en', data: { _status: 'published' } })
  await expect(cms.update({
    collection: 'quotes', id: draft.id, locale: 'zh', data: { text: '', _status: 'published' },
  })).rejects.toThrow()
})

it('shows quotes in the chosen order, only in their languages, with a safe destination', async () => {
  const article = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: 'Source essay', summary: 'Excerpt', body: plainTextBody(['Essay body']), type: 'literature' } })
  const linked = await cms.create({
    collection: 'quotes', locale: 'zh', data: { text: '只有中文', author: '作者', sourceArticle: article.id, sourceUrl: 'https://example.test/review', _status: 'published' },
  })
  const both = await cms.create({ collection: 'quotes', locale: 'en', draft: true, data: { text: 'Both' } })
  await cms.update({ collection: 'quotes', id: both.id, locale: 'zh', data: { text: '双语', _status: 'published' } })
  const withdrawn = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Withdrawn later', _status: 'published' } })
  await cms.updateGlobal({ slug: 'homePage', data: { quotes: [linked.id, withdrawn.id, both.id], _status: 'published' } })
  await cms.update({ collection: 'quotes', id: withdrawn.id, data: { _status: 'draft' } })

  expect((await getArchive('zh')).featuredQuotes).toEqual([
    { key: String(linked.id), text: '只有中文', author: '作者', href: 'https://example.test/review' },
    { key: String(both.id), text: '双语', author: undefined, href: undefined },
  ])
  expect((await getArchive('en')).featuredQuotes?.map(({ text }) => text)).toEqual(['Both'])

  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', draft: true, data: { title: '出处文章', summary: '摘录', body: plainTextBody(['文章正文']) } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'en', data: { _status: 'published' } })
  // The article is not public in Chinese yet, so the Chinese quote keeps its other source.
  expect((await getArchive('zh')).featuredQuotes?.[0].href).toBe('https://example.test/review')
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { _status: 'published' } })
  expect((await getArchive('zh')).featuredQuotes?.[0].href).toBe('/zh/articles/source-essay')

  await expect(cms.delete({ collection: 'quotes', id: both.id })).rejects.toThrow(/homePage/)
  await expect(cms.delete({ collection: 'articles', id: article.id })).rejects.toThrow(/quotes/)
})

it('keeps home page drafts private and protects the records they use', async () => {
  await cms.updateGlobal({ slug: 'homePage', locale: 'en', data: { introduction: 'Public introduction', quotes: [], _status: 'published' } })
  const waiting = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Chosen in a draft', _status: 'published' } })
  await cms.updateGlobal({
    slug: 'homePage', locale: 'en', draft: true, data: { introduction: 'Private introduction', quotes: [waiting.id], _status: 'draft' },
  })
  expect((await getArchive('en')).intro).toBe('Public introduction')
  for (const draft of [false, true]) {
    const home = await cms.findGlobal({ slug: 'homePage', locale: 'en', draft, overrideAccess: false, disableErrors: true })
    expect(JSON.stringify(home ?? {})).not.toContain('Private introduction')
  }
  await expect(cms.findGlobalVersions({ slug: 'homePage', overrideAccess: false })).rejects.toThrow()
  await expect(cms.delete({ collection: 'quotes', id: waiting.id })).rejects.toThrow(/homePage/)
  await cms.updateGlobal({ slug: 'homePage', locale: 'en', data: { _status: 'published' } })
  expect((await getArchive('en')).featuredQuotes?.map(({ text }) => text)).toEqual(['Chosen in a draft'])
})
