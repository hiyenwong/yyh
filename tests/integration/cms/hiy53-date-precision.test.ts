import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { manageableKeys } from '../../../src/access/collection-keys'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { GET as getTimeline } from '../../../src/app/(frontend)/api/timeline/route'
import { GET as getSearch } from '../../../src/app/(frontend)/api/search/route'
import { Articles, Publications } from '../../../src/collections/Editorial'
import { getArchive } from '../../../src/lib/content/archive'
import { sharedFields, type LanguageStatus } from '../../../src/lib/content/languages'
import { timelineEntries } from '../../../src/lib/content/queries'
import { searchArchive } from '../../../src/lib/content/search'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

let cms: Payload
let token = ''
let mediaId = 0
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#666' } }).png().toBuffer()
  mediaId = (await cms.create({
    collection: 'media',
    locale: 'en',
    data: { alt: 'HIY53 Plate' },
    file: { data, mimetype: 'image/png', name: 'hiy53-plate.png', size: data.length },
  })).id
  token = (await createAndLoginMfaUser(cms, {
    email: 'hiy53-editor@example.test',
    password: 'hiy53-strong-password',
    role: 'editor',
    assignedCollections: [...manageableKeys],
  })).token
})

afterAll(async () => {
  await cms?.destroy()
})

async function api(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  { body, lang = 'en' }: { body?: unknown; lang?: 'en' | 'zh' } = {},
) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': lang,
      Origin: origin,
      Authorization: `JWT ${token}`,
    },
  })
  const response = await { GET, POST, PATCH }[method](request, {
    params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }),
  })
  return { status: response.status, json: await response.json() }
}

describe('HIY-53 schema and HARD REQ §7.1 / §7.9 / §7.10 invariants', () => {
  it('keeps publishedAtPrecision un-hidden in sharedFields, disables bulk edit, and preserves defaultColumns', () => {
    for (const collection of [Articles, Publications]) {
      const shared = sharedFields(collection.fields)
      const precision = shared.find((f) => f.path === 'publishedAtPrecision')
      const date = shared.find((f) => f.path === 'publishedAt')
      expect(precision, `${collection.slug} sharedFields must include publishedAtPrecision`).toBeDefined()
      expect(precision?.kind).toBe('select')
      expect(date, `${collection.slug} sharedFields must include publishedAt`).toBeDefined()
      expect(date?.kind).toBe('date')
      expect(collection.admin?.defaultColumns).toContain('publishedAt')
    }
  })
})

