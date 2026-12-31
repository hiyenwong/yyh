import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

let cms: Payload
let image: number
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'plate.png', size: data.length } })).id
  const account = { email: 'discard@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })
beforeEach(() => { vi.restoreAllMocks() })

type Method = 'GET' | 'POST' | 'PATCH'
async function api(method: Method, path: string, { body, signedIn = true, language }: { body?: unknown; signedIn?: boolean; language?: string } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(language && { 'Accept-Language': language }), ...(signedIn && { Authorization: `JWT ${token}` }) },
  })
  const response = await { GET, POST, PATCH }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : undefined }
}

// What a visitor reads. Only the update time may move.
function withoutUpdateTime(record: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'updatedAt'))
}
const visitor = async (path: string) => {
  return withoutUpdateTime((await api('GET', path, { signedIn: false })).json ?? {})
}
const editor = async (path: string) => (await api('GET', path)).json
// Every field of the public record, in both languages, as the database holds it.
async function publicRecord(slug: 'quotes' | 'homePage', id?: number) {
  const record = slug === 'homePage'
    ? await cms.db.findGlobal({ slug, locale: 'all', req: undefined as never })
    : await cms.db.findOne({ collection: slug, locale: 'all', where: { id: { equals: id } } })
  return JSON.stringify(withoutUpdateTime(record as Record<string, unknown>))
}
async function versionTexts(slug: 'quotes', id: number): Promise<string> {
  const { docs } = await cms.findVersions({ collection: slug, where: { parent: { equals: id } }, locale: 'all', limit: 100, pagination: false })
  return JSON.stringify(docs.map((doc) => doc.version.text))
}
async function versionCount(slug: 'quotes', id: number): Promise<number> {
  return (await cms.countVersions({ collection: slug, where: { parent: { equals: id } } })).totalDocs
}
async function unpublishedChanges(id: number): Promise<number> {
  const live = await cms.findByID({ collection: 'quotes', id, depth: 0, overrideAccess: true, locale: 'en' })
  return (await cms.countVersions({ collection: 'quotes', where: { and: [
    { parent: { equals: id } }, { 'version._status': { equals: 'draft' } }, { updatedAt: { greater_than: live.updatedAt } },
  ] } })).totalDocs
}

async function publishedQuote(en: string, zh: string): Promise<number> {
  const created = await api('POST', '/quotes?locale=en', { body: { text: en, _status: 'published' } })
  expect(created.status, JSON.stringify(created.json)).toBe(201)
  const id = created.json.doc.id as number
  expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: zh, _status: 'published' } })).status).toBe(200)
  return id
}
const saveDraft = (id: number, locale: 'en' | 'zh', text: string) => api('PATCH', `/quotes/${id}?locale=${locale}&draft=true`, { body: { text } })
const discard = (id: number | string, locale: 'en' | 'zh', signedIn = true) =>
  api('POST', `/quotes/${id}/discard-draft?locale=${locale}`, { signedIn })

it.each([
  ['en', 'zh'], ['zh', 'en'], ['en', 'en'], ['zh', 'zh'],
] as const)('a draft in %s discarded from the %s page leaves what visitors read as it was', async (draftIn, clickedIn) => {
  const id = await publishedQuote('Public English', '公开中文')
  await saveDraft(id, draftIn, `Unfinished ${draftIn}`)
  const before = { en: await visitor(`/quotes/${id}?locale=en`), zh: await visitor(`/quotes/${id}?locale=zh`), record: await publicRecord('quotes', id) }
  const result = await discard(id, clickedIn)
  expect(result.status, JSON.stringify(result.json)).toBe(200)
  expect({ en: await visitor(`/quotes/${id}?locale=en`), zh: await visitor(`/quotes/${id}?locale=zh`) }).toEqual({ en: before.en, zh: before.zh })
  expect(await publicRecord('quotes', id)).toBe(before.record)
  // The page opens on the public text in both languages and no longer calls itself changed.
  expect((await editor(`/quotes/${id}?locale=en&draft=true`)).text).toBe('Public English')
  expect((await editor(`/quotes/${id}?locale=zh&draft=true`)).text).toBe('公开中文')
  expect(result.json.doc.text).toBe(clickedIn === 'en' ? 'Public English' : '公开中文')
  expect(await unpublishedChanges(id)).toBe(0)
  // The unfinished text stays in the history.
  expect(await versionTexts('quotes', id)).toContain(`Unfinished ${draftIn}`)
})

