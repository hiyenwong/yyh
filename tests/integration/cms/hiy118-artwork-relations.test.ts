import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getArchive } from '../../../src/lib/content/archive'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

async function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, token: string, body?: unknown) {
  const url = new URL(`/api${path}`, origin)
  const handler = { GET, POST, PATCH, DELETE }[method]
  return handler(
    new Request(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Authorization: `JWT ${token}`,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) },
  )
}

async function createMedia(cms: Payload, name: string) {
  const data = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#765' } }).png().toBuffer()
  return cms.create({
    collection: 'media',
    file: { data, size: data.length, name, mimetype: 'image/png' },
    data: { alt: name, credit: 'Studio', copyright: 'Studio' },
  })
}

async function createPublishedArtwork(
  cms: Payload,
  mediaId: number,
  opts: {
    slug: string
    enTitle: string
    zhTitle: string
    relatedExhibitions?: number[]
    relatedPublications?: number[]
    publishLocales?: ('en' | 'zh')[]
  },
) {
  const work = await cms.create({
    collection: 'artworks',
    draft: true,
    locale: 'en',
    data: {
      slug: opts.slug,
      title: opts.enTitle,
      images: [mediaId],
      ...(opts.relatedExhibitions !== undefined && { relatedExhibitions: opts.relatedExhibitions }),
      ...(opts.relatedPublications !== undefined && { relatedPublications: opts.relatedPublications }),
    },
  })
  await cms.update({
    collection: 'artworks',
    id: work.id,
    draft: true,
    locale: 'zh',
    data: { title: opts.zhTitle },
  })
  const locales = opts.publishLocales ?? ['en', 'zh']
  if (locales.length === 2) {
    await cms.update({ collection: 'artworks', id: work.id, publishAllLocales: true, data: { _status: 'published' } })
  } else {
    for (const locale of locales) {
      await cms.update({ collection: 'artworks', id: work.id, locale, data: { _status: 'published' } })
    }
  }
  return work
}

async function createPublishedExhibition(
  cms: Payload,
  posterId: number,
  opts: {
    slug: string
    enTitle: string
    zhTitle: string
    startDate?: string
    venueEn?: string
    venueZh?: string
    cityEn?: string
    cityZh?: string
    countryEn?: string
    countryZh?: string
    artworks?: number[]
    publishLocales?: ('en' | 'zh')[]
  },
) {
  const ex = await cms.create({
    collection: 'exhibitions',
    draft: true,
    locale: 'en',
    data: {
      slug: opts.slug,
      title: opts.enTitle,
      poster: posterId,
      body: plainTextBody(['Exhibition preface']),
      startDate: opts.startDate ?? '2024-05-01',
      venue: opts.venueEn,
      city: opts.cityEn,
      country: opts.countryEn,
      ...(opts.artworks !== undefined && { artworks: opts.artworks }),
    },
  })
  await cms.update({
    collection: 'exhibitions',
    id: ex.id,
    draft: true,
    locale: 'zh',
    data: {
      title: opts.zhTitle,
      body: plainTextBody(['展览前言']),
      venue: opts.venueZh,
      city: opts.cityZh,
      country: opts.countryZh,
    },
  })
  const locales = opts.publishLocales ?? ['en', 'zh']
  if (locales.length === 2) {
    await cms.update({ collection: 'exhibitions', id: ex.id, publishAllLocales: true, data: { _status: 'published' } })
  } else {
    for (const locale of locales) {
      await cms.update({ collection: 'exhibitions', id: ex.id, locale, data: { _status: 'published' } })
    }
  }
  return ex
}

