import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getArchive } from '../../../src/lib/content/archive'
import { searchArchive } from '../../../src/lib/content/search'
import { relatedLinksForWork } from '../../../src/lib/content/work-relations'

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
    data: { alt: 'Catalogue plate', caption: 'Archive photograph, 2000', credit: 'Studio', copyright: 'Studio' },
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
      title: 'Studio Survey', body: plainTextBody(['Preface']), startDate: '2000-01-01', endDate: '2000-01-02',
      poster: media.id, gallery: [media.id], artworks: [artwork.id], venue: 'Gallery', organizer: 'Studio', coOrganizer: 'Museum',
    },
  })
  await cms.update({ collection: 'exhibitions', id: exhibition.id, draft: true, locale: 'zh', data: { title: '工作室展览', body: plainTextBody(['展览前言']) } })
  await cms.update({ collection: 'exhibitions', id: exhibition.id, publishAllLocales: true, data: { _status: 'published' } })
  const publication = await cms.create({
    collection: 'publications', draft: true, locale: 'en', data: {
      title: 'Studio Catalogue', authors: 'Archive team', isbn: '978-1-234-56789-7',
      relatedArtworks: [artwork.id], cover: media.id, contentsText: 'Paintings', publisher: 'Archive Press', publicationPlace: 'Shanghai',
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
  const body = { root: { type: 'root', version: 1, direction: 'ltr' as const, format: '' as const, indent: 0, children: [
    { type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text: 'Illustrated article', format: 0, detail: 0, mode: 'normal', style: '' }] },
    { type: 'upload', version: 3, relationTo: 'media', value: media.id },
  ] } }
  const article = await cms.create({ collection: 'articles', draft: true, locale: 'en', data: { title: 'Illustrated literature', body, author: 'Writer', publishedAt: '2004-01-01' } })
  const zhBody = plainTextBody(['图文文章'])
  await cms.update({ collection: 'articles', id: article.id, draft: true, locale: 'zh', data: { title: '图文文献', summary: '图文摘要', body: zhBody } })
  await cms.update({ collection: 'articles', id: article.id, publishAllLocales: true, data: { _status: 'published' } })
  await cms.updateGlobal({ slug: 'homePage', data: { introduction: 'Studio archive', briefYear: '1943–2023', studioEmail: 'studio@example.test', featuredArtwork: artwork.id, featuredExhibitions: [exhibition.id], _status: 'published' } })
  await cms.updateGlobal({ slug: 'aboutPage', data: { portrait: media.id, photos: [media.id], quote: 'From the archive', quoteBody: body } })
  const result = await getArchive('en')
  expect(result).toMatchObject({
    featured: 'studio-landscape', featuredExhibitions: ['studio-survey'],
    terms: { medium: [{ slug: 'oil', name: 'Oil' }] },
    portrait: { alt: 'Catalogue plate', width: 1000 }, studioEmail: 'studio@example.test',
    briefYear: '1943–2023', aboutPhotos: [{ caption: 'Archive photograph, 2000', credit: 'Studio' }],
    quoteBody: { root: { children: expect.arrayContaining([expect.objectContaining({ type: 'upload', value: expect.objectContaining({ alt: 'Catalogue plate' }) })]) } },
  })
  expect(result.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({
      type: 'artwork', dimensions: '25 × 40 × 2 cm', details: ['Oil'], area: 1000,
      relatedExhibitions: [expect.objectContaining({
        slug: 'studio-survey', title: 'Studio Survey', venue: 'Gallery', startDate: '2000-01-01', year: '2000',
      })],
      relatedPublications: [expect.objectContaining({
        slug: 'studio-catalogue', title: 'Studio Catalogue', publisher: 'Archive Press', place: 'Shanghai',
      })],
    }),
    expect.objectContaining({ type: 'biography', date: '1989-01' }),
    expect.objectContaining({ type: 'exhibition', related: ['studio-landscape'], date: '2000-01-01' }),
    expect.objectContaining({ type: 'publication', author: 'Archive team', contents: 'Paintings', related: ['studio-landscape'] }),
    expect.objectContaining({ type: 'exhibition', metadata: expect.arrayContaining([{ label: 'Dates', value: 'January 1 – January 2, 2000' }, { label: 'Organizer', value: 'Studio' }, { label: 'Co-organizer', value: 'Museum' }]) }),
    expect.objectContaining({ type: 'publication', metadata: expect.arrayContaining([{ label: 'Publisher', value: 'Archive Press' }, { label: 'Place', value: 'Shanghai' }]) }),
    expect.objectContaining({ type: 'article', metadata: expect.arrayContaining([{ label: 'Author', value: 'Writer, 2004' }]), body: { root: expect.objectContaining({ children: expect.arrayContaining([expect.objectContaining({ type: 'upload', value: expect.objectContaining({ alt: 'Catalogue plate' }) })]) }) } }),
  ]))
  const newsArticle = await cms.create({ collection: 'articles', draft: true, locale: 'en', data: { title: 'Studio News Dispatch', type: 'news', body: plainTextBody(['Studio news body needle']), publishedAt: '2025-02-01' } })
  await cms.update({ collection: 'articles', id: newsArticle.id, draft: true, locale: 'zh', data: { title: '工作室新闻', body: plainTextBody(['新闻正文']) } })
  await cms.update({ collection: 'articles', id: newsArticle.id, publishAllLocales: true, data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: newsArticle.id, draft: true, locale: 'en', data: { body: plainTextBody(['SECRET_NEWS_DRAFT_TOKEN']) } })
  expect((await searchArchive('zh', '工作室', 1)).totalDocs).toBe(4)
  const studioEn = await searchArchive('en', 'Studio', 1)
  expect(studioEn.docs.map((doc) => `${doc.type}:${doc.category ?? ''}:${doc.slug}`)).toEqual([
    'artwork::studio-landscape',
    'exhibition::studio-survey',
    'publication::studio-catalogue',
    'article:news:studio-news-dispatch',
  ])
  expect(studioEn.docs[0]).toMatchObject({ details: ['Oil'], dimensions: '25 × 40 × 2 cm' })
  expect(studioEn.docs[2]).toMatchObject({ details: ['Archive Press, Shanghai', 'ISBN: 9781234567897'] })
  expect((await searchArchive('en', 'Studio', 1, ['news'])).docs.map((d) => d.slug)).toEqual(['studio-news-dispatch'])
  expect((await searchArchive('en', 'Studio', 1, ['literature'])).docs).toEqual([])
  expect((await searchArchive('en', 'news body needle', 1, ['news'])).docs).toMatchObject([{ slug: 'studio-news-dispatch', category: 'news', summary: 'Studio news body needle' }])
  expect((await searchArchive('en', 'news body needle', 1, ['literature'])).docs).toEqual([])
  expect((await searchArchive('en', 'SECRET_NEWS_DRAFT_TOKEN', 1, ['news'])).docs).toEqual([])
  expect((await searchArchive('en', 'SECRET_NEWS_DRAFT_TOKEN', 1)).docs).toEqual([])
  expect((await searchArchive('en', 'Illustrated', 1, ['literature'])).docs).toMatchObject([{ slug: 'illustrated-literature', category: 'literature', summary: 'Illustrated article' }])
  expect((await searchArchive('en', 'Archive team', 1)).docs).toMatchObject([{ slug: 'studio-catalogue' }])
  expect((await searchArchive('en', '%_', 1)).docs).toEqual([])
  await cms.updateGlobal({ slug: 'aboutPage', data: { photos: [] } })
})

