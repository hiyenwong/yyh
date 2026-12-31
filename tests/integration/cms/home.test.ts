import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getArchive, getHomeDraft } from '../../../src/lib/content/archive'
import { homeWorkGroups } from '../../../src/lib/content/home'
import { worksInGroup } from '../../../src/fields/home'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
let image: number
const genres: Record<string, number> = {}

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const sharp = (await import('sharp')).default
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', data: { alt: 'Plate', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'plate.png', size: data.length } })).id
  for (const slug of ['figure', 'abstract', 'landscape', 'still-life']) {
    genres[slug] = (await cms.create({ collection: 'taxonomyTerms', data: { kind: 'genre', slug, name: slug } })).id
  }
})
afterAll(async () => { await cms?.destroy() })

async function work(title: string, ...genre: string[]) {
  const { id } = await cms.create({ collection: 'artworks', locale: 'en', draft: true, data: { title, images: [image], genre: genre.map((slug) => genres[slug]) } })
  await cms.update({ collection: 'artworks', id, locale: 'zh', publishAllLocales: true, data: { title: `${title}中文`, _status: 'published' } })
  return id
}

const save = (data: Record<string, unknown>, draft = false) =>
  cms.updateGlobal({ slug: 'homePage', locale: 'en', draft, data: { ...data, _status: draft ? 'draft' : 'published' } })

async function rejection(data: Record<string, unknown>, draft = false): Promise<string> {
  const error: unknown = await save(data, draft).then(() => null, (reason: unknown) => reason)
  return JSON.stringify(error && typeof error === 'object' && 'data' in error ? error.data : error)
}

it('enforces structural limits in drafts and publication rules without leaking private titles', async () => {
  const figures = await Promise.all([1, 2, 3, 4, 5].map((n) => work(`Figure ${n}`, 'figure')))
  const both = await work('Crossing', 'figure', 'abstract')
  for (const draft of [false, true]) {
    expect(await rejection({ figureWorks: figures }, draft)).toMatch(/room for 4; 5 are selected. Remove 1/)
  }
  expect(await rejection({ figureWorks: [both], abstractWorks: [both] })).toMatch(/Crossing.*already in/)
  expect(await rejection({ figureWorks: [figures[0], figures[0]] })).toMatch(/more than once.*Figure 1/)
  expect(await rejection({ abstractWorks: [figures[0]] })).toMatch(/Figure 1.*does not belong to Abstract/)
  expect(await rejection({ otherWorks: [figures[0]] })).toMatch(/does not belong to Other/)
  const hidden = await cms.create({ collection: 'artworks', draft: true, data: { title: 'Hidden work' } })
  expect(await rejection({ featuredArtwork: hidden.id })).toMatch(new RegExp(`Not published.*#${hidden.id}`))
  await expect(save({ featuredArtwork: hidden.id }, true)).resolves.toBeTruthy()
  const quote = await cms.create({ collection: 'quotes', data: { text: 'Once', _status: 'published' } })
  expect(await rejection({ quotes: [quote.id, quote.id] })).toMatch(/more than once.*Once/)
  expect(await rejection({ quotes: Array(12).fill(quote.id) })).toMatch(/room for 11/)
  expect(await rejection({ quotes: ['abc'] })).toMatch(/invalid selection/i)
  await save({ featuredArtwork: figures[0], figureWorks: figures.slice(0, 4) })
  expect((await getArchive('en')).homeWorks?.figure).toEqual(['figure-1', 'figure-2', 'figure-3', 'figure-4'])
})

it('offers each group only the works it can hold', async () => {
  const plain = await work('Without genre')
  const still = await work('Still life', 'still-life')
  const mixed = await work('Mixed', 'still-life', 'figure')
  const offered = Object.fromEntries(await Promise.all(homeWorkGroups.map(async (group) => {
    const filter = worksInGroup(group)
    const req = { payload: cms } as Parameters<Extract<typeof filter, (args: never) => unknown>>[0]['req']
    const where = typeof filter === 'function' ? await filter({ req }) : filter
    const { docs } = await cms.find({ collection: 'artworks', where, pagination: false, depth: 0 })
    return [group, docs.map(({ id }) => id)] as const
  })))
  expect(offered.other.sort()).toEqual([plain, still].sort())
  expect(offered.figure).toContain(mixed)
  expect(offered.abstract).not.toContain(mixed)
})

