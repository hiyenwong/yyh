import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { getArchive } from '../../../src/lib/content/archive'
import { searchArchive } from '../../../src/lib/content/search'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

it('maps the published catalogue, bibliography, home, and timeline for bilingual visitors', async () => {
  const data = await sharp({ create: { width: 1000, height: 600, channels: 3, background: '#765' } }).jpeg().toBuffer()
  const media = await cms.create({
    collection: 'media', file: { data, size: data.length, name: 'image.jpg', mimetype: 'image/jpeg' },
    data: { alt: 'Catalogue plate', credit: 'Studio', copyright: 'Studio' },
  })
  const term = await cms.create({
    collection: 'taxonomyTerms', data: { kind: 'medium', slug: 'oil', name: 'Oil' },
  })
  const artwork = await cms.create({
    collection: 'artworks', draft: true, locale: 'en',
    data: { title: 'Studio Landscape', dateValue: '1989', datePrecision: 'year', height: 25, width: 40, depth: 2, images: [media.id], medium: [term.id] },
  })
  await cms.update({ collection: 'artworks', id: artwork.id, draft: true, locale: 'zh', data: { title: '工作室风景' } })
  await cms.update({ collection: 'artworks', id: artwork.id, publishAllLocales: true, data: { _status: 'published' } })
  const exhibition = await cms.create({
    collection: 'exhibitions', draft: true, locale: 'en', data: {
      title: 'Studio Survey', startDate: '2000-01-01', endDate: '2000-01-02',
      poster: media.id, gallery: [media.id], artworks: [artwork.id], venue: 'Gallery',
    },
  })
  await cms.update({ collection: 'exhibitions', id: exhibition.id, draft: true, locale: 'zh', data: { title: '工作室展览' } })
  await cms.update({ collection: 'exhibitions', id: exhibition.id, publishAllLocales: true, data: { _status: 'published' } })
  const publication = await cms.create({
    collection: 'publications', draft: true, locale: 'en', data: {
      title: 'Studio Catalogue', authors: 'Archive team', isbn: '978-1-234-56789-7',
      relatedArtworks: [artwork.id], cover: media.id, contentsText: 'Paintings',
    },
  })
  await cms.update({ collection: 'publications', id: publication.id, draft: true, locale: 'zh', data: { title: '工作室图录' } })
  await cms.update({ collection: 'publications', id: publication.id, publishAllLocales: true, data: { _status: 'published' } })
  const biography = await cms.create({
    collection: 'biographyEvents', draft: true, locale: 'en',
    data: { title: 'Studio opens', dateValue: '1989-01', datePrecision: 'month', image: media.id },
  })
  await cms.update({ collection: 'biographyEvents', id: biography.id, draft: true, locale: 'zh', data: { title: '工作室开设' } })
  await cms.update({ collection: 'biographyEvents', id: biography.id, publishAllLocales: true, data: { _status: 'published' } })
  await cms.updateGlobal({ slug: 'homePage', data: { introduction: 'Studio archive', studioEmail: 'studio@example.test', featuredArtwork: artwork.id, featuredExhibitions: [exhibition.id], _status: 'published' } })
  await cms.updateGlobal({ slug: 'aboutPage', data: { portrait: media.id, quote: 'From the archive' } })
  const result = await getArchive('en')
  expect(result).toMatchObject({
    featured: 'studio-landscape', featuredExhibitions: ['studio-survey'],
    terms: { medium: [{ slug: 'oil', name: 'Oil' }] },
    portrait: { alt: 'Catalogue plate', width: 1000 }, studioEmail: 'studio@example.test',
  })
  expect(result.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'artwork', dimensions: '25 × 40 × 2 cm', details: ['Oil'], area: 1000 }),
    expect.objectContaining({ type: 'biography', date: '1989-01' }),
    expect.objectContaining({ type: 'exhibition', related: ['studio-landscape'], date: '2000-01-01' }),
    expect.objectContaining({ type: 'publication', author: 'Archive team', contents: 'Paintings' }),
  ]))
  expect((await searchArchive('zh', '工作室', 1)).totalDocs).toBe(3)
  expect((await searchArchive('en', 'Archive team', 1)).docs).toMatchObject([{ slug: 'studio-catalogue' }])
  expect((await searchArchive('en', '%_', 1)).docs).toEqual([])
})

