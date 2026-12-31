import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import type { User } from '../../../src/payload-types'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'
import { contentKeys, manageableKeys } from '../../../src/access/collection-keys'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

let cms: Payload
let empty: User
let emptyToken: string
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const enrolled = await createAndLoginMfaUser(cms, { email: 'unassigned@example.test', password: 'test-local-password', role: 'editor' })
  empty = enrolled.user as unknown as User
  emptyToken = enrolled.token
})
afterAll(async () => { await cms?.destroy() })

it('leaves an existing or unassigned editor without write permission', async () => {
  await expect(cms.create({ collection: 'quotes', data: { text: 'Forbidden write' }, overrideAccess: false, user: empty })).rejects.toMatchObject({ status: 403 })
})

it('keeps an explicit resource and endpoint inventory so new collections cannot inherit a permissive default', () => {
  const resources = cms.config.collections.filter(({ slug }) => !slug.startsWith('payload-')).map(({ slug }) => slug).sort()
  // autosaveSandbox is the e2e-only surface for the HIY-81 autosave/save coexistence checks:
  // denied to every account outside APP_ENV=test, and in test mode restricted to admins and
  // the dedicated sandbox account, not part of the managed content keys.
  expect(resources).toEqual([...contentKeys, 'users', 'media', 'taxonomyTerms', 'translationReviews', 'autosaveSandbox'].sort())
  expect(cms.config.globals.map(({ slug }) => slug).sort()).toEqual(['aboutPage', 'emailSettings', 'homePage', 'siteSettings'])
  for (const key of contentKeys) expect(cms.collections[key].config.access.update).toBeTypeOf('function')
  const endpoints = cms.collections.media.config.endpoints
  expect(endpoints && endpoints.some(({ path }) => path === '/:id/references')).toBe(true)
})