it('keeps the discarded draft findable and adds exactly one version', async () => {
  const id = await publishedQuote('A', '甲')
  await saveDraft(id, 'en', 'Draft A')
  const count = await versionCount('quotes', id)
  expect((await discard(id, 'zh')).status).toBe(200)
  expect(await versionCount('quotes', id)).toBe(count + 1)
})

it('refuses visitors, unknown records and records that have no public version', async () => {
  const id = await publishedQuote('A', '甲')
  await saveDraft(id, 'en', 'Draft A')
  expect((await discard(id, 'en', false)).status).toBe(403)
  expect(await unpublishedChanges(id)).toBe(1)
  expect((await discard(999999, 'en')).status).toBe(404)
  expect((await discard('abc', 'en')).status).toBe(404)
  const draftOnly = await api('POST', '/quotes?locale=en&draft=true', { body: { text: 'Never published' } })
  const draftId = draftOnly.json.doc.id as number
  const count = await versionCount('quotes', draftId)
  expect((await discard(draftId, 'en')).status).toBe(400)
  expect(await versionCount('quotes', draftId)).toBe(count)
})

it('changes nothing public when creating the version fails, and works when tried again', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await saveDraft(id, 'en', 'Unfinished')
  const before = await publicRecord('quotes', id)
  const count = await versionCount('quotes', id)
  vi.spyOn(cms.db, 'createVersion').mockRejectedValueOnce(new Error('disk full'))
  expect((await discard(id, 'zh')).status).toBeGreaterThanOrEqual(500)
  expect(await publicRecord('quotes', id)).toBe(before)
  expect(await versionCount('quotes', id)).toBe(count)
  expect(await visitor(`/quotes/${id}?locale=en`)).toMatchObject({ text: 'Public English' })
  expect(await unpublishedChanges(id)).toBe(1)
  vi.restoreAllMocks()
  expect((await discard(id, 'zh')).status).toBe(200)
  expect(await unpublishedChanges(id)).toBe(0)
})

it('changes nothing public when moving the update time fails, stays changed, and works when tried again', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await saveDraft(id, 'en', 'Unfinished')
  const before = await publicRecord('quotes', id)
  vi.spyOn(cms.db, 'updateOne').mockRejectedValueOnce(new Error('locked'))
  expect((await discard(id, 'zh')).status).toBeGreaterThanOrEqual(500)
  expect(await publicRecord('quotes', id)).toBe(before)
  expect(await visitor(`/quotes/${id}?locale=en`)).toMatchObject({ text: 'Public English' })
  expect(await versionTexts('quotes', id)).toContain('Unfinished')
  expect(await unpublishedChanges(id)).toBe(1)
  vi.restoreAllMocks()
  expect((await discard(id, 'zh')).status).toBe(200)
  expect(await unpublishedChanges(id)).toBe(0)
  expect(await publicRecord('quotes', id)).toBe(before)
})

// The limit is the one the quotes are configured with: 50 here, since a save of both languages writes two versions.
it('keeps the version limit and the last draft when the limit of versions already exists', async () => {
  const limit = Number((cms.collections.quotes.config.versions as { maxPerDoc: number }).maxPerDoc)
  const id = await publishedQuote('Public English', '公开中文')
  for (let n = 0; n < limit + 5; n += 1) await saveDraft(id, 'en', `Draft ${n}`)
  expect(await versionCount('quotes', id)).toBe(limit)
  expect((await discard(id, 'zh')).status).toBe(200)
  expect(await versionCount('quotes', id)).toBe(limit)
  expect(await versionTexts('quotes', id)).toContain(`Draft ${limit + 4}`)
})

// ---- the home page, with its selections ----
async function work(title: string, zh: string): Promise<number> {
  const created = await cms.create({ collection: 'artworks', locale: 'en', draft: true, data: { title, images: [image], dateValue: '1980', datePrecision: 'year' } })
  await cms.update({ collection: 'artworks', id: created.id, locale: 'zh', draft: true, data: { title: zh } })
  await cms.update({ collection: 'artworks', id: created.id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })
  return created.id
}
async function exhibition(title: string, zh: string): Promise<number> {
  const created = await cms.create({ collection: 'exhibitions', locale: 'en', draft: true, data: { title, body: plainTextBody(['Preface']), startDate: '2020-01-01T00:00:00.000Z', poster: image } })
  await cms.update({ collection: 'exhibitions', id: created.id, locale: 'zh', draft: true, data: { title: zh, body: plainTextBody(['前言']) } })
  await cms.update({ collection: 'exhibitions', id: created.id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })
  return created.id
}

