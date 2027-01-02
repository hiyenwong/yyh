import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import sitemap from '../../../src/app/sitemap'
import { entryLanguages, getArchive } from '../../../src/lib/content/archive'
import type { LanguageStatus } from '../../../src/lib/content/languages'
import { searchArchive } from '../../../src/lib/content/search'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'
import { bilingual } from '../../unit/mode'

let cms: Payload
let image: number
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'plate.png', size: data.length } })).id
  const account = { email: 'languages@example.test', password: 'long-enough-password' }
  token = (await createAndLoginMfaUser(cms, { ...account, role: 'editor', assignedCollections: [...manageableKeys] })).token
})
afterAll(async () => { await cms?.destroy() })

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
async function api(method: Method, path: string, { body, signedIn = true }: { body?: unknown; signedIn?: boolean } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) },
  })
  const slug = url.pathname.split('/').slice(2)
  const response = await { GET, POST, PATCH, DELETE }[method](request, { params: Promise.resolve({ slug }) })
  return { status: response.status, json: await response.json(), text: '' }
}
const visit = async (path: string) => JSON.stringify((await api('GET', path, { signedIn: false })).json)
const languageStatus = async (id: number): Promise<LanguageStatus> => (await api('GET', `/artworks/${id}/languages`)).json

async function chineseWork(slug: string, data: Record<string, unknown> = {}) {
  const { id } = await cms.create({ collection: 'artworks', locale: 'zh', draft: true, data: { title: `${slug}中文`, slug, images: [image], ...data } })
  return id
}
const publish = (id: number, locale: 'en' | 'zh', data: Record<string, unknown> = {}) =>
  cms.update({ collection: 'artworks', id, locale, data: { ...data, _status: 'published' } })
const draft = (id: number, locale: 'en' | 'zh', data: Record<string, unknown>) =>
  cms.update({ collection: 'artworks', id, locale, draft: true, data: { ...data, _status: 'draft' } })
async function shown(slug: string) {
  const [en, zh] = await Promise.all((['en', 'zh'] as const).map(async (locale) =>
    (await getArchive(locale)).entries.find((entry) => entry.slug === slug)))
  return { en, zh }
}