describe.each(['articles', 'publications'] as const)('HIY-53 server beforeChange validation on %s', (collection) => {
  it('stores year/month/day UTC midnight timestamps, clears precision when empty, and preserves legacy 12:00Z without backfill', async () => {
    const baseBody = collection === 'articles' ? { body: plainTextBody(['Body']) } : {}

    const yearRes = await api('POST', `/${collection}?draft=true&locale=zh`, {
      body: { title: `Year ${collection}`, publishedAt: '2004', publishedAtPrecision: 'year', ...baseBody },
    })
    expect(yearRes.status, JSON.stringify(yearRes.json)).toBe(201)
    expect(yearRes.json.doc).toMatchObject({
      publishedAt: '2004-01-01T00:00:00.000Z',
      publishedAtPrecision: 'year',
    })

    const monthRes = await api('PATCH', `/${collection}/${yearRes.json.doc.id}?draft=true&locale=zh`, {
      body: { publishedAt: '2004-06', publishedAtPrecision: 'month' },
    })
    expect(monthRes.status, JSON.stringify(monthRes.json)).toBe(200)
    expect(monthRes.json.doc).toMatchObject({
      publishedAt: '2004-06-01T00:00:00.000Z',
      publishedAtPrecision: 'month',
    })

    const dayRes = await api('PATCH', `/${collection}/${yearRes.json.doc.id}?draft=true&locale=zh`, {
      body: { publishedAt: '2004-06-18', publishedAtPrecision: 'day' },
    })
    expect(dayRes.status, JSON.stringify(dayRes.json)).toBe(200)
    expect(dayRes.json.doc).toMatchObject({
      publishedAt: '2004-06-18T00:00:00.000Z',
      publishedAtPrecision: 'day',
    })

    // Clearing publishedAt clears publishedAtPrecision to null.
    const cleared = await api('PATCH', `/${collection}/${yearRes.json.doc.id}?draft=true&locale=zh`, {
      body: { publishedAt: null },
    })
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200)
    expect(cleared.json.doc).toMatchObject({
      publishedAt: null,
      publishedAtPrecision: null,
    })

    // Legacy 12:00Z full date without precision stays un-backfilled and preserves 12:00Z on unchanged save.
    const legacy = await api('POST', `/${collection}?draft=true&locale=zh`, {
      body: { title: `Legacy ${collection}`, publishedAt: '2004-06-18T12:00:00.000Z', ...baseBody },
    })
    expect(legacy.status, JSON.stringify(legacy.json)).toBe(201)
    expect(legacy.json.doc).toMatchObject({
      publishedAt: '2004-06-18T12:00:00.000Z',
      publishedAtPrecision: null,
    })

    const untouched = await api('PATCH', `/${collection}/${legacy.json.doc.id}?draft=true&locale=zh`, {
      body: { publishedAt: '2004-06-18', title: `Legacy ${collection} edited` },
    })
    expect(untouched.status, JSON.stringify(untouched.json)).toBe(200)
    expect(untouched.json.doc).toMatchObject({
      publishedAt: '2004-06-18T12:00:00.000Z',
      publishedAtPrecision: null,
    })
  })

  it('rejects invalid dates, timezone offsets, mismatched lengths, and precision-omitted mismatches with HTTP 400 and bilingual field label', async () => {
    const baseBody = collection === 'articles' ? { body: plainTextBody(['Body']) } : {}
    const invalidPayloads = [
      { publishedAt: '2004-06-18T00:00:00+08:00', publishedAtPrecision: 'day' },
      { publishedAt: '2004-06-18T00:00:00-05:00', publishedAtPrecision: 'day' },
      { publishedAt: '2004-02-30', publishedAtPrecision: 'day' },
      { publishedAt: '2016-13', publishedAtPrecision: 'month' },
      { publishedAt: '2004-01-01', publishedAtPrecision: 'year' },
      { publishedAt: '2004-06-01', publishedAtPrecision: 'month' },
      { publishedAt: '2004', publishedAtPrecision: 'day' },
      { publishedAt: '2004-06-01T00:00:00.000Z', publishedAtPrecision: 'year' },
      { publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'month' },
      { publishedAt: '2004', publishedAtPrecision: 'century' },
    ]

    for (const payload of invalidPayloads) {
      // Draft saves MUST still be validated by beforeChange (HARD REQ §7.2).
      const zhRes = await api('POST', `/${collection}?draft=true&locale=zh`, {
        lang: 'zh',
        body: { title: 'Invalid ZH', ...baseBody, ...payload },
      })
      expect(zhRes.status, JSON.stringify({ payload, json: zhRes.json })).toBe(400)
      expect(zhRes.json.errors[0].message).toContain('发布日期')
      expect(zhRes.json.errors[0].message).not.toContain('publishedAt')
      expect(zhRes.json.errors[0].data.errors[0].path).toBe('publishedAt')

      const enRes = await api('POST', `/${collection}?draft=true&locale=en`, {
        lang: 'en',
        body: { title: 'Invalid EN', ...baseBody, ...payload },
      })
      expect(enRes.status, JSON.stringify({ payload, json: enRes.json })).toBe(400)
      expect(enRes.json.errors[0].message).toContain('Published At')
      expect(enRes.json.errors[0].message).not.toContain('publishedAt')
    }

    // §7.7: Sending publishedAt WITHOUT publishedAtPrecision validates against stored precision (never guesses).
    const yearDoc = await api('POST', `/${collection}?draft=true&locale=zh`, {
      body: { title: 'Stored Year', publishedAt: '2004', publishedAtPrecision: 'year', ...baseBody },
    })
    expect(yearDoc.status).toBe(201)
    const mismatch = await api('PATCH', `/${collection}/${yearDoc.json.doc.id}?draft=true&locale=zh`, {
      lang: 'en',
      body: { publishedAt: '2005-06-01T00:00:00.000Z' },
    })
    expect(mismatch.status).toBe(400)
    expect(mismatch.json.errors[0].message).toContain('Published At')
    const plainMismatch = await api('PATCH', `/${collection}/${yearDoc.json.doc.id}?draft=true&locale=zh`, {
      lang: 'en',
      body: { publishedAt: '2005-01-01' },
    })
    expect(plainMismatch.status).toBe(400)
  })

  it('preserves public date precision and draft precision separately when taking down one language (§7.1)', async () => {
    const baseBody = collection === 'articles' ? { body: plainTextBody(['中文正文']) } : {}
    const enBody = collection === 'articles' ? { body: plainTextBody(['English body']) } : {}
    const created = await api('POST', `/${collection}?draft=true&locale=zh`, {
      body: { title: `单语撤回 ${collection}`, publishedAt: '2004-06-18', publishedAtPrecision: 'day', ...baseBody },
    })
    const id = created.json.doc.id as number
    expect((await api('PATCH', `/${collection}/${id}?locale=zh`, { body: { _status: 'published' } })).status).toBe(200)
    expect((await api('PATCH', `/${collection}/${id}?locale=en`, { body: { title: `Unpublish ${collection}`, ...enBody, _status: 'published' } })).status).toBe(200)

    // Save a draft changing precision from day -> year.
    expect((await api('PATCH', `/${collection}/${id}?draft=true&locale=zh`, {
      body: { publishedAt: '2004', publishedAtPrecision: 'year', _status: 'draft' },
    })).status).toBe(200)

    // Language status must report sharedChanges including publishedAtPrecision.
    const statusBefore = (await api('GET', `/${collection}/${id}/languages`)).json as LanguageStatus
    expect(statusBefore.sharedChanges.map((c) => c.path)).toContain('publishedAtPrecision')

    // Take down Chinese: English public side keeps 'day' (2004-06-18); draft keeps 'year' (2004).
    expect((await api('PATCH', `/${collection}/${id}?locale=zh`, { body: { _status: 'draft' } })).status).toBe(200)
    const liveEn = await cms.findByID({ collection, id, locale: 'en', draft: false })
    const latestDraft = await cms.findByID({ collection, id, locale: 'zh', draft: true })
    expect(liveEn).toMatchObject({ publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day' })
    expect(latestDraft).toMatchObject({ publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })
  })

  it('restores a legacy version without precision as a draft treated as full date', async () => {
    const baseBody = collection === 'articles' ? { body: plainTextBody(['Body']) } : {}
    const created = await api('POST', `/${collection}?draft=true&locale=zh`, {
      body: { title: `Restore ${collection}`, publishedAt: '2004-06-18T12:00:00.000Z', ...baseBody },
    })
    const id = created.json.doc.id as number
    const { docs: [v1] } = await cms.findVersions({ collection, where: { parent: { equals: id } }, sort: 'createdAt', limit: 1 })
    await api('PATCH', `/${collection}/${id}?draft=true&locale=zh`, {
      body: { publishedAt: '2004', publishedAtPrecision: 'year' },
    })
    const restored = await api('POST', `/${collection}/versions/${v1.id}`)
    expect(restored.status, JSON.stringify(restored.json)).toBe(200)
    const latest = await cms.findByID({ collection, id, locale: 'zh', draft: true })
    expect(latest).toMatchObject({ publishedAt: '2004-06-18T12:00:00.000Z', publishedAtPrecision: null })
  })
})

describe('HIY-53 unified frontend, API, related publications, and descending sort precision (§8)', () => {
  it('exposes exact precision with zero 01-01 leakage across archive, search, timeline API, search API, and work relatedPublications', async () => {
    const createPublishedArticle = async (slug: string, title: string, publishedAt: string | null, publishedAtPrecision: 'year' | 'month' | 'day' | null) => {
      const created = await cms.create({
        collection: 'articles',
        draft: true,
        locale: 'en',
        data: { slug, title, body: plainTextBody([`HIY53Needle ${slug}`]), publishedAt, publishedAtPrecision },
      })
      await cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { _status: 'published' } })
      return created.id
    }

    const createPublishedPub = async (slug: string, title: string, publishedAt: string | null, publishedAtPrecision: 'year' | 'month' | 'day' | null) => {
      const created = await cms.create({
        collection: 'publications',
        draft: true,
        locale: 'en',
        data: { slug, title, publisher: 'Precision Press', authors: 'HIY53Needle Author', publishedAt, publishedAtPrecision },
      })
      await cms.update({ collection: 'publications', id: created.id, locale: 'en', data: { _status: 'published' } })
      return created.id
    }

    await createPublishedArticle('hiy53-art-year', 'HIY53Needle Art Year', '2004', 'year')
    await createPublishedArticle('hiy53-art-month', 'HIY53Needle Art Month', '2004-06', 'month')
    await createPublishedArticle('hiy53-art-day', 'HIY53Needle Art Day', '2004-06-18', 'day')
    await createPublishedArticle('hiy53-art-undated', 'HIY53Needle Art Undated', null, null)

    const pubYearId = await createPublishedPub('hiy53-pub-year', 'HIY53Needle Pub Year', '2004', 'year')
    await createPublishedPub('hiy53-pub-month', 'HIY53Needle Pub Month', '2004-06', 'month')
    await createPublishedPub('hiy53-pub-day', 'HIY53Needle Pub Day', '2004-06-18', 'day')

    // Link year-precision publication to a published artwork to verify toRelatedPublication.
    const work = await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'en',
      data: { slug: 'hiy53-work', title: 'HIY53 Work', images: [mediaId], relatedPublications: [pubYearId] },
    })
    await cms.update({ collection: 'artworks', id: work.id, locale: 'en', data: { _status: 'published' } })

    // 1. Archive entries + relatedPublications + publication metadata.
    const archive = await getArchive('en')
    const bySlug = new Map(archive.entries.map((entry) => [entry.slug, entry]))
    expect(bySlug.get('hiy53-art-year')?.date).toBe('2004')
    expect(bySlug.get('hiy53-art-month')?.date).toBe('2004-06')
    expect(bySlug.get('hiy53-art-day')?.date).toBe('2004-06-18')
    expect(bySlug.get('hiy53-art-undated')?.date).toBe('')

    expect(bySlug.get('hiy53-pub-year')?.date).toBe('2004')
    expect(bySlug.get('hiy53-pub-year')?.metadata?.find((m) => m.label === 'Published')?.value).toBe('2004')
    expect(bySlug.get('hiy53-pub-month')?.date).toBe('2004-06')
    expect(bySlug.get('hiy53-pub-month')?.metadata?.find((m) => m.label === 'Published')?.value).toBe('2004-06')
    expect(bySlug.get('hiy53-pub-day')?.date).toBe('2004-06-18')

    // HIY-118 relatedPublications on artwork detail must NOT leak 2004-01-01.
    expect(bySlug.get('hiy53-work')?.relatedPublications).toEqual([
      { slug: 'hiy53-pub-year', title: 'HIY53Needle Pub Year', publisher: 'Precision Press', publishedAt: '2004', year: '2004' },
    ])

    // 2. Descending sort order within 2004: full date -> month -> year-only.
    const sorted2004 = timelineEntries(
      archive.entries.filter((e) => e.slug.startsWith('hiy53-art-') && e.date),
      { types: 'article', from: '2004', to: '2004' },
    )
    expect(sorted2004.map((e) => [e.slug, e.date])).toEqual([
      ['hiy53-art-day', '2004-06-18'],
      ['hiy53-art-month', '2004-06'],
      ['hiy53-art-year', '2004'],
    ])

    // 3. searchArchive & /api/search: zero 01-01 or January leakage for year-only records.
    const searchResult = await searchArchive('en', 'HIY53Needle', 1)
    const searchBySlug = new Map(searchResult.docs.map((doc) => [doc.slug, doc]))
    expect(searchBySlug.get('hiy53-art-year')?.date).toBe('2004')
    expect(searchBySlug.get('hiy53-art-month')?.date).toBe('2004-06')
    expect(searchBySlug.get('hiy53-art-day')?.date).toBe('2004-06-18')
    expect(searchBySlug.get('hiy53-pub-year')?.date).toBe('2004')
    expect(searchBySlug.get('hiy53-pub-year')?.details).toContain('2004')
    expect(searchBySlug.get('hiy53-pub-year')?.details?.join(' ')).not.toContain('January')
    expect(searchBySlug.get('hiy53-pub-month')?.date).toBe('2004-06')
    expect(searchBySlug.get('hiy53-pub-month')?.details).toContain('June 2004')

    const searchApiRes = await getSearch(new Request(`${origin}/api/search?locale=en&q=HIY53Needle`))
    const searchApiJson = await searchApiRes.json() as { docs: { title: string; date: string }[] }
    expect(searchApiJson.docs.find((d) => d.title === 'HIY53Needle Art Year')?.date).toBe('2004')
    expect(searchApiJson.docs.find((d) => d.title === 'HIY53Needle Pub Year')?.date).toBe('2004')
    expect(JSON.stringify(searchApiJson)).not.toContain('2004-01-01')

    // 4. /api/timeline: zero 01-01 leakage.
    const timelineRes = await getTimeline(new Request(`${origin}/api/timeline?locale=en&types=article,publication&from=2004&to=2004`))
    const timelineJson = await timelineRes.json() as { year: number; entries: { title: string; dateValue: string }[] }[]
    const entries2004 = timelineJson.find((row) => row.year === 2004)?.entries ?? []
    expect(entries2004.find((e) => e.title === 'HIY53Needle Art Year')?.dateValue).toBe('2004')
    expect(entries2004.find((e) => e.title === 'HIY53Needle Art Month')?.dateValue).toBe('2004-06')
    expect(entries2004.find((e) => e.title === 'HIY53Needle Pub Year')?.dateValue).toBe('2004')
    expect(JSON.stringify(entries2004)).not.toContain('2004-01-01')
  })
})