async function createPublishedPublication(
  cms: Payload,
  opts: {
    slug: string
    enTitle: string
    zhTitle: string
    publishedAt?: string
    publisherEn?: string
    publisherZh?: string
    placeEn?: string
    placeZh?: string
    relatedArtworks?: number[]
    publishLocales?: ('en' | 'zh')[]
  },
) {
  const pub = await cms.create({
    collection: 'publications',
    draft: true,
    locale: 'en',
    data: {
      slug: opts.slug,
      title: opts.enTitle,
      publishedAt: opts.publishedAt,
      publisher: opts.publisherEn,
      publicationPlace: opts.placeEn,
      ...(opts.relatedArtworks !== undefined && { relatedArtworks: opts.relatedArtworks }),
    },
  })
  await cms.update({
    collection: 'publications',
    id: pub.id,
    draft: true,
    locale: 'zh',
    data: {
      title: opts.zhTitle,
      publisher: opts.publisherZh,
      publicationPlace: opts.placeZh,
    },
  })
  const locales = opts.publishLocales ?? ['en', 'zh']
  if (locales.length === 2) {
    await cms.update({ collection: 'publications', id: pub.id, publishAllLocales: true, data: { _status: 'published' } })
  } else {
    for (const locale of locales) {
      await cms.update({ collection: 'publications', id: pub.id, locale, data: { _status: 'published' } })
    }
  }
  return pub
}