it.runIf(bilingual)('publishes Chinese alone and keeps every trace of the English draft private', async () => {
  const id = await chineseWork('solo')
  await draft(id, 'en', { title: 'Secret draft title', summary: 'Secret draft summary', seo: { title: 'Secret seo' } })
  await publish(id, 'zh')

  const { en, zh } = await shown('solo')
  expect(en).toBeUndefined()
  // No English text fills the empty Chinese summary, while the image description still falls back.
  expect(zh).toMatchObject({ title: 'solo中文', summary: undefined, images: [{ alt: 'Plate' }] })
  expect((await searchArchive('en', 'Secret', 1)).totalDocs).toBe(0)
  expect((await searchArchive('zh', 'Secret', 1)).totalDocs).toBe(0)
  expect((await searchArchive('zh', 'solo', 1)).docs).toMatchObject([{ title: 'solo中文' }])
  const urls = (await sitemap()).map(({ url }) => url)
  expect(urls.some((url) => url.endsWith('/zh/works/solo'))).toBe(true)
  expect(urls.some((url) => url.endsWith('/en/works/solo'))).toBe(false)
  expect(await entryLanguages({ type: 'artwork', slug: 'solo' })).toEqual(['zh'])

  for (const locale of ['', 'locale=en', 'locale=zh', 'locale=all', 'locale=zh&fallback-locale=en', 'locale=en&draft=true', 'locale=all&draft=true']) {
    for (const path of [`/artworks?${locale}`, `/artworks/${id}?${locale}`, `/artworks?${locale}&select[summary]=true`]) {
      expect(await visit(path), path).not.toContain('Secret')
    }
  }
  expect(await visit('/artworks?locale=zh')).toContain('solo中文')
  // Filtering must not reveal hidden text either.
  for (const query of ['locale=all&where[title][like]=Secret', 'locale=zh&where[title.en][like]=Secret', 'locale=zh&where[seo.title.en][like]=Secret', 'locale=zh&where[title.en][like]=Nothing']) {
    expect((await api('GET', `/artworks?${query}`, { signedIn: false })).json.docs ?? [], query).toEqual([])
  }
  await publish(id, 'en')
  for (const query of ['locale=all&where[title][like]=Secret', 'locale=en&where[title][like]=Secret', 'locale=zh&select[title]=true&where[title][like]=solo']) {
    expect((await api('GET', `/artworks?${query}`, { signedIn: false })).json.docs, query).toMatchObject([{ id, title: expect.anything() }])
  }
  await cms.update({ collection: 'artworks', id, locale: 'en', data: { _status: 'draft' } })
  const { id: hidden } = await cms.create({ collection: 'artworks', locale: 'en', draft: true, data: { title: 'Secret from the start', slug: 'hidden', images: [image] } })
  await publish(hidden, 'zh', { title: '隐藏' })
  const article = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: 'Linking', summary: 'About both', body: plainTextBody(['About both']), relatedArtworks: [id, hidden] } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', draft: true, data: { title: '关联', summary: '两件作品', body: plainTextBody(['两件作品']) } })
  await cms.update({ collection: 'articles', id: article.id, publishAllLocales: true, data: { _status: 'published' } })
  expect((await api('GET', '/articles?locale=en', { signedIn: false })).json.docs).toMatchObject([{ id: article.id }])
  expect(await visit('/articles?locale=zh&depth=2')).not.toContain('Secret')
  // Guessing hidden text through a filter or an order must not work, on related records either.
  for (const query of [
    'artworks?locale=zh&where[title.en][like]=Secret', 'artworks?locale=zh&where[or][0][and][0][title.en][like]=Secret', 'artworks?locale=zh&sort=title.en',
    'artworks/count?locale=zh&where[title.en][like]=Secret', 'articles?locale=en&where[relatedArtworks.title][like]=Secret', 'articles?locale=zh&where[relatedArtworks.title.en][like]=Secret',
  ]) expect((await api('GET', `/${query}`, { signedIn: false })).status, query).toBe(400)
  for (const query of ['artworks?locale=all&where[title][like]=Secret', 'artworks?locale=en&where[title][like]=Secret']) {
    expect((await api('GET', `/${query}`, { signedIn: false })).json.docs, query).toEqual([])
  }
  expect((await api('GET', '/artworks?locale=zh&where[title.en][like]=Secret')).json.docs).toHaveLength(2)
  expect((await api('GET', `/artworks/${id}/languages`, { signedIn: false })).status).toBe(403)
  expect((await api('GET', '/translationReviews', { signedIn: false })).status).toBe(403)
})

it('keeps the public text of one language while the other is edited, published or taken down', async () => {
  const id = await chineseWork('both', { body: plainTextBody(['中文简介']) })
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Both' })
  await draft(id, 'en', { title: 'Both, next version' })
  await publish(id, 'zh', { title: '新标题' })
  expect(await shown('both')).toMatchObject({ en: { title: 'Both', summary: undefined }, zh: { title: '新标题', summary: '中文简介' } })
  const saved = await cms.findByID({ collection: 'artworks', id, locale: 'all', draft: true })
  expect(saved.title).toEqual({ en: 'Both, next version', zh: '新标题' })

  await cms.update({ collection: 'artworks', id, locale: 'en', data: { _status: 'draft' } })
  expect(await shown('both')).toMatchObject({ en: undefined, zh: { title: '新标题' } })
  await publish(id, 'en')
  expect((await shown('both')).en?.title).toBe('Both, next version')
  await cms.update({ collection: 'artworks', id, unpublishAllLocales: true, data: {} })
  expect(await shown('both')).toEqual({ en: undefined, zh: undefined })
})