for (const key of contentKeys) it(`limits ${key} writes, versions and custom endpoints to its assigned editor`, async () => {
  const editor = await cms.create({ collection: 'users', data: { email: `${key}@example.test`, password: 'test-local-password', role: 'editor', assignedCollections: [key] } })
  const created = await cms.create({ collection: key, draft: true, data: { title: `Assigned ${key}`, text: `Assigned ${key}` } as never, overrideAccess: false, user: editor })
  await cms.update({ collection: key, id: created.id, draft: true, data: { title: 'Changed', text: 'Changed' } as never, overrideAccess: false, user: editor })
  const count = await cms.countVersions({ collection: key })
  for (const id of [created.id, 999999]) {
    await expect(cms.update({ collection: key, id, draft: true, data: { title: 'Forbidden', text: 'Forbidden' } as never, overrideAccess: false, user: empty })).rejects.toMatchObject({ status: 403 })
    await expect(cms.delete({ collection: key, id, overrideAccess: false, user: empty })).rejects.toMatchObject({ status: 403 })
  }
  await expect(cms.findVersions({ collection: key, user: empty, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
  expect((await cms.countVersions({ collection: key })).totalDocs).toBe(count.totalDocs)
  const token = emptyToken
  const paths = key === 'quotes' ? [`/${key}/999999/discard-draft`, `/${key}/versions/999999`] : [`/${key}/999999/languages`, `/${key}/999999/translation-reviewed`, `/${key}/versions/999999`]
  for (const path of paths) expect((await api(path.endsWith('/languages') ? 'GET' : 'POST', path, token!)).status).toBe(403)
  expect((await api('PATCH', `/${key}?where[id][equals]=999999`, token!, { _status: 'draft' })).status).toBe(403)
  await cms.delete({ collection: key, id: created.id, overrideAccess: false, user: editor })
})

const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin
async function api(method: 'GET' | 'POST' | 'PATCH', path: string, token: string, body?: unknown) {
  const url = new URL(`/api${path}`, origin)
  return { GET, POST, PATCH }[method](new Request(url, { method, headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` }, ...(body !== undefined && { body: JSON.stringify(body) }) }), { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
}

it('takes effect on the next request and prevents self assignment', async () => {
  const account = { email: 'revoked@example.test', password: 'test-local-password' }
  const { user: editor, token } = await createAndLoginMfaUser(cms, { ...account, role: 'editor', assignedCollections: ['quotes'] })
  expect((await api('POST', '/quotes?draft=true', token!, { text: 'Before revocation' })).status).toBe(201)
  await cms.update({ collection: 'users', id: editor.id, data: { assignedCollections: [] } })
  expect((await api('POST', '/quotes?draft=true', token!, { text: 'After revocation' })).status).toBe(403)
  expect((await api('PATCH', `/users/${editor.id}`, token!, { role: 'admin', assignedCollections: [...manageableKeys] })).status).toBe(403)
  expect((await cms.findByID({ collection: 'users', id: editor.id })).assignedCollections).toEqual([])
})

it('does not reveal a hidden language through filters, counts or paired fields', async () => {
  const article = await cms.create({ collection: 'articles', draft: true, locale: 'zh', data: { title: '公开中文', body: plainTextBody(['正文']), _other_title: 'SECRET English', _other_body: plainTextBody(['SECRET body']) } as never })
  await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { _status: 'published' } })
  const readable = await cms.findByID({ collection: 'articles', id: article.id, locale: 'zh', user: empty, overrideAccess: false })
  expect(readable.title).toBe('公开中文')
  expect(JSON.stringify(readable)).not.toContain('SECRET')
  const account = { token: emptyToken }
  for (const locale of ['en', 'all']) {
    const response = await api('GET', `/articles?locale=${locale}&where[title][equals]=SECRET%20English`, account.token!)
    expect(response.status).toBe(200)
    expect((await response.json()).totalDocs).toBe(0)
  }
})

it('delegates the two pages separately and keeps site settings administrator-only', async () => {
  for (const key of ['homePage', 'aboutPage'] as const) {
    const editor = await cms.create({ collection: 'users', data: { email: `${key}@example.test`, password: 'test-local-password', role: 'editor', assignedCollections: [key] } })
    await expect(cms.updateGlobal({ slug: key, draft: true, data: {}, overrideAccess: false, user: editor })).resolves.toBeTruthy()
    for (const other of ['homePage', 'aboutPage', 'siteSettings'] as const) if (other !== key) await expect(cms.updateGlobal({ slug: other, data: {}, overrideAccess: false, user: editor })).rejects.toMatchObject({ status: 403 })
  }
})

it('lets artwork editors edit taxonomy terms but only administrators delete them', async () => {
  const editor = await cms.create({ collection: 'users', data: { email: 'terms@example.test', password: 'test-local-password', role: 'editor', assignedCollections: ['artworks'] } })
  const term = await cms.create({ collection: 'taxonomyTerms', data: { kind: 'genre', slug: 'assignment-term', name: 'Term' }, user: editor, overrideAccess: false })
  await expect(cms.update({ collection: 'taxonomyTerms', id: term.id, data: { name: 'Changed' }, user: editor, overrideAccess: false })).resolves.toBeTruthy()
  await expect(cms.delete({ collection: 'taxonomyTerms', id: term.id, user: editor, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
  await expect(cms.create({ collection: 'taxonomyTerms', data: { kind: 'genre', slug: 'forbidden-term', name: 'Forbidden' }, user: empty, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
})

it('allows new images and text, but refuses replacement, cropping, focal changes and delete without altering files', async () => {
  const bytes = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#776655' } }).png().toBuffer()
  const file = { data: bytes, mimetype: 'image/png', name: 'assigned.png', size: bytes.length }
  for (const key of ['artworks', 'homePage', 'aboutPage'] as const) {
    const editor = await cms.create({ collection: 'users', data: { email: `media-${key}@example.test`, password: 'test-local-password', role: 'editor', assignedCollections: [key] } })
    const image = await cms.create({ collection: 'media', data: { alt: 'New plate' }, file, user: editor, overrideAccess: false })
    const form = await cms.findByID({ collection: 'media', id: image.id, locale: 'zh', depth: 0 })
    await expect(cms.update({ collection: 'media', id: image.id, locale: 'zh', data: { ...form, alt: 'Full form text' }, user: editor, overrideAccess: false })).resolves.toBeTruthy()
    await expect(cms.update({ collection: 'media', id: image.id, data: { alt: 'Changed plate', _other_alt: 'English plate' } as never, user: editor, overrideAccess: false })).resolves.toBeTruthy()
    const filename = resolve(process.env.MEDIA_DIR!, image.filename!)
    const before = await readFile(filename)
    for (const edit of [{ data: {}, file }, { data: { focalX: 20 } }, { data: { uploadEdits: { crop: { x: 0, y: 0, width: 20, height: 20 } } } }]) await expect(cms.update({ collection: 'media', id: image.id, ...edit, user: editor, overrideAccess: false } as never)).rejects.toMatchObject({ status: 403 })
    await expect(cms.delete({ collection: 'media', id: image.id, user: editor, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
    expect(await readFile(filename)).toEqual(before)
    expect((await cms.findByID({ collection: 'media', id: image.id })).alt).toBe('Changed plate')
  }
  await expect(cms.create({ collection: 'media', data: { alt: 'Forbidden' }, file, user: empty, overrideAccess: false })).rejects.toMatchObject({ status: 403 })
})

it('refuses autosaveSandbox access for regular accounts in test and for everyone in production with zero side effects', async () => {
  const admin = await cms.create({ collection: 'users', data: { email: 'sandbox-admin@example.test', password: 'test-local-password', role: 'admin' } })
  const articlesEditor = await cms.create({ collection: 'users', data: { email: 'sandbox-articles@example.test', password: 'test-local-password', role: 'editor', assignedCollections: ['articles'] } })
  const seeded = await cms.create({ collection: 'autosaveSandbox', draft: true, data: { title: 'Seeded Sandbox' }, overrideAccess: true })
  const beforeCount = (await cms.find({ collection: 'autosaveSandbox', draft: true, overrideAccess: true })).totalDocs

  const assertAllDenied = async (user?: User) => {
    await expect(cms.find({ collection: 'autosaveSandbox', draft: true, overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    await expect(cms.findByID({ collection: 'autosaveSandbox', id: seeded.id, draft: true, overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    await expect(cms.findVersions({ collection: 'autosaveSandbox', overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    await expect(cms.create({ collection: 'autosaveSandbox', draft: true, data: { title: 'Forbidden Create' }, overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    await expect(cms.update({ collection: 'autosaveSandbox', id: seeded.id, draft: true, data: { title: 'Tampered' }, overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    await expect(cms.delete({ collection: 'autosaveSandbox', id: seeded.id, overrideAccess: false, user })).rejects.toMatchObject({ status: 403 })
    expect((await cms.find({ collection: 'autosaveSandbox', draft: true, overrideAccess: true })).totalDocs).toBe(beforeCount)
    expect((await cms.findByID({ collection: 'autosaveSandbox', id: seeded.id, draft: true, overrideAccess: true })).title).toBe('Seeded Sandbox')
  }

  const originalEnv = process.env.APP_ENV
  try {
    // APP_ENV=test: anonymous, unassigned editor, and single-collection editor are all refused.
    process.env.APP_ENV = 'test'
    for (const actor of [undefined, empty, articlesEditor]) await assertAllDenied(actor)
    // Sanity check: admin is allowed in APP_ENV=test.
    await expect(cms.findByID({ collection: 'autosaveSandbox', id: seeded.id, draft: true, overrideAccess: false, user: admin })).resolves.toMatchObject({ title: 'Seeded Sandbox' })

    // APP_ENV=production: anonymous, unassigned editor, single-collection editor, and admin are all refused.
    process.env.APP_ENV = 'production'
    for (const actor of [undefined, empty, articlesEditor, admin]) await assertAllDenied(actor)
  } finally {
    if (originalEnv === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = originalEnv
  }
})
