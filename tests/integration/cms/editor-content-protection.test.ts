import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { createLocalReq } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { mediaReferenceReport } from '../../../src/lib/media/references'
import { restoreHomeAsDraft } from '../../../src/globals/home-versions'
import { languageEndpoints } from '../../../src/fields/languages'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

let cms: Payload
beforeAll(async () => { cms = await getPayloadClient(); await cms.db.migrate() })
afterAll(async () => { await cms?.destroy() })
async function image(name: string) {
  const data = await sharp({ create: { width: 30, height: 30, channels: 3, background: '#777' } }).png().toBuffer()
  return cms.create({ collection: 'media', data: { alt: name }, file: { name: `${name}.png`, data, mimetype: 'image/png', size: data.length } })
}
const body = (id: number) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'upload', version: 3, relationTo: 'media', value: id, fields: null }] } })

it('blocks rich-text uses in published text, latest drafts and about quote bodies, but permits historical-only deletion', async () => {
  const media = await image('references')
  const article = await cms.create({ collection: 'articles', draft: true, locale: 'zh', data: { title: '引用', summary: '摘要', body: body(media.id) as never } })
  await expect(cms.delete({ collection: 'media', id: media.id })).rejects.toMatchObject({ status: 409 })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', draft: true, data: { body: null } })
  await expect(cms.delete({ collection: 'media', id: media.id })).rejects.toMatchObject({ status: 409 })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { body: plainTextBody(['已移除图片']), _status: 'published' } })
  const report = await mediaReferenceReport(await createLocalReq({}, cms), media.id)
  expect(report.blocking).toEqual([])
  expect(report.historical.some((use) => use.resource === 'articles' && use.field === 'body')).toBe(true)
  const about = await image('quote-body')
  await expect(cms.delete({ collection: 'media', id: media.id })).resolves.toBeTruthy()
  const admin = await cms.create({ collection: 'users', data: { email: 'reference-admin@example.test', password: 'test-local-password', role: 'admin' } })
  const restoreReq = await createLocalReq({ user: admin }, cms)
  restoreReq.routeParams = { id: String(report.historical.find((use) => use.resource === 'articles')!.versionId) }
  expect((await languageEndpoints('articles', [])[2].handler(restoreReq)).status).toBe(200)
  await expect(cms.findByID({ collection: 'articles', id: article.id, draft: true, depth: 2 })).resolves.toBeTruthy()
  await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: { quoteBody: body(about.id) as never } })
  await expect(cms.delete({ collection: 'media', id: about.id })).rejects.toMatchObject({ status: 409 })
})

it('preserves locked home references in drafts, rejects removal, and sanitizes publication errors', async () => {
  await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { featuredArtwork: null, _status: 'published' } })
  const previousVersion = (await cms.findGlobalVersions({ slug: 'homePage', limit: 1 })).docs[0].id
  const media = await image('locked-home')
  const work = await cms.create({ collection: 'artworks', draft: true, locale: 'zh', data: { title: 'SECRET locked title', images: [media.id] } })
  await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { featuredArtwork: work.id } })
  const user = await cms.create({ collection: 'users', data: { email: 'home-only@example.test', password: 'test-local-password', role: 'editor', assignedCollections: ['homePage'] } })
  const options = { slug: 'homePage' as const, locale: 'zh' as const, user, overrideAccess: false }
  const restoreReq = await createLocalReq({ user }, cms)
  restoreReq.routeParams = { id: String(previousVersion) }
  await expect(restoreHomeAsDraft.handler(restoreReq)).rejects.toMatchObject({ status: 409 })
  const saved = await cms.updateGlobal({ ...options, draft: true, data: { featuredArtwork: work.id, introduction: 'Saved despite locked work' } })
  expect(saved.featuredArtwork).toBe(work.id)
  await expect(cms.updateGlobal({ ...options, draft: true, data: { featuredArtwork: null } })).rejects.toMatchObject({ status: 409 })
  const rejected = await cms.updateGlobal({ ...options, data: { _status: 'published', featuredArtwork: work.id } }).catch((error: unknown) => error)
  expect(rejected).toBeInstanceOf(Error)
  expect(JSON.stringify(rejected)).not.toContain('SECRET')
  expect(JSON.stringify(rejected)).toContain(`#${work.id}`)
  expect((await cms.findGlobal({ slug: 'homePage', draft: true, depth: 0 })).featuredArtwork).toBe(work.id)
})