it('checks only the language being published', async () => {
  const id = await chineseWork('gate', { images: [] })
  await expect(publish(id, 'zh')).rejects.toMatchObject({ data: { errors: [{ path: 'images' }] } })
  await draft(id, 'zh', { images: [image] })
  await publish(id, 'zh')
  await expect(publish(id, 'en')).rejects.toMatchObject({ data: { errors: [{ path: 'title' }] } })
  await expect(cms.update({ collection: 'artworks', id, publishAllLocales: true, data: { _status: 'published' } })).rejects.toThrow()
  await expect(publish(id, 'zh', { title: '  ' })).rejects.toThrow()
  await expect(cms.update({ collection: 'artworks', id, locale: 'zh', data: { title: '' } })).rejects.toThrow()
  expect(await shown('gate')).toMatchObject({ en: undefined, zh: { title: 'gate中文' } })
  await draft(id, 'en', { title: 'Gate' })
  await cms.update({ collection: 'artworks', id, publishAllLocales: true, data: { _status: 'published' } })
  expect((await shown('gate')).en?.title).toBe('Gate')
})

it('shares images and dates, and does not publish their draft when a language is taken down', async () => {
  const id = await chineseWork('shared', { dateValue: '1980', datePrecision: 'year' })
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Shared' })
  await draft(id, 'zh', { dateValue: '1990', catalogueNumber: 'B-7', seo: { image } })
  expect(await shown('shared')).toMatchObject({ en: { date: '1980' }, zh: { date: '1980' } })

  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'draft' } })
  expect(await shown('shared')).toMatchObject({ en: { date: '1980', title: 'Shared' }, zh: undefined })
  const live = await cms.findByID({ collection: 'artworks', id, depth: 0, locale: 'en', draft: false })
  expect(live).toMatchObject({ year: 1980, publishedOnce: 'en,zh', seo: { image: null }, catalogueNumber: null, images: [image] })
  const kept = await cms.findByID({ collection: 'artworks', id, depth: 0, locale: 'zh', draft: true })
  expect(kept).toMatchObject({ dateValue: '1990', year: 1990, catalogueNumber: 'B-7', seo: { image }, title: 'shared中文' })

  await publish(id, 'en')
  expect(await shown('shared')).toMatchObject({ en: { date: '1990' }, zh: undefined })
})

