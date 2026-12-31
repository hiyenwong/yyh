import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Access, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

it('reads the public record and public paired language when the newest draft is private', async () => {
  const user = await cms.create({ collection: 'users', data: { email: 'read-only@example.test', password: 'test-local-password', role: 'editor' } })
  const article = await cms.create({ collection: 'articles', draft: true, locale: 'zh', data: { title: '公开中文', body: plainTextBody(['公开正文']), _other_title: 'Public English', _other_body: plainTextBody(['Public body']) } as never })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: article.id, locale: 'en', data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id: article.id, draft: true, locale: 'zh', data: { title: 'SECRET Chinese draft', _other_title: 'SECRET English draft', _base_title: 'Public English' } })
  const config = cms.collections.articles.config
  const previous = config.access
  const no: Access = () => false
  try {
    config.access = { ...previous, read: () => ({ _status: { equals: 'published' } }), readVersions: no, update: no }
    const read = await cms.findByID({ collection: 'articles', id: article.id, draft: true, locale: 'zh', fallbackLocale: false, depth: 0, overrideAccess: false, user })
    expect(read).toMatchObject({ title: '公开中文', _other_title: 'Public English' })
    expect(JSON.stringify(read)).not.toContain('SECRET')
    const list = await cms.find({ collection: 'articles', draft: true, locale: 'zh', depth: 0, overrideAccess: false, user })
    expect(list.docs.find((doc) => doc.id === article.id)?.title).toBe('公开中文')
    await expect(cms.findVersions({ collection: 'articles', overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    // A never-published record remains unavailable; falling back must not grant draft access.
    const draft = await cms.create({ collection: 'articles', draft: true, data: { title: 'Never published' } })
    await expect(cms.findByID({ collection: 'articles', id: draft.id, draft: true, overrideAccess: false, user })).rejects.toMatchObject({ status: 404 })
  } finally { config.access = previous }
})

it('reads the published home page rather than its newer draft for a read-only user', async () => {
  const user = await cms.create({ collection: 'users', data: { email: 'home-reader@example.test', password: 'test-local-password', role: 'editor' } })
  await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: '公开首页', _other_introduction: 'Public home', _status: 'published' } })
  await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { introduction: 'SECRET home draft', _other_introduction: 'SECRET English home', _base_introduction: 'Public home' } })
  const admin = await cms.create({ collection: 'users', data: { email: 'version-admin@example.test', password: 'test-local-password', role: 'admin' } })
  const version = (await cms.findGlobalVersions({ slug: 'homePage', limit: 1 })).docs[0]
  const completeVersion = await cms.findGlobalVersionByID({ slug: 'homePage', id: version.id, overrideAccess: false, user: admin })
  expect(completeVersion.version).toBeTruthy()
  const config = cms.config.globals.find((global) => global.slug === 'homePage')!
  const previous = config.access
  try {
    config.access = { ...previous, read: () => ({ _status: { equals: 'published' } }), readVersions: () => false, update: () => false }
    const read = await cms.findGlobal({ slug: 'homePage', draft: true, locale: 'zh', fallbackLocale: false, depth: 0, overrideAccess: false, user })
    expect(read).toMatchObject({ introduction: '公开首页', _other_introduction: 'Public home' })
    expect(JSON.stringify(read)).not.toContain('SECRET')
  } finally { config.access = previous }
})