describe('HIY-118 artwork related exhibitions & publications', () => {
  let cms: Payload
  let adminToken: string
  let artworksEditorToken: string
  let unassignedEditorToken: string
  let mediaId: number

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    const admin = await createAndLoginMfaUser(cms, {
      email: 'hiy118-admin@example.test',
      password: 'test-local-password-118',
      role: 'admin',
    })
    adminToken = admin.token
    const artworksEditor = await createAndLoginMfaUser(cms, {
      email: 'hiy118-artworks-editor@example.test',
      password: 'test-local-password-118',
      role: 'editor',
      assignedCollections: ['artworks'],
    })
    artworksEditorToken = artworksEditor.token
    const unassignedEditor = await createAndLoginMfaUser(cms, {
      email: 'hiy118-unassigned@example.test',
      password: 'test-local-password-118',
      role: 'editor',
      assignedCollections: ['exhibitions'],
    })
    unassignedEditorToken = unassignedEditor.token
    mediaId = (await createMedia(cms, 'hiy118-plate.png')).id
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('deduplicates repeated IDs preserving order and rejects invalid or non-existent IDs with HTTP 400', async () => {
    const ex1 = await createPublishedExhibition(cms, mediaId, { slug: 'dedup-ex-1', enTitle: 'Dedup Ex 1', zhTitle: '去重展览一' })
    const ex2 = await createPublishedExhibition(cms, mediaId, { slug: 'dedup-ex-2', enTitle: 'Dedup Ex 2', zhTitle: '去重展览二' })
    const ex3 = await createPublishedExhibition(cms, mediaId, { slug: 'dedup-ex-3', enTitle: 'Dedup Ex 3', zhTitle: '去重展览三' })
    const pub1 = await createPublishedPublication(cms, { slug: 'dedup-pub-1', enTitle: 'Dedup Pub 1', zhTitle: '去重出版物一' })
    const pub2 = await createPublishedPublication(cms, { slug: 'dedup-pub-2', enTitle: 'Dedup Pub 2', zhTitle: '去重出版物二' })

    // Create via REST API with duplicates, string IDs, and { id } objects.
    const createRes = await api('POST', '/artworks?draft=true&depth=0&locale=en', adminToken, {
      slug: 'dedup-work',
      title: 'Dedup Work',
      images: [mediaId],
      relatedExhibitions: [ex2.id, String(ex1.id), ex2.id, { id: ex3.id }, { id: ex1.id }],
      relatedPublications: [{ id: pub2.id }, pub1.id, pub2.id],
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()).doc as { id: number; relatedExhibitions: number[]; relatedPublications: number[] }
    expect(created.relatedExhibitions).toEqual([ex2.id, ex1.id, ex3.id])
    expect(created.relatedPublications).toEqual([pub2.id, pub1.id])

    // Reject non-existent exhibition ID (HTTP 400) on draft save — zero silent drops.
    const missingExRes = await api('PATCH', `/artworks/${created.id}?draft=true&locale=en`, adminToken, {
      relatedExhibitions: [ex1.id, 999999],
    })
    expect(missingExRes.status).toBe(400)
    const missingExBody = await missingExRes.json()
    expect(JSON.stringify(missingExBody)).toContain('999999')

    // Reject non-existent publication ID (HTTP 400).
    const missingPubRes = await api('PATCH', `/artworks/${created.id}?draft=true&locale=en`, adminToken, {
      relatedPublications: [888888],
    })
    expect(missingPubRes.status).toBe(400)
    const missingPubBody = await missingPubRes.json()
    expect(JSON.stringify(missingPubBody)).toContain('888888')

    // Reject malformed IDs and non-array payloads (HTTP 400).
    for (const bad of [['abc'], [0], [-5], [null], [{}], 'not-an-array']) {
      const badRes = await api('PATCH', `/artworks/${created.id}?draft=true&locale=en`, adminToken, {
        relatedExhibitions: bad,
      })
      expect(badRes.status).toBe(400)
    }

    // Existing valid relations remain intact after failed validation attempts.
    const persisted = await cms.findByID({ collection: 'artworks', id: created.id, depth: 0, draft: true })
    expect(persisted.relatedExhibitions).toEqual([ex2.id, ex1.id, ex3.id])
    expect(persisted.relatedPublications).toEqual([pub2.id, pub1.id])

    // Clearing with [] and null works cleanly.
    const clearRes = await api('PATCH', `/artworks/${created.id}?draft=true&locale=en`, adminToken, {
      relatedExhibitions: [],
      relatedPublications: null,
    })
    expect(clearRes.status).toBe(200)
    const cleared = await cms.findByID({ collection: 'artworks', id: created.id, depth: 0, draft: true })
    expect(cleared.relatedExhibitions).toEqual([])
    expect(cleared.relatedPublications).toEqual([])
  })

  it('aggregates bidirectional deduplicated unions across all 4 directions, sorts per DC-008, and blocks all draft/locale leaks', async () => {
    // Exhibitions for sorting + bidirectional union + locale/draft isolation.
    const ex2025B = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-2025-beta',
      enTitle: 'Beta Survey',
      zhTitle: '贝塔回顾展',
      startDate: '2025-03-14',
      venueEn: 'Shenzhen Art Museum',
      venueZh: '深圳美术馆',
      cityEn: 'Shenzhen',
      cityZh: '深圳',
      countryEn: 'China',
      countryZh: '中国',
    })
    const ex2025A = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-2025-alpha',
      enTitle: 'Alpha Survey',
      zhTitle: '阿尔法回顾展',
      startDate: '2025-09-01',
      venueEn: '  Power Station of Art  ',
      venueZh: '上海当代艺术博物馆',
      cityEn: '',
      countryEn: 'China',
      countryZh: '中国',
    })
    const ex2020 = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-2020-tie-b',
      enTitle: 'Same Title',
      zhTitle: '同名展览',
      startDate: '2020-06-01',
    })
    const ex2020SlugA = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-2020-tie-a',
      enTitle: 'Same Title',
      zhTitle: '同名展览',
      startDate: '2020-01-01',
    })
    const exEnOnly = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-en-only',
      enTitle: 'English Only Exhibition',
      zhTitle: '仅英文已发布展览',
      startDate: '2026-01-01',
      publishLocales: ['en'],
    })
    const exZhOnly = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-zh-only',
      enTitle: 'Chinese Only Exhibition',
      zhTitle: '仅中文已发布展览',
      startDate: '2026-02-01',
      publishLocales: ['zh'],
    })
    const exDraft = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'ex-draft-only', title: 'Draft Exhibition Secret', poster: mediaId, startDate: '2026-12-01' },
    })

    // Publications for sorting (including missing year last) + bidirectional union + locale/draft isolation.
    const pub2024 = await createPublishedPublication(cms, {
      slug: 'pub-2024',
      enTitle: 'Monograph 2024',
      zhTitle: '专著 2024',
      publishedAt: '2024-11-01',
      publisherEn: 'Shanghai Fine Arts Press',
      publisherZh: '上海人民美术出版社',
      placeEn: 'Shanghai',
      placeZh: '上海',
    })
    const pubUndatedB = await createPublishedPublication(cms, {
      slug: 'pub-undated-b',
      enTitle: 'Zeta Catalogue',
      zhTitle: '图录乙',
      publisherEn: 'Archive Press',
      publisherZh: '档案出版社',
    })
    const pubUndatedA = await createPublishedPublication(cms, {
      slug: 'pub-undated-a',
      enTitle: 'Alpha Catalogue',
      zhTitle: '图录甲',
    })
    const pubEnOnly = await createPublishedPublication(cms, {
      slug: 'pub-en-only',
      enTitle: 'English Only Book',
      zhTitle: '仅英文出版物',
      publishedAt: '2026-05-01',
      publishLocales: ['en'],
    })
    const pubDraft = await cms.create({
      collection: 'publications',
      draft: true,
      locale: 'en',
      data: { slug: 'pub-draft-only', title: 'Draft Publication Secret', publishedAt: '2026-08-01' },
    })

    // Work A links some exhibitions/publications directly (including draft and locale-only ones).
    const workA = await createPublishedArtwork(cms, mediaId, {
      slug: 'union-work-a',
      enTitle: 'Union Work A',
      zhTitle: '并集作品甲',
      relatedExhibitions: [ex2025B.id, ex2020.id, exEnOnly.id, exZhOnly.id, exDraft.id],
      relatedPublications: [pubUndatedB.id, pub2024.id, pubEnOnly.id, pubDraft.id],
    })
    // Work B has NO links at all (empty state test).
    await createPublishedArtwork(cms, mediaId, {
      slug: 'empty-relations-work',
      enTitle: 'Empty Relations Work',
      zhTitle: '无关联作品',
    })
    // Work C is published ONLY in zh (to test reverse leak protection on exhibition/publication detail).
    const workZhOnly = await createPublishedArtwork(cms, mediaId, {
      slug: 'work-zh-only',
      enTitle: 'Work ZH Only Secret EN',
      zhTitle: '仅中文作品',
      relatedExhibitions: [ex2025B.id],
      relatedPublications: [pub2024.id],
      publishLocales: ['zh'],
    })
    // Work D is completely draft (must NEVER appear in exhibition.related or publication.related).
    const workDraft = await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'en',
      data: {
        slug: 'work-draft-only',
        title: 'Work Draft Secret',
        images: [mediaId],
        relatedExhibitions: [ex2025B.id],
        relatedPublications: [pub2024.id],
      },
    })

    // Reverse links from exhibition.artworks (including overlap with ex2025B -> must deduplicate!) and publication.relatedArtworks.
    await cms.update({
      collection: 'exhibitions',
      id: ex2025B.id,
      publishAllLocales: true,
      data: { artworks: [workA.id, workDraft.id], _status: 'published' },
    })
    await cms.update({
      collection: 'exhibitions',
      id: ex2025A.id,
      publishAllLocales: true,
      data: { artworks: [workA.id], _status: 'published' },
    })
    await cms.update({
      collection: 'exhibitions',
      id: ex2020SlugA.id,
      publishAllLocales: true,
      data: { artworks: [workA.id], _status: 'published' },
    })
    await cms.update({
      collection: 'publications',
      id: pub2024.id,
      publishAllLocales: true,
      data: { relatedArtworks: [workA.id, workDraft.id], _status: 'published' },
    })
    await cms.update({
      collection: 'publications',
      id: pubUndatedA.id,
      publishAllLocales: true,
      data: { relatedArtworks: [workA.id], _status: 'published' },
    })

    // Draft-only relation edit on an already published artwork must NOT leak before publishing.
    const exUnpublishedEdit = await createPublishedExhibition(cms, mediaId, {
      slug: 'ex-draft-edit-only',
      enTitle: 'Unpublished Edit Exhibition',
      zhTitle: '未发布改动展览',
      startDate: '2026-09-01',
    })
    await cms.update({
      collection: 'artworks',
      id: workA.id,
      draft: true,
      locale: 'en',
      data: { relatedExhibitions: [ex2025B.id, ex2020.id, exEnOnly.id, exZhOnly.id, exDraft.id, exUnpublishedEdit.id] },
    })

    // Check English archive
    const enArchive = await getArchive('en')
    const enWorkA = enArchive.entries.find((e) => e.type === 'artwork' && e.slug === 'union-work-a')
    expect(enWorkA?.relatedExhibitions).toEqual([
      { slug: 'ex-en-only', title: 'English Only Exhibition', startDate: '2026-01-01', year: '2026' },
      { slug: 'ex-2025-alpha', title: 'Alpha Survey', venue: 'Power Station of Art', country: 'China', startDate: '2025-09-01', year: '2025' },
      { slug: 'ex-2025-beta', title: 'Beta Survey', venue: 'Shenzhen Art Museum', city: 'Shenzhen', country: 'China', startDate: '2025-03-14', year: '2025' },
      { slug: 'ex-2020-tie-a', title: 'Same Title', startDate: '2020-01-01', year: '2020' },
      { slug: 'ex-2020-tie-b', title: 'Same Title', startDate: '2020-06-01', year: '2020' },
    ])
    expect(enWorkA?.relatedPublications).toEqual([
      { slug: 'pub-en-only', title: 'English Only Book', publishedAt: '2026-05-01', year: '2026' },
      { slug: 'pub-2024', title: 'Monograph 2024', publisher: 'Shanghai Fine Arts Press', place: 'Shanghai', publishedAt: '2024-11-01', year: '2024' },
      { slug: 'pub-undated-a', title: 'Alpha Catalogue' },
      { slug: 'pub-undated-b', title: 'Zeta Catalogue', publisher: 'Archive Press' },
    ])

    // Empty state returns empty arrays (no placeholders).
    const enEmpty = enArchive.entries.find((e) => e.type === 'artwork' && e.slug === 'empty-relations-work')
    expect(enEmpty?.relatedExhibitions).toEqual([])
    expect(enEmpty?.relatedPublications).toEqual([])

    // Exhibition -> works & Publication -> works (EN): deduplicated union, excludes draft & zh-only work.
    const enExBeta = enArchive.entries.find((e) => e.type === 'exhibition' && e.slug === 'ex-2025-beta')
    expect(enExBeta?.related).toEqual(['union-work-a'])
    const enEx2020 = enArchive.entries.find((e) => e.type === 'exhibition' && e.slug === 'ex-2020-tie-b')
    expect(enEx2020?.related).toEqual(['union-work-a'])
    const enPub2024 = enArchive.entries.find((e) => e.type === 'publication' && e.slug === 'pub-2024')
    expect(enPub2024?.related).toEqual(['union-work-a'])
    const enPubUndatedB = enArchive.entries.find((e) => e.type === 'publication' && e.slug === 'pub-undated-b')
    expect(enPubUndatedB?.related).toEqual(['union-work-a'])

    // Check Chinese archive: ex-en-only and pub-en-only MUST NOT leak; ex-zh-only & work-zh-only MUST appear!
    const zhArchive = await getArchive('zh')
    const zhWorkA = zhArchive.entries.find((e) => e.type === 'artwork' && e.slug === 'union-work-a')
    expect(zhWorkA?.relatedExhibitions?.map((item) => item.slug)).toEqual([
      'ex-zh-only',
      'ex-2025-alpha',
      'ex-2025-beta',
      'ex-2020-tie-a',
      'ex-2020-tie-b',
    ])
    expect(zhWorkA?.relatedExhibitions?.find((item) => item.slug === 'ex-2025-beta')).toEqual({
      slug: 'ex-2025-beta',
      title: '贝塔回顾展',
      venue: '深圳美术馆',
      city: '深圳',
      country: '中国',
      startDate: '2025-03-14',
      year: '2025',
    })
    expect(zhWorkA?.relatedPublications?.map((item) => item.slug)).toEqual([
      'pub-2024',
      'pub-undated-a',
      'pub-undated-b',
    ])
    const zhExBeta = zhArchive.entries.find((e) => e.type === 'exhibition' && e.slug === 'ex-2025-beta')
    expect(zhExBeta?.related).toEqual(['union-work-a', workZhOnly.slug])
    const zhPub2024 = zhArchive.entries.find((e) => e.type === 'publication' && e.slug === 'pub-2024')
    expect(zhPub2024?.related).toEqual(['union-work-a', workZhOnly.slug])
    expect(JSON.stringify(enArchive)).not.toContain('Draft Exhibition Secret')
    expect(JSON.stringify(enArchive)).not.toContain('Draft Publication Secret')
    expect(JSON.stringify(enArchive)).not.toContain('Work Draft Secret')
    expect(JSON.stringify(zhArchive)).not.toContain('ex-en-only')
    expect(JSON.stringify(zhArchive)).not.toContain('pub-en-only')
    // Draft-only relation edit on workA must not leak into either direction in en or zh.
    expect(enArchive.entries.find((e) => e.type === 'exhibition' && e.slug === 'ex-draft-edit-only')?.related).toEqual([])
    expect(zhArchive.entries.find((e) => e.type === 'exhibition' && e.slug === 'ex-draft-edit-only')?.related).toEqual([])
  })

  it('enforces HTTP 409 delete protection on exhibitions and publications referenced by artworks, and allows delete after unlinking', async () => {
    const ex = await createPublishedExhibition(cms, mediaId, { slug: 'protect-ex', enTitle: 'Protected Ex', zhTitle: '受保护展览' })
    const pub = await createPublishedPublication(cms, { slug: 'protect-pub', enTitle: 'Protected Pub', zhTitle: '受保护出版物' })
    const work = await createPublishedArtwork(cms, mediaId, {
      slug: 'protect-work',
      enTitle: 'Protecting Work',
      zhTitle: '引用作品',
      relatedExhibitions: [ex.id],
      relatedPublications: [pub.id],
    })

    const delExBlocked = await api('DELETE', `/exhibitions/${ex.id}`, adminToken)
    expect(delExBlocked.status).toBe(409)
    const delPubBlocked = await api('DELETE', `/publications/${pub.id}`, adminToken)
    expect(delPubBlocked.status).toBe(409)

    // Unlink both from draft AND published versions.
    await cms.update({
      collection: 'artworks',
      id: work.id,
      publishAllLocales: true,
      data: { relatedExhibitions: [], relatedPublications: [], _status: 'published' },
    })

    const delExOk = await api('DELETE', `/exhibitions/${ex.id}`, adminToken)
    expect(delExOk.status).toBe(200)
    const delPubOk = await api('DELETE', `/publications/${pub.id}`, adminToken)
    expect(delPubOk.status).toBe(200)
  })

  it('respects HIY-48 selector visibility and write permissions, and reports HIY-93 SharedChanges for both relation fields', async () => {
    const pubEx = await createPublishedExhibition(cms, mediaId, {
      slug: 'hiy48-pub-ex',
      enTitle: 'HIY48 Published Ex',
      zhTitle: 'HIY48 已发布展览',
    })
    const draftEx = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-draft-ex', title: 'HIY48 Draft Ex Secret', poster: mediaId },
    })
    const pubBook = await createPublishedPublication(cms, {
      slug: 'hiy48-pub-book',
      enTitle: 'HIY48 Published Book',
      zhTitle: 'HIY48 已发布出版物',
    })
    const draftBook = await cms.create({
      collection: 'publications',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-draft-book', title: 'HIY48 Draft Book Secret' },
    })

    // artworks-only editor queries selector endpoints with draft=true (as Payload React Select does): drafts must be excluded!
    const exSelectorRes = await api('GET', '/exhibitions?draft=true&depth=0&limit=100&locale=en', artworksEditorToken)
    expect(exSelectorRes.status).toBe(200)
    const exDocs = (await exSelectorRes.json()).docs as { id: number }[]
    expect(exDocs.map((d) => d.id)).toContain(pubEx.id)
    expect(exDocs.map((d) => d.id)).not.toContain(draftEx.id)

    const pubSelectorRes = await api('GET', '/publications?draft=true&depth=0&limit=100&locale=en', artworksEditorToken)
    expect(pubSelectorRes.status).toBe(200)
    const pubDocs = (await pubSelectorRes.json()).docs as { id: number }[]
    expect(pubDocs.map((d) => d.id)).toContain(pubBook.id)
    expect(pubDocs.map((d) => d.id)).not.toContain(draftBook.id)

    // artworks-only editor can create/update artwork relations.
    const work = await createPublishedArtwork(cms, mediaId, {
      slug: 'hiy48-work',
      enTitle: 'HIY48 Work',
      zhTitle: 'HIY48 作品',
    })
    const allowedPatch = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedExhibitions: [pubEx.id],
      relatedPublications: [pubBook.id],
    })
    expect(allowedPatch.status).toBe(200)

    // Editor without artworks assignment receives 403 on write.
    const forbiddenPatch = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, unassignedEditorToken, {
      relatedExhibitions: [],
    })
    expect(forbiddenPatch.status).toBe(403)
    const forbiddenPost = await api('POST', '/artworks?draft=true&locale=en', unassignedEditorToken, {
      slug: 'forbidden-work',
      title: 'Forbidden',
      relatedExhibitions: [pubEx.id],
    })
    expect(forbiddenPost.status).toBe(403)

    // HIY-93 / bilingualCollection SharedChanges reports both shared relation fields cleanly.
    const langStatusRes = await api('GET', `/artworks/${work.id}/languages`, artworksEditorToken)
    expect(langStatusRes.status).toBe(200)
    const langStatus = await langStatusRes.json() as { sharedChanges: { path: string; kind: string }[] }
    expect(langStatus.sharedChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'relatedExhibitions', kind: 'name' }),
      expect.objectContaining({ path: 'relatedPublications', kind: 'name' }),
    ]))
  })

  it('blocks artworks-only editor from adding unpublished draft exhibitions/publications with unified 400 copy and leaves drafts deletable', async () => {
    const draftEx = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-p1-draft-ex', title: 'HIY48 P1 Draft Ex', poster: mediaId },
    })
    const draftPub = await cms.create({
      collection: 'publications',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-p1-draft-pub', title: 'HIY48 P1 Draft Pub' },
    })
    const work = await createPublishedArtwork(cms, mediaId, {
      slug: 'hiy48-p1-base-work',
      enTitle: 'HIY48 P1 Base Work',
      zhTitle: 'HIY48 P1 基础作品',
    })

    const normalizeErrorBody = (body: unknown, id: number) =>
      JSON.parse(JSON.stringify(body).replaceAll(`#${id}`, '#ID'))

    // POST with draft exhibition vs non-existent exhibition: identical 400 shape and copy (zero existence oracle).
    const postDraftExRes = await api('POST', '/artworks?draft=true&locale=en', artworksEditorToken, {
      slug: 'hiy48-p1-post-ex',
      title: 'Post Draft Ex',
      relatedExhibitions: [draftEx.id],
    })
    const postMissingExRes = await api('POST', '/artworks?draft=true&locale=en', artworksEditorToken, {
      slug: 'hiy48-p1-post-ex-missing',
      title: 'Post Missing Ex',
      relatedExhibitions: [999991],
    })
    expect(postDraftExRes.status).toBe(400)
    expect(postMissingExRes.status).toBe(400)
    const postDraftExBody = await postDraftExRes.json()
    const postMissingExBody = await postMissingExRes.json()
    expect(normalizeErrorBody(postDraftExBody, draftEx.id)).toEqual(normalizeErrorBody(postMissingExBody, 999991))
    expect(JSON.stringify(postDraftExBody)).toContain(`Referenced exhibition not found or inaccessible: #${draftEx.id}.`)

    // PATCH with draft exhibition vs non-existent exhibition: identical 400 shape and copy.
    const patchDraftExRes = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedExhibitions: [draftEx.id],
    })
    const patchMissingExRes = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedExhibitions: [999992],
    })
    expect(patchDraftExRes.status).toBe(400)
    expect(patchMissingExRes.status).toBe(400)
    expect(normalizeErrorBody(await patchDraftExRes.json(), draftEx.id)).toEqual(normalizeErrorBody(await patchMissingExRes.json(), 999992))

    // POST and PATCH with draft publication vs non-existent publication: identical 400 shape and copy.
    const postDraftPubRes = await api('POST', '/artworks?draft=true&locale=en', artworksEditorToken, {
      slug: 'hiy48-p1-post-pub',
      title: 'Post Draft Pub',
      relatedPublications: [draftPub.id],
    })
    const postMissingPubRes = await api('POST', '/artworks?draft=true&locale=en', artworksEditorToken, {
      slug: 'hiy48-p1-post-pub-missing',
      title: 'Post Missing Pub',
      relatedPublications: [888881],
    })
    expect(postDraftPubRes.status).toBe(400)
    expect(postMissingPubRes.status).toBe(400)
    const postDraftPubBody = await postDraftPubRes.json()
    expect(normalizeErrorBody(postDraftPubBody, draftPub.id)).toEqual(normalizeErrorBody(await postMissingPubRes.json(), 888881))
    expect(JSON.stringify(postDraftPubBody)).toContain(`Referenced publication not found or inaccessible: #${draftPub.id}.`)

    const patchDraftPubRes = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedPublications: [draftPub.id],
    })
    const patchMissingPubRes = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedPublications: [888882],
    })
    expect(patchDraftPubRes.status).toBe(400)
    expect(patchMissingPubRes.status).toBe(400)
    expect(normalizeErrorBody(await patchDraftPubRes.json(), draftPub.id)).toEqual(normalizeErrorBody(await patchMissingPubRes.json(), 888882))

    // Neither draft was linked, so admin deletion succeeds with 200 (not blocked by 409).
    expect((await api('DELETE', `/exhibitions/${draftEx.id}`, adminToken)).status).toBe(200)
    expect((await api('DELETE', `/publications/${draftPub.id}`, adminToken)).status).toBe(200)
  })

  it('allows artworks-only editor to preserve admin-linked draft exhibitions while rejecting newly appended draft exhibitions', async () => {
    const draftEx1 = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-p1-kept-draft-ex', title: 'Admin Attached Draft Ex', poster: mediaId },
    })
    const draftEx2 = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy48-p1-appended-draft-ex', title: 'Forbidden Second Draft Ex', poster: mediaId },
    })
    const pubEx = await createPublishedExhibition(cms, mediaId, {
      slug: 'hiy48-p1-allowed-pub-ex',
      enTitle: 'Allowed Published Ex',
      zhTitle: '可引用已发布展览',
    })

    // Admin attaches draftEx1 to the artwork.
    const work = await createPublishedArtwork(cms, mediaId, {
      slug: 'hiy48-p1-kept-work',
      enTitle: 'Admin Linked Draft Work',
      zhTitle: '管理员已关联草稿作品',
      relatedExhibitions: [draftEx1.id],
    })

    // artworks-only editor updating another field (title) succeeds (200).
    const titlePatch = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en&depth=0`, artworksEditorToken, {
      title: 'Updated Title By Artworks Editor',
    })
    expect(titlePatch.status).toBe(200)
    expect((await titlePatch.json()).doc.relatedExhibitions).toEqual([draftEx1.id])

    // artworks-only editor re-submitting the existing relation list (and adding a published exhibition) succeeds (200).
    const keepPatch = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en&depth=0`, artworksEditorToken, {
      relatedExhibitions: [draftEx1.id],
    })
    expect(keepPatch.status).toBe(200)
    expect((await keepPatch.json()).doc.relatedExhibitions).toEqual([draftEx1.id])

    const keepAndAddPubPatch = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en&depth=0`, artworksEditorToken, {
      relatedExhibitions: [draftEx1.id, pubEx.id],
    })
    expect(keepAndAddPubPatch.status).toBe(200)
    expect((await keepAndAddPubPatch.json()).doc.relatedExhibitions).toEqual([draftEx1.id, pubEx.id])

    // Attempting to append a second unpublished draft exhibition fails with unified 400 copy.
    const appendSecondDraftRes = await api('PATCH', `/artworks/${work.id}?draft=true&locale=en`, artworksEditorToken, {
      relatedExhibitions: [draftEx1.id, pubEx.id, draftEx2.id],
    })
    expect(appendSecondDraftRes.status).toBe(400)
    expect(JSON.stringify(await appendSecondDraftRes.json())).toContain(
      `Referenced exhibition not found or inaccessible: #${draftEx2.id}.`,
    )

    // Existing valid list stays untouched, and draftEx2 remains deletable with 200 (not blocked by 409).
    const persisted = await cms.findByID({ collection: 'artworks', id: work.id, depth: 0, draft: true })
    expect(persisted.relatedExhibitions).toEqual([draftEx1.id, pubEx.id])
    expect((await api('DELETE', `/exhibitions/${draftEx2.id}`, adminToken)).status).toBe(200)
  })
})