it('marks a published translation for review only when the original text changed', async () => {
  const id = await chineseWork('review')
  expect((await cms.findByID({ collection: 'artworks', id, locale: 'zh', draft: true })).baseLocale).toBe('zh')
  await publish(id, 'zh', { summary: '一' })
  expect((await languageStatus(id)).needsReview).toBe(false)
  await publish(id, 'en', { title: 'Review' })
  await publish(id, 'zh', { catalogueNumber: 'C-1' })
  expect((await languageStatus(id)).needsReview).toBe(false)
  await draft(id, 'zh', { summary: '二' })
  expect((await languageStatus(id)).needsReview).toBe(false)
  await publish(id, 'zh')
  expect(await languageStatus(id)).toMatchObject({ needsReview: true, baseLocale: 'zh' })
  await publish(id, 'zh', { summary: '三' })
  expect((await shown('review')).en?.title).toBe('Review')
  expect(await visit(`/artworks/${id}?locale=en`)).not.toMatch(/review"?:/i)

  expect((await api('POST', `/artworks/${id}/translation-reviewed`, { signedIn: false })).status).toBe(403)
  expect((await api('POST', `/artworks/${id}/translation-reviewed`)).status).toBe(200)
  expect((await languageStatus(id)).needsReview).toBe(false)
  await publish(id, 'zh', { summary: '四' })
  await publish(id, 'en')
  expect((await languageStatus(id)).needsReview).toBe(false)
  await publish(id, 'zh', { summary: '五' })
  await cms.delete({ collection: 'artworks', id })
  expect((await cms.count({ collection: 'translationReviews' })).totalDocs).toBe(0)
})

it('reports what each language still needs', async () => {
  const id = await chineseWork('status', { images: [] })
  expect(await languageStatus(id)).toMatchObject({ shared: {}, languages: {
    zh: { isPublished: false, missing: [{ path: 'images' }] }, en: { isPublished: false, missing: [{ path: 'title' }, { path: 'images' }] },
  } })
  await publish(id, 'zh', { images: [image] })
  await draft(id, 'zh', { title: '改' })
  expect(await languageStatus(id)).toMatchObject({ shared: { images: [image], slug: 'status' }, languages: {
    zh: { isPublished: true, hasChanges: true, missing: [] }, en: { isPublished: false, missing: [{ path: 'title' }] },
  } })
})

it('restores an old version as a draft without changing either public page', async () => {
  const id = await chineseWork('restore')
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Restore' })
  await publish(id, 'zh', { title: '第二版' })
  const { docs } = await cms.findVersions({ collection: 'artworks', where: { parent: { equals: id } }, sort: 'createdAt', locale: 'zh' })
  await expect(cms.restoreVersion({ collection: 'artworks', id: docs[0].id })).rejects.toThrow()
  const restored = await api('POST', `/artworks/versions/${docs[0].id}`)
  expect(restored.status).toBe(200)
  expect(await shown('restore')).toMatchObject({ en: { title: 'Restore' }, zh: { title: '第二版' } })
  const saved = await cms.findByID({ collection: 'artworks', id, locale: 'zh', draft: true, depth: 0 })
  expect(saved).toMatchObject({ title: 'restore中文', images: [image], _status: 'draft' })
  await publish(id, 'zh')
  expect((await shown('restore')).zh?.title).toBe('restore中文')
})

it('locks the address after the first publication in any language', async () => {
  const id = await chineseWork('address')
  await draft(id, 'zh', { slug: 'address-two' })
  await publish(id, 'zh')
  await expect(draft(id, 'en', { slug: 'address-three' })).rejects.toMatchObject({ data: { errors: [{ path: 'slug' }] } })
  await cms.update({ collection: 'artworks', id, unpublishAllLocales: true, data: {} })
  await expect(draft(id, 'zh', { slug: 'address-three' })).rejects.toThrow()
  await expect(draft(id, 'zh', { slug: 'address-two', title: '仍可保存' })).resolves.toBeTruthy()
})

it('publishes several works in the language of the list, and a bulk take-down covers both languages', async () => {
  const ids = [await chineseWork('bulk-a'), await chineseWork('bulk-b')]
  const query = `locale=zh&where[and][0][id][in]=${ids.join(',')}`
  const published = await api('PATCH', `/artworks?${query}&where[and][1][_status][not_equals]=published&draft=true`, { body: { _status: 'published' } })
  expect(published.json).toMatchObject({ errors: [], docs: [{}, {}] })
  expect(await shown('bulk-a')).toMatchObject({ en: undefined, zh: { title: 'bulk-a中文' } })
  await Promise.all(ids.map((id) => draft(id, 'en', { title: `Bulk ${id}`, catalogueNumber: `N-${id}` })))
  await api('PATCH', `/artworks?locale=en&where[id][in]=${ids.join(',')}&where[_status][not_equals]=published&draft=true`, { body: { _status: 'published' } })
  await Promise.all(ids.map((id) => draft(id, 'en', { catalogueNumber: `D-${id}` })))
  const removed = await api('PATCH', `/artworks?${query}`, { body: { _status: 'draft' } })
  expect(removed.json.errors).toEqual([])
  for (const id of ids) {
    expect(await cms.findByID({ collection: 'artworks', id, locale: 'en', draft: false })).toMatchObject({ _status: 'draft' })
    expect((await api('GET', `/artworks/${id}?locale=en`, { signedIn: false })).status).toBe(404)
    expect(await cms.findByID({ collection: 'artworks', id, locale: 'en', draft: true })).toMatchObject({ catalogueNumber: `D-${id}` })
  }
  expect(await shown('bulk-b')).toEqual({ en: undefined, zh: undefined })
})

it('lets the home page use a work published in one language and shows it only there', async () => {
  const id = await chineseWork('home-solo')
  await expect(cms.updateGlobal({ slug: 'homePage', data: { featuredArtwork: id, _status: 'published' } })).rejects.toThrow()
  await publish(id, 'zh')
  await cms.updateGlobal({ slug: 'homePage', data: { featuredArtwork: id, otherWorks: [id], _status: 'published' } })
  expect((await getArchive('zh'))).toMatchObject({ featured: 'home-solo', homeWorks: { other: ['home-solo'] } })
  // Selected but not public here: the group stays empty, which differs from nothing selected.
  expect((await getArchive('en'))).toMatchObject({ featured: undefined, homeWorks: { other: [] } })
  expect((await getArchive('en')).featuredExhibitions).toBeUndefined()
  const article = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '文', summary: '摘要', body: plainTextBody(['正文']), slug: 'linked', relatedArtworks: [id] } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'en', draft: true, data: { title: 'Text', summary: 'Summary', body: plainTextBody(['Body']) } })
  await cms.update({ collection: 'articles', id: article.id, publishAllLocales: true, data: { _status: 'published' } })
  expect(await shown('linked')).toMatchObject({ en: { related: [] }, zh: { related: ['home-solo'] } })
})