it('unions four-way published artwork, exhibition, and publication relations through getArchive without draft leaks', async () => {
  const data = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#456' } }).jpeg().toBuffer()
  const media = await cms.create({
    collection: 'media', file: { data, size: data.length, name: 'four-way.jpg', mimetype: 'image/jpeg' },
    data: { alt: 'Four-way relation plate' },
  })
  const forwardExhibition = await cms.create({
    collection: 'exhibitions', draft: true, locale: 'en', data: {
      title: 'Forward Survey', body: plainTextBody(['Forward preface']), startDate: '2026-04-01',
      poster: media.id, venue: 'East Museum', city: 'Shanghai', country: 'China',
    },
  })
  await cms.update({ collection: 'exhibitions', id: forwardExhibition.id, draft: true, locale: 'zh', data: { title: '正向展览', body: plainTextBody(['正向展览前言']) } })
  await cms.update({ collection: 'exhibitions', id: forwardExhibition.id, publishAllLocales: true, data: { _status: 'published' } })

  const draftExhibition = await cms.create({
    collection: 'exhibitions', draft: true, locale: 'en', data: {
      title: 'Unpublished Draft Show', body: plainTextBody(['Draft preface']), startDate: '2026-05-01', poster: media.id,
    },
  })

  const forwardPublication = await cms.create({
    collection: 'publications', draft: true, locale: 'en', data: {
      title: 'Forward Monograph', authors: 'Curator', cover: media.id,
      publisher: 'East Press', publicationPlace: 'Shanghai', publishedAt: '2026-03-01',
    },
  })
  await cms.update({ collection: 'publications', id: forwardPublication.id, draft: true, locale: 'zh', data: { title: '正向图录' } })
  await cms.update({ collection: 'publications', id: forwardPublication.id, publishAllLocales: true, data: { _status: 'published' } })

  const draftPublication = await cms.create({
    collection: 'publications', draft: true, locale: 'en', data: {
      title: 'Unpublished Draft Book', authors: 'Curator', cover: media.id, publishedAt: '2026-06-01',
    },
  })

  const fourWayWork = await cms.create({
    collection: 'artworks', draft: true, locale: 'en', data: {
      title: 'Four-Way Relation Painting', dateValue: '1992', datePrecision: 'year', images: [media.id],
      relatedExhibitions: [forwardExhibition.id, draftExhibition.id],
      relatedPublications: [forwardPublication.id, draftPublication.id],
    },
  })
  await cms.update({ collection: 'artworks', id: fourWayWork.id, draft: true, locale: 'zh', data: { title: '四向关联画作' } })
  await cms.update({ collection: 'artworks', id: fourWayWork.id, publishAllLocales: true, data: { _status: 'published' } })

  const reverseExhibition = await cms.create({
    collection: 'exhibitions', draft: true, locale: 'en', data: {
      title: 'Reverse Survey', body: plainTextBody(['Reverse preface']), startDate: '2024-02-01',
      poster: media.id, venue: 'West Hall', artworks: [fourWayWork.id],
    },
  })
  await cms.update({ collection: 'exhibitions', id: reverseExhibition.id, draft: true, locale: 'zh', data: { title: '反向展览', body: plainTextBody(['反向展览前言']) } })
  await cms.update({ collection: 'exhibitions', id: reverseExhibition.id, publishAllLocales: true, data: { _status: 'published' } })

  const reversePublication = await cms.create({
    collection: 'publications', draft: true, locale: 'en', data: {
      title: 'Reverse Monograph', authors: 'Editor', cover: media.id,
      publisher: 'West Press', publishedAt: '2024-08-01', relatedArtworks: [fourWayWork.id],
    },
  })
  await cms.update({ collection: 'publications', id: reversePublication.id, draft: true, locale: 'zh', data: { title: '反向图录' } })
  await cms.update({ collection: 'publications', id: reversePublication.id, publishAllLocales: true, data: { _status: 'published' } })

  const enArchive = await getArchive('en')
  const workEntry = enArchive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'four-way-relation-painting')!
  const links = relatedLinksForWork(workEntry, 'en')
  expect(links.exhibitions.map((item) => item.label)).toEqual([
    'Forward Survey, East Museum, Shanghai, China, 2026',
    'Reverse Survey, West Hall, 2024',
  ])
  expect(links.publications.map((item) => item.label)).toEqual([
    'Forward Monograph, East Press, Shanghai, 2026',
    'Reverse Monograph, West Press, 2024',
  ])
  expect(enArchive.entries.find((entry) => entry.type === 'exhibition' && entry.slug === 'forward-survey')?.related)
    .toEqual(['four-way-relation-painting'])
  expect(enArchive.entries.find((entry) => entry.type === 'publication' && entry.slug === 'forward-monograph')?.related)
    .toEqual(['four-way-relation-painting'])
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
  // UI-only examples must never enter the persistent design catalogue.
  expect((await cms.find({ collection: 'exhibitions', where: { slug: { equals: 'test-overflow-exhibition' } }, draft: true })).totalDocs).toBe(0)
  expect((await cms.find({ collection: 'articles', where: { slug: { equals: 'test-undated-literature' } }, draft: true })).totalDocs).toBe(0)
  const archive = await getArchive('zh')
  expect(archive.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ slug: 'circle', title: '圆', date: '', images: [expect.objectContaining({ url: expect.stringContaining('/api/media/file/') })] }),
    expect.objectContaining({ slug: 'exhibition-catalogue', images: expect.arrayContaining([
      expect.objectContaining({ section: '内页' }),
    ]) }),
  ]))
  expect(archive.studioLogo?.url).toContain('/api/media/file/')
  // HIY-134: the public site renders credit, so the import leaves it empty.
  const imported = (await cms.find({ collection: 'media', limit: 0, depth: 0 })).docs
    .filter((doc) => doc.filename?.startsWith('modao-local-'))
  expect(imported.length).toBeGreaterThan(0)
  expect(imported.filter((doc) => doc.credit)).toEqual([])
  expect(archive.aboutPhotos).toHaveLength(1)
  expect(archive.collectionPhotos).toHaveLength(1)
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
  const { totalDocs: quoteCount } = await cms.count({ collection: 'quotes' })
  const { totalDocs: mediaCount } = await cms.count({ collection: 'media' })
  expect(await importLocalDesign(cms)).toBe(0)
  // HIY-134: without a credit the importer still recognises its own images.
  expect((await cms.count({ collection: 'media' })).totalDocs).toBe(mediaCount)
  // HIY-127: a reimport of unchanged wording finds every about quote and adds none.
  expect((await cms.count({ collection: 'quotes' })).totalDocs).toBe(quoteCount)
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
}, 90_000)