it('previews the saved draft without publishing it', async () => {
  const editor = { ...await cms.create({ collection: 'users', data: { email: 'preview@example.test', password: 'long-enough-password', role: 'editor', assignedCollections: [...manageableKeys] } }), collection: 'users' as const }
  const a = await work('Abstract one', 'abstract')
  const b = await work('Abstract two', 'abstract')
  await save({ figureWorks: [], abstractWorks: [a, b], studioLogo: image, studioEmail: 'studio@example.test' })
  // A newer unpublished edit of a selected work must not hide it from the preview.
  await cms.update({ collection: 'artworks', id: a, locale: 'en', draft: true, data: { title: 'Unpublished title' } })
  await save({ abstractWorks: [b, a], studioEmail: 'new@example.test' }, true)

  const preview = await getHomeDraft('en', editor)
  expect(preview).toMatchObject({ homeWorks: { abstract: ['abstract-two', 'abstract-one'] }, studioEmail: 'new@example.test' })
  expect(JSON.stringify(preview)).not.toContain('Unpublished title')
  expect(await getArchive('en')).toMatchObject({ homeWorks: { abstract: ['abstract-one', 'abstract-two'] }, studioEmail: 'studio@example.test' })
  await expect(cms.delete({ collection: 'media', id: image })).rejects.toThrow(/homePage/)
})

it('saves each introduction in the language being edited, whatever is selected', async () => {
  const chosen = await work('Language check', 'figure')
  await save({ featuredArtwork: chosen, figureWorks: [chosen], abstractWorks: [], introduction: 'English introduction' })
  await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: '中文简介', _status: 'published' } })
  const home = await cms.findGlobal({ slug: 'homePage', locale: 'all', depth: 0 })
  expect(home.introduction).toEqual({ en: 'English introduction', zh: '中文简介' })
})

it('lets a former logo be deleted and refuses a restore that would bypass the draft', async () => {
  const sharp = (await import('sharp')).default
  const data = await sharp({ create: { width: 30, height: 30, channels: 3, background: '#111' } }).png().toBuffer()
  const old = await cms.create({ collection: 'media', data: { alt: 'Old logo', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'old.png', size: data.length } })
  await save({ studioLogo: old.id })
  await save({ studioLogo: image })
  await cms.delete({ collection: 'media', id: old.id })
  const { docs: [version] } = await cms.findGlobalVersions({ slug: 'homePage', limit: 1 })
  await expect(cms.restoreGlobalVersion({ slug: 'homePage', id: version.id })).rejects.toThrow(/Restore home page versions/)
})

it('stores and clears studio WeChat ID and QR code while protecting the referenced QR media', async () => {
  const sharp = (await import('sharp')).default
  const data = await sharp({ create: { width: 48, height: 48, channels: 3, background: '#333' } }).png().toBuffer()
  const qr = await cms.create({
    collection: 'media',
    data: { alt: 'Studio WeChat QR', credit: 'Studio', copyright: 'Studio' },
    file: { data, mimetype: 'image/png', name: 'wechat-qr.png', size: data.length },
  })
  await save({ studioLogo: image, studioEmail: 'studio@example.test', studioWechatId: 'yyh_studio_wx', studioWechatQr: qr.id })
  const published = await getArchive('en')
  expect(published.studioWechatId).toBe('yyh_studio_wx')
  expect(published.studioWechatQr?.url).toContain('/api/media/file/')
  await expect(cms.delete({ collection: 'media', id: qr.id })).rejects.toThrow(/homePage/)

  await save({ studioEmail: '', studioWechatId: '', studioWechatQr: null })
  const cleared = await getArchive('en')
  expect(cleared.studioEmail).toBeUndefined()
  expect(cleared.studioWechatId).toBeUndefined()
  expect(cleared.studioWechatQr).toBeUndefined()
  await cms.delete({ collection: 'media', id: qr.id })
})