it('keeps a duplicate private in every language, with an address that can still change', async () => {
  const id = await chineseWork('original')
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Original' })
  for (const locale of ['en', 'zh']) {
    const { status, json } = await api('POST', `/artworks/${id}/duplicate?locale=${locale}`, { body: { _status: 'draft' } })
    expect(status, JSON.stringify(json)).toBe(200)
    const copy = await cms.findByID({ collection: 'artworks', id: json.doc.id, locale: 'all', draft: false, depth: 0 })
    expect(copy).toMatchObject({ _status: { en: 'draft', zh: 'draft' }, publishedOnce: null, images: [image] })
    expect(copy.slug).toMatch(/^original-[0-9a-f]{8}$/)
    expect(await shown(copy.slug)).toEqual({ en: undefined, zh: undefined })
    await expect(draft(copy.id, 'zh', { slug: `renamed-${locale}` })).resolves.toMatchObject({ slug: `renamed-${locale}` })
  }
})

it('publishes a new work straight away, in the chosen language only', async () => {
  const body = { title: '直接发布', slug: 'direct', images: [image], _status: 'published' }
  const path = '/artworks?depth=0&locale=zh&publishSpecificLocale=zh'
  expect((await api('POST', path, { body: { ...body, images: [] } })).status).toBe(400)
  const { status, json } = await api('POST', path, { body })
  expect(status, JSON.stringify(json)).toBe(201)
  expect(await shown('direct')).toMatchObject({ en: undefined, zh: { title: '直接发布' } })
  await expect(draft(json.doc.id, 'zh', { slug: 'other' })).rejects.toThrow()
})

it('saves text copied from the other language as a draft', async () => {
  const id = await chineseWork('copied')
  await publish(id, 'zh')
  await cms.update({ collection: 'artworks', id, locale: 'en', draft: true, data: { title: 'copied中文', _status: 'published' } })
  expect(await shown('copied')).toMatchObject({ en: undefined, zh: { title: 'copied中文' } })
  expect((await cms.findByID({ collection: 'artworks', id, locale: 'en', draft: true })).title).toBe('copied中文')
})

it('keeps newer drafts when a bulk request changes published works', async () => {
  const id = await chineseWork('bulk-draft', { summary: '一', body: plainTextBody(['一']) })
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Bulk draft' })
  await draft(id, 'zh', { summary: '草稿', body: plainTextBody(['草稿']) })
  await draft(id, 'en', { summary: 'Draft', body: plainTextBody(['Draft']) })
  for (const body of [{ catalogueNumber: 'X-1' }, { _status: 'published' }]) {
    const { json } = await api('PATCH', `/artworks?locale=zh&where[id][in]=${id}`, { body })
    expect(json.errors).toEqual([])
    const saved = await cms.findByID({ collection: 'artworks', id, locale: 'all', draft: true })
    expect(saved).toMatchObject({ summary: { en: 'Draft', zh: '草稿' }, catalogueNumber: 'X-1' })
    expect(await shown('bulk-draft')).toMatchObject({ en: { summary: undefined }, zh: { summary: '一' } })
  }
})