it('keeps prototype queries accessible only in the fixture test environment', async () => {
  const previous = process.env.CONTENT_SOURCE
  vi.stubEnv('CONTENT_SOURCE', 'fixture')
  try {
    expect((await getArchive('zh')).featured).toBe('circle')
    expect((await searchArchive('en', 'Landscape', 1)).totalDocs).toBeGreaterThan(0)
    vi.stubEnv('APP_ENV', 'production')
    await expect(getArchive('en')).rejects.toThrow('fixtures require')
    await expect(searchArchive('en', 'Landscape', 1)).rejects.toThrow('fixtures require')
  } finally {
    vi.stubEnv('CONTENT_SOURCE', previous)
    vi.stubEnv('APP_ENV', 'test')
  }
})

it('loads the design sample through Payload and preserves editorial changes when reimported', async () => {
  const { importLocalDesign } = await import('../../../scripts/lib/import-local-design')
  await importLocalDesign(cms)
  const archive = await getArchive('zh')
  expect(archive.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ slug: 'circle', title: '圆', date: '', images: [expect.objectContaining({ url: expect.stringContaining('/api/media/file/') })] }),
    expect.objectContaining({ slug: 'exhibition-catalogue', images: expect.arrayContaining([
      expect.objectContaining({ section: '内页' }),
    ]) }),
  ]))
  expect(archive.studioLogo?.url).toContain('/api/media/file/')
  expect(archive.aboutPhotos).toHaveLength(2)
  expect(archive.homeWorks?.figure).toEqual(['figure-study', 'ink-figure-study', 'figure', 'figure-collage'])
  expect(archive.featuredPortrait?.alt).toBe('余友涵工作室照片')
  expect(archive.featuredQuotes).toMatchObject([
    { author: '爱德华·露西-史密斯', href: '/zh/articles/edward-lucie-smith-excerpt' },
    { author: '马克西米利安·利奥波德·朗格费尔德', href: '/zh/articles/maximilian-leopold-langefeld-excerpt' },
  ])
  const work = await cms.find({ collection: 'artworks', where: { slug: { equals: 'circle' } }, limit: 1 })
  const item = work.docs[0]
  expect(item).toMatchObject({ baseLocale: 'zh' })
  await cms.update({ collection: 'artworks', id: item.id, locale: 'zh', draft: true, data: { title: '已修改的作品' } })
  await cms.update({ collection: 'artworks', id: item.id, publishAllLocales: true, data: { _status: 'published' } })
  expect(await cms.findByID({ collection: 'artworks', id: item.id, locale: 'zh', draft: false })).toMatchObject({ title: '已修改的作品' })
  expect(await importLocalDesign(cms)).toBe(0)
  expect((await getArchive('zh')).entries.find((entry) => entry.slug === 'circle')?.title).toBe('已修改的作品')
  const { importDesignEditorial } = await import('../../../scripts/lib/import-design-editorial')
  expect(await importDesignEditorial(cms)).toEqual({ events: 6, articleLocales: 2, publisherLocales: 2, locationLocales: 2 })
  expect(await importDesignEditorial(cms)).toEqual({ events: 0, articleLocales: 0, publisherLocales: 0, locationLocales: 0 })
  const published = await getArchive('zh')
  expect(published.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ slug: 'huaiyin-1962', date: '1962', title: '在淮阴服役' }),
    expect.objectContaining({
      slug: 'yu-youhan-and-his-mountains',
      body: { root: expect.objectContaining({ children: expect.arrayContaining([expect.objectContaining({ type: 'paragraph' })]) }) },
    }),
    expect.objectContaining({ slug: 'exhibition-catalogue', details: ['上海人民美术出版社'] }),
    expect.objectContaining({ slug: 'early-experience-and-last-style', location: ['深圳美术馆', '深圳，中国'] }),
  ]))
}, 40_000)
