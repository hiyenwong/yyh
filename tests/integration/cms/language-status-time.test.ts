import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import type { LanguageStatus } from '../../../src/lib/content/languages'
import { getPayloadClient } from '../../../src/lib/payload/server'

// What the edit page asks before it publishes: when the draft was last saved, and which shared values would change.
let cms: Payload
let image: number
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'status-time.png', size: data.length } })).id
  const account = { email: 'status-time@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

async function statusOf(id: number): Promise<LanguageStatus & { updatedAt: string; sharedChanges: { path: string; label: { en: string; zh: string }; kind: string; options?: { value: string; label: { en: string; zh: string } }[] }[] }> {
  const url = new URL(`/api/artworks/${id}/languages`, origin)
  const response = await GET(new Request(url, { headers: { Authorization: `JWT ${token}`, Origin: origin } }), { params: Promise.resolve({ slug: ['artworks', String(id), 'languages'] }) })
  return response.json()
}
const work = async (slug: string, data: Record<string, unknown> = {}) =>
  (await cms.create({ collection: 'artworks', locale: 'zh', draft: true, data: { title: `${slug}中文`, slug, images: [image], _other_title: `${slug} English`, ...data } as never })).id
const latest = (id: number) => cms.findByID({ collection: 'artworks', id, locale: 'zh', draft: true, depth: 0 })

it('tells when the newest draft was saved, and moves on after a save, a publication and a take-down', async () => {
  const id = await work('stamp')
  expect((await statusOf(id)).updatedAt).toBe((await latest(id)).updatedAt)
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { title: '新标题' } })
  const saved = await statusOf(id)
  expect(saved.updatedAt).toBe((await latest(id)).updatedAt)
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'published' }, publishSpecificLocale: 'zh' })
  const published = await statusOf(id)
  expect(published.updatedAt).toBe((await latest(id)).updatedAt)
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'draft' } })
  expect((await statusOf(id)).updatedAt).toBe((await latest(id)).updatedAt)
})

it('lists no shared change while nothing is public, and the changed ones once something is', async () => {
  const id = await work('shared', { dateValue: '2001', datePrecision: 'year', height: 10, width: 20 })
  expect((await statusOf(id)).sharedChanges).toEqual([])
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'published' }, publishSpecificLocale: 'zh' })
  expect((await statusOf(id)).sharedChanges).toEqual([])
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { dateValue: '2002', height: 10 } })
  const changed = (await statusOf(id)).sharedChanges
  expect(changed.map(({ path }) => path)).toEqual(['dateValue'])
  expect(changed[0].label).toEqual({ en: expect.any(String), zh: expect.any(String) })
  // Text of a language is not a shared value.
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { title: '只改标题', _other_title: 'Only the title' } as never })
  expect((await statusOf(id)).sharedChanges.map(({ path }) => path)).toEqual(['dateValue'])
})

// What the page records after its own publication or take-down is the time in the answer to that request. The
// status read afterwards must agree with it, or something else was saved in between.
async function patch(id: number, query: string, body: unknown): Promise<{ doc: { updatedAt: string } }> {
  const url = new URL(`/api/artworks/${id}?${query}`, origin)
  const response = await PATCH(new Request(url, {
    method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: `JWT ${token}`, Origin: origin },
  }), { params: Promise.resolve({ slug: ['artworks', String(id)] }) })
  expect(response.status).toBe(200)
  return response.json()
}

it('answers a publication and a take-down with the time the status reports next', async () => {
  const id = await work('answer')
  const published = await patch(id, 'locale=zh&publishSpecificLocale=zh&depth=0&fallback-locale=null', { _status: 'published' })
  expect(published.doc.updatedAt).toBe((await statusOf(id)).updatedAt)
  const down = await patch(id, 'locale=zh&depth=0&fallback-locale=null', { _status: 'draft' })
  expect(down.doc.updatedAt).toBe((await statusOf(id)).updatedAt)
})

it('reports a newer time when someone saved after the answer', async () => {
  const id = await work('after')
  const published = await patch(id, 'locale=zh&publishSpecificLocale=zh&depth=0&fallback-locale=null', { _status: 'published' })
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { title: '别人又改了' } })
  expect((await statusOf(id)).updatedAt).not.toBe(published.doc.updatedAt)
})

it('names a shared field of a group with the group, so two images can be told apart', async () => {
  const id = await work('grouped', { dateValue: '2003', datePrecision: 'year' })
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'published' }, publishSpecificLocale: 'zh' })
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { seo: { image: image } } as never })
  const changes = (await statusOf(id)).sharedChanges
  expect(changes.find(({ path }) => path === 'seo.image')?.label).toEqual({ en: 'SEO: Image', zh: '搜索引擎优化：图片' })
})

it('tells how each shared change is to be shown: images and relations by name only, selects with their option names', async () => {
  const id = await work('kinds', { dateValue: '2001', datePrecision: 'year', height: 10 })
  await cms.update({ collection: 'artworks', id, locale: 'zh', data: { _status: 'published' }, publishSpecificLocale: 'zh' })
  await cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { datePrecision: 'month', dateValue: '2001-05', height: 11, images: [] } as never })
  const byPath = Object.fromEntries((await statusOf(id)).sharedChanges.map((change) => [change.path, change]))
  expect(byPath.images.kind).toBe('name')
  expect(byPath.height.kind).toBe('value')
  expect(byPath.datePrecision.kind).toBe('select')
  expect(byPath.datePrecision.options).toContainEqual({ value: 'month', label: { en: 'Month', zh: '精确到月' } })
})