it('reviews translations across takedowns, first publications and partial responses', async () => {
  const id = await chineseWork('takedown', { summary: '一' })
  await draft(id, 'zh', { summary: '二' })
  await publish(id, 'en', { title: 'Takedown' })
  await publish(id, 'zh')
  expect((await languageStatus(id)).needsReview).toBe(false)
  await draft(id, 'zh', { summary: '三' })
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'draft' } })
  expect((await languageStatus(id)).needsReview).toBe(false)
  await publish(id, 'zh')
  expect((await languageStatus(id)).needsReview).toBe(true)
  await api('POST', `/artworks/${id}/translation-reviewed`)
  await api('PATCH', `/artworks/${id}?locale=zh&select[title]=true`, { body: { _status: 'published', summary: '四' } })
  expect((await languageStatus(id)).needsReview).toBe(true)
})

it('accepts requests for both languages at once only as drafts', async () => {
  const id = await chineseWork('partial', { summary: '一' })
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Partial' })
  await draft(id, 'zh', { summary: '草稿' })
  const before = await shown('partial')
  for (const body of [{ summary: { en: 'New' } }, { _status: { zh: 'draft' }, images: [] }, { _status: { en: 'published' } }, { _status: 'published' }, { _status: 'draft' }]) {
    expect((await api('PATCH', `/artworks/${id}?locale=all`, { body })).status, JSON.stringify(body)).toBe(400)
  }
  expect((await api('PATCH', `/artworks/${id}?locale=all&draft=true`, { body: { summary: { en: 'New' } } })).status).toBe(200)
  expect(await shown('partial')).toEqual(before)
  expect((await cms.findByID({ collection: 'artworks', id, locale: 'all', draft: true })).summary).toEqual({ en: 'New', zh: '草稿' })
})

it('refuses a save that does not say whether to publish pending changes', async () => {
  const id = await chineseWork('unclear')
  await publish(id, 'zh')
  await publish(id, 'en', { title: 'Unclear' })
  await draft(id, 'zh', { catalogueNumber: 'D-1' })
  expect((await languageStatus(id)).languages).toMatchObject({ zh: { hasChanges: true }, en: { hasChanges: true } })
  expect((await api('PATCH', `/artworks/${id}?locale=en`, { body: { summary: 'Fix' } })).status).toBe(400)
  expect(await shown('unclear')).toMatchObject({ en: { title: 'Unclear' }, zh: {} })
})

it('keeps the address locked after old versions are deleted', async () => {
  const id = await chineseWork('pruned')
  await publish(id, 'zh')
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'draft' } })
  for (let index = 0; index < 26; index++) await draft(id, 'zh', { catalogueNumber: String(index) })
  await expect(draft(id, 'zh', { slug: 'moved' })).rejects.toThrow()
  expect(await visit('/artworks?locale=zh')).not.toContain('publishedOnce')
})

// The list's bulk "Unpublish" sends one language and no ID, and means to take the entries down.
it('takes both languages down in a bulk take-down from the list, and keeps both drafts', async () => {
  const work = await chineseWork('bulk-down', { summary: '批量摘要' })
  await publish(work, 'zh')
  await publish(work, 'en', { title: 'Bulk down' })
  const article = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: 'Bulk article', summary: 'Excerpt', body: plainTextBody(['Bulk body']), type: 'literature' } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', draft: true, data: { title: '批量文章', summary: '摘录', body: plainTextBody(['批量正文']) } })
  await cms.update({ collection: 'articles', id: article.id, publishAllLocales: true, data: { _status: 'published' } })

  for (const [collection, id, title] of [['artworks', work, 'Bulk down'], ['articles', article.id, 'Bulk article']] as const) {
    for (const locale of ['en', 'zh']) expect((await api('GET', `/${collection}/${id}?locale=${locale}`, { signedIn: false })).status, `${collection} ${locale} before`).toBe(200)
    const down = await api('PATCH', `/${collection}?locale=zh&where[id][in]=${id}`, { body: { _status: 'draft' } })
    expect(down.status, JSON.stringify(down.json)).toBe(200)
    for (const locale of ['en', 'zh']) expect((await api('GET', `/${collection}/${id}?locale=${locale}`, { signedIn: false })).status, `${collection} ${locale} after`).toBe(404)
    const saved = await cms.findByID({ collection, id, locale: 'all', draft: true }) as unknown as { title: Record<string, string> }
    expect(saved.title.en).toBe(title)
    expect(saved.title.zh).toBeTruthy()
  }
})