it('restores the whole home page: text, chosen quotes, works and exhibitions in their order', async () => {
  const q = [await publishedQuote('Q1', '问1'), await publishedQuote('Q2', '问2'), await publishedQuote('Q3', '问3')]
  const w = [await work('W1', '作1'), await work('W2', '作2'), await work('W3', '作3')]
  const e = [await exhibition('E1', '展1'), await exhibition('E2', '展2'), await exhibition('E3', '展3')]
  const published = { introduction: 'Public intro', briefYear: '1999', featuredArtwork: w[0], otherWorks: [w[0], w[1]], featuredExhibitions: [e[0], e[1]], quotes: [q[0], q[1]], _status: 'published' }
  expect((await api('POST', '/globals/homePage?locale=en', { body: published })).status).toBe(200)
  expect((await api('POST', '/globals/homePage?locale=zh', { body: { introduction: '公开简介', _status: 'published' } })).status).toBe(200)
  const draft = { introduction: 'Unfinished intro', briefYear: '2099', featuredArtwork: w[2], otherWorks: [w[2], w[0]], featuredExhibitions: [e[2], e[1], e[0]], quotes: [q[2], q[1], q[0]] }
  expect((await api('POST', '/globals/homePage?locale=en&draft=true', { body: draft })).status).toBe(200)
  const before = { en: await visitor('/globals/homePage?locale=en&depth=0'), zh: await visitor('/globals/homePage?locale=zh&depth=0'), record: await publicRecord('homePage') }

  const result = await api('POST', '/globals/homePage/discard-draft?locale=zh')
  expect(result.status, JSON.stringify(result.json)).toBe(200)

  expect({ en: await visitor('/globals/homePage?locale=en&depth=0'), zh: await visitor('/globals/homePage?locale=zh&depth=0') }).toEqual({ en: before.en, zh: before.zh })
  expect(await publicRecord('homePage')).toBe(before.record)
  const page = await editor('/globals/homePage?locale=en&draft=true&depth=0')
  expect(page).toMatchObject({ introduction: 'Public intro', briefYear: '1999', featuredArtwork: w[0] })
  expect(page.otherWorks).toEqual([w[0], w[1]])
  expect(page.featuredExhibitions).toEqual([e[0], e[1]])
  expect(page.quotes).toEqual([q[0], q[1]])
  expect(result.json.doc.quotes).toEqual([q[0], q[1]])
  const { docs } = await cms.findGlobalVersions({ slug: 'homePage', locale: 'all', limit: 100, pagination: false })
  expect(JSON.stringify(docs.map((entry) => entry.version.introduction))).toContain('Unfinished intro')
})

it('refuses visitors on the home page', async () => {
  expect((await api('POST', '/globals/homePage/discard-draft?locale=en', { signedIn: false })).status).toBe(403)
})

// ---- restoring a version of a quote ----
it('restores a version of a quote as a draft only, so nothing visitors read changes', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await saveDraft(id, 'en', 'Unfinished')
  const { docs } = await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, sort: 'createdAt', limit: 100, pagination: false })
  const before = await publicRecord('quotes', id)
  for (const version of docs) {
    const result = await api('POST', `/quotes/versions/${version.id}?locale=en`)
    expect(result.status, JSON.stringify(result.json)).toBe(200)
    expect(await publicRecord('quotes', id)).toBe(before)
    expect(await visitor(`/quotes/${id}?locale=zh`)).toMatchObject({ text: '公开中文' })
  }
})

it('keeps a taken-down quote down when one of its versions is restored', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  expect((await api('PATCH', `/quotes/${id}?locale=en`, { body: { _status: 'draft' } })).status).toBe(200)
  expect((await api('GET', `/quotes/${id}?locale=en`, { signedIn: false })).status).toBe(404)
  const { docs } = await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, sort: 'createdAt', limit: 100, pagination: false })
  for (const version of docs) expect((await api('POST', `/quotes/versions/${version.id}?locale=en`)).status).toBe(200)
  expect((await api('GET', `/quotes/${id}?locale=en`, { signedIn: false })).status).toBe(404)
  expect((await api('GET', `/quotes/${id}?locale=zh`, { signedIn: false })).status).toBe(404)
})

it('keeps a published quote public when a draft version is restored', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await saveDraft(id, 'en', 'Unfinished')
  const draft = (await cms.findVersions({ collection: 'quotes', where: { and: [{ parent: { equals: id } }, { 'version._status': { equals: 'draft' } }] }, limit: 1 })).docs[0]
  expect((await api('POST', `/quotes/versions/${draft.id}?locale=en`)).status).toBe(200)
  expect(await visitor(`/quotes/${id}?locale=en`)).toMatchObject({ text: 'Public English' })
})

it('refuses Payload\'s own restore of a quote version', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  const version = (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, limit: 1 })).docs[0]
  await expect(cms.restoreVersion({ collection: 'quotes', id: version.id })).rejects.toThrow()
})

it.each([['en', 'Updated successfully.'], ['zh', '更新成功。']] as const)(
  'says "%s" success with the same sentence Payload shows for its own button',
  async (language, sentence) => {
    const id = await publishedQuote('Public English', '公开中文')
    await saveDraft(id, 'en', 'Unfinished')
    const quote = await api('POST', `/quotes/${id}/discard-draft?locale=${language}`, { language })
    expect(quote.json.message).toBe(sentence)
    const home = await api('POST', `/globals/homePage/discard-draft?locale=${language}`, { language })
    // The home page may have nothing published here; when it has, the sentence is the same.
    if (home.status === 200) expect(home.json.message).toBe(sentence)
  },
)

// Another editor has the quote open: Payload refuses their save with 423, and so must these two.
describe('a quote another editor has open', () => {
  let other: number
  let me: number
  beforeAll(async () => {
    me = (await cms.find({ collection: 'users', where: { email: { equals: 'discard@example.test' } }, limit: 1 })).docs[0].id
    other = (await cms.create({ collection: 'users', data: { email: 'holder@example.test', password: 'long-enough-password', role: 'editor', assignedCollections: [...manageableKeys] } })).id
  })
  async function lock(id: number, user: number, idleSeconds = 0): Promise<number> {
    const created = await cms.create({
      collection: 'payload-locked-documents', overrideAccess: true,
      data: { document: { relationTo: 'quotes', value: id }, globalSlug: undefined, user: { relationTo: 'users', value: user } },
    })
    if (idleSeconds) {
      await cms.db.updateOne({ collection: 'payload-locked-documents', id: created.id, data: { updatedAt: new Date(Date.now() - idleSeconds * 1000).toISOString() }, returning: false })
    }
    return created.id
  }
  async function quoteWithDraft() {
    const id = await publishedQuote('Public English', '公开中文')
    await saveDraft(id, 'en', 'Unfinished of the other editor')
    return id
  }
  const versionIds = async (id: number) => (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, limit: 100, pagination: false })).docs.map((doc) => doc.id).sort()

  it('is refused with 423 for both going back and restoring a version, and nothing changes', async () => {
    const id = await quoteWithDraft()
    const [any] = (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, limit: 1 })).docs
    await lock(id, other)
    const before = { record: await publicRecord('quotes', id), versions: await versionIds(id), draft: await editor(`/quotes/${id}?locale=en&draft=true&depth=0`), changes: await unpublishedChanges(id) }
    expect((await discard(id, 'en')).status).toBe(423)
    expect((await api('POST', `/quotes/versions/${any.id}?locale=en`)).status).toBe(423)
    expect(await publicRecord('quotes', id)).toBe(before.record)
    expect(await versionIds(id)).toEqual(before.versions)
    expect(await editor(`/quotes/${id}?locale=en&draft=true&depth=0`)).toEqual(before.draft)
    expect(before.draft.text).toBe('Unfinished of the other editor')
    expect(await unpublishedChanges(id)).toBe(before.changes)
    // The check only looks: the lock is still there.
    expect((await cms.find({ collection: 'payload-locked-documents', where: { 'document.value': { equals: id } } })).totalDocs).toBe(1)
  })

  it('can be gone back on once the other editor has been idle past the lock time', async () => {
    const id = await quoteWithDraft()
    await lock(id, other, 301)
    expect((await discard(id, 'en')).status).toBe(200)
  })

  it('can be restored from once the lock has run out', async () => {
    const id = await quoteWithDraft()
    const [any] = (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, limit: 1 })).docs
    await lock(id, other, 301)
    expect((await api('POST', `/quotes/versions/${any.id}?locale=en`)).status).toBe(200)
  })

  it('can be gone back on and restored by the editor who holds the lock', async () => {
    const id = await quoteWithDraft()
    const [any] = (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } }, limit: 1 })).docs
    await lock(id, me)
    expect((await api('POST', `/quotes/versions/${any.id}?locale=en`)).status).toBe(200)
    expect((await discard(id, 'en')).status).toBe(200)
  })
})