// The list asks for entries whose status in its own language is not a draft, which leaves out entries public in the other language only.
it('takes down entries that are public in English only, Chinese only, or both, in one bulk take-down', async () => {
  const made = async (label: string) => {
    const created = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: `Mixed ${label}`, summary: 'Excerpt', body: plainTextBody(['Mixed body']), type: 'literature' } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: `混合${label}`, summary: '摘录', body: plainTextBody(['混合正文']) } })
    return created.id
  }
  const [onlyEn, onlyZh, both, afterZhDown] = [await made('en'), await made('zh'), await made('both'), await made('later')]
  await cms.update({ collection: 'articles', id: onlyEn, locale: 'en', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: onlyZh, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: both, publishAllLocales: true, data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: afterZhDown, publishAllLocales: true, data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: afterZhDown, locale: 'zh', data: { _status: 'draft' } })
  const ids = [onlyEn, onlyZh, both, afterZhDown]
  const down = await api('PATCH', `/articles?locale=zh&where[and][0][_status][not_equals]=draft&where[and][1][id][in]=${ids.join(',')}`, { body: { _status: 'draft' } })
  expect(down.status, JSON.stringify(down.json)).toBe(200)
  expect(down.json.docs, JSON.stringify(down.json)).toHaveLength(4)
  expect(down.json.errors).toEqual([])
  for (const id of ids) {
    for (const locale of ['en', 'zh']) expect((await api('GET', `/articles/${id}?locale=${locale}`, { signedIn: false })).status, `${id} ${locale}`).toBe(404)
    const saved = await cms.findByID({ collection: 'articles', id, locale: 'all', draft: true }) as unknown as { title: Record<string, string> }
    expect(saved.title.en).toBeTruthy()
    expect(saved.title.zh).toBeTruthy()
  }
})

// A filter set in the list keeps its own meaning: "status is not draft" there is about the language of the list.
it('takes down only what the list shows when the list has its own status filter', async () => {
  const made = async (label: string) => {
    const created = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: `Filtered ${label}`, summary: 'Excerpt', body: plainTextBody(['Filtered body']), type: 'literature' } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: `筛选${label}`, summary: '摘录', body: plainTextBody(['筛选正文']) } })
    return created.id
  }
  const [shownZh, onlyEn, zhDownEnPublic] = [await made('zh'), await made('en'), await made('later')]
  await cms.update({ collection: 'articles', id: shownZh, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: onlyEn, locale: 'en', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: zhDownEnPublic, publishAllLocales: true, data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: zhDownEnPublic, locale: 'zh', data: { _status: 'draft' } })
  const ids = [shownZh, onlyEn, zhDownEnPublic].join(',')
  const query = `where[and][0][_status][not_equals]=draft&where[and][1][and][0][_status][not_equals]=draft&where[and][2][id][in]=${ids}`
  const down = await api('PATCH', `/articles?locale=zh&${query}`, { body: { _status: 'draft' } })
  expect(down.status, JSON.stringify(down.json)).toBe(200)
  expect(down.json.docs.map((doc: { id: number }) => doc.id), JSON.stringify(down.json)).toEqual([shownZh])
  expect((await api('GET', `/articles/${shownZh}?locale=zh`, { signedIn: false })).status).toBe(404)
  expect((await api('GET', `/articles/${onlyEn}?locale=en`, { signedIn: false })).status).toBe(200)
  expect((await api('GET', `/articles/${zhDownEnPublic}?locale=en`, { signedIn: false })).status).toBe(200)
  // Selecting entries by hand, with no filter, still takes down entries public in the other language only.
  const all = await api('PATCH', `/articles?locale=zh&where[and][0][_status][not_equals]=draft&where[and][1][id][in]=${onlyEn},${zhDownEnPublic}`, { body: { _status: 'draft' } })
  expect(all.json.docs).toHaveLength(2)
  for (const id of [onlyEn, zhDownEnPublic]) expect((await api('GET', `/articles/${id}?locale=en`, { signedIn: false })).status).toBe(404)
})
