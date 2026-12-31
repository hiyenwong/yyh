import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, afterEach, expect, it, vi } from 'vitest'
import type { Payload, Where } from 'payload'
import { APIError, Forbidden, ValidationError } from 'payload'
import sharp from 'sharp'
import { appendFileSync, mkdirSync } from 'node:fs'
import { GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

let cms: Payload
let token: string
let image: number
const origin = 'http://localhost:3000'
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = { email: 'bulk@example.test', password: 'long-enough-password' }
  token = (await createAndLoginMfaUser(cms, { ...data, role: 'editor', assignedCollections: [...manageableKeys] })).token
  const buffer = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', data: { alt: 'test' }, file: { data: buffer, mimetype: 'image/png', name: 'bulk.png', size: buffer.length } })).id
})
afterAll(async () => { await cms?.destroy() })
afterEach(() => vi.restoreAllMocks())
async function api(method: 'GET' | 'PATCH', path: string, body?: unknown, signedIn = true) {
  const url = new URL(`/api${path}`, origin)
  const response = await { GET, PATCH }[method](new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) },
  }), { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}
const auto = { _status: { not_equals: 'draft' } }
const down = (where: Where, slug = 'quotes', extra = '') => api('PATCH', `/${slug}?locale=en&where=${encodeURIComponent(JSON.stringify({ and: [auto, where] }))}${extra}`, { _status: 'draft' })
async function quote(publicText = 'Public', draftText = 'Unfinished') {
  const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: publicText, _status: 'published' } })
  await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { text: '未完成' } })
  await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: draftText } })
  return id
}
const latest = (id: number) => cms.findByID({ collection: 'quotes', id, locale: 'all', draft: true, depth: 0, fallbackLocale: false })

it('reproduction: search uses the latest draft and preserves both languages', async () => {
  const id = await quote('Old search', 'New needle')
  const result = await down({ text: { like: 'New needle' } })
  expect(result.status).toBe(200)
  expect(result.json.docs.map((d: { id: number }) => d.id)).toContain(id)
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(404)
  expect((await latest(id)).text).toEqual({ en: 'New needle', zh: '未完成' })
})
it('reproduction: reverse search must not take down a mismatching latest draft', async () => {
  const id = await quote('Reverse needle', 'Changed away')
  const result = await down({ text: { like: 'Reverse needle' } })
  expect(result.json.docs).toEqual([])
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(200)
})
it('reproduction: native selection removes only its leading automatic status condition', async () => {
  const id = await quote()
  const result = await down({ and: [{ id: { equals: id } }, { _status: { equals: 'draft' } }] })
  expect(result.json.docs).toHaveLength(1)
  expect((await latest(id)).text).toEqual({ en: 'Unfinished', zh: '未完成' })
})
it('reproduction: take down every published language', async () => {
  const { id } = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: 'Old', summary: 'Summary', body: plainTextBody(['Body']), type: 'literature' } })
  await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { title: '旧', summary: '摘要', body: plainTextBody(['正文']) } })
  for (const locale of ['en', 'zh'] as const) await cms.update({ collection: 'articles', id, locale, data: { _status: 'published' } })
  await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { title: '新草稿' } })
  const result = await down({ id: { equals: id } }, 'articles')
  expect(result.json.docs).toHaveLength(1)
  for (const locale of ['en', 'zh']) expect((await api('GET', `/articles/${id}?locale=${locale}`, undefined, false)).status).toBe(404)
  expect((await cms.findByID({ collection: 'articles', id, locale: 'zh', draft: true })).title).toBe('新草稿')
})

it.each(['not_equals', 'equals'] as const)('keeps the user %s published-state filter', async (operator) => {
  const id = await quote()
  const result = await down({ and: [{ id: { equals: id } }, { _status: { [operator]: operator === 'equals' ? 'published' : 'draft' } }] })
  expect(result.json.docs).toEqual([])
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(200)
})
it('keeps nested AND/OR conditions and skips never-published records without counting them', async () => {
  const id = await quote()
  const hidden = await cms.create({ collection: 'quotes', draft: true, data: { text: 'Hidden' } })
  const result = await down({ and: [{ or: [{ id: { equals: id } }, { id: { equals: hidden.id } }] }, { or: [{ _status: { equals: 'draft' } }, { text: { equals: 'impossible' } }] }] })
  expect(result.json.docs.map((d: { id: number }) => d.id)).toEqual([id])
  expect(result.json.errors).toEqual([])
})
it.each([false, true])('resolves more than 20 selected records, all pages=%s', async (allPages) => {
  const ids: number[] = []
  for (let n = 0; n < 23; n++) ids.push(await quote(`Many ${allPages} ${n}`, `Many latest ${allPages} ${n}`))
  const result = await down(allPages ? { text: { like: `Many latest ${allPages}` } } : { id: { in: ids } }, 'quotes', '&limit=20&page=2')
  expect(result.json.docs).toHaveLength(23)
  expect(result.json.docs.map((d: { id: number }) => d.id).sort()).toEqual(ids.sort())
})
it('refuses unauthenticated requests', async () => {
  const id = await quote()
  const result = await api('PATCH', `/quotes?where=${encodeURIComponent(JSON.stringify({ id: { equals: id } }))}`, { _status: 'draft' }, false)
  expect(result.status).toBe(403)
})
it.each(['en', 'zh', 'both'] as const)('takes down quotes with %s text without filling the other language', async (mode) => {
  const locale = mode === 'zh' ? 'zh' : 'en'
  const { id } = await cms.create({ collection: 'quotes', locale, data: { text: `Published ${mode}`, _status: 'published' } })
  if (mode === 'both') await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: '公开中文', _status: 'published' } })
  await cms.update({ collection: 'quotes', id, locale, draft: true, data: { text: `Latest ${mode}` } })
  const original = (await latest(id)).text
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(200)
  expect((await latest(id)).text).toEqual(original)
  for (const language of ['en', 'zh']) expect((await api('GET', `/quotes/${id}?locale=${language}`, undefined, false)).status).toBe(404)
})
it('leaves another editor lock, record and versions intact while continuing other targets', async () => {
  const blocked = await quote()
  const good = await quote()
  const other = await cms.create({ collection: 'users', data: { email: 'bulk-lock@example.test', password: 'long-enough-password', role: 'editor', assignedCollections: [...manageableKeys] } })
  const lock = await cms.create({ collection: 'payload-locked-documents', data: { document: { relationTo: 'quotes', value: blocked }, user: { relationTo: 'users', value: other.id } } })
  const versions = () => cms.db.findVersions({ collection: 'quotes', locale: 'all', pagination: false, limit: 0, where: { parent: { equals: blocked } } })
  const before = { doc: await latest(blocked), versions: await versions() }
  const result = await down({ id: { in: [blocked, good] } })
  expect(result.status).toBe(400)
  expect(result.json.docs.map((d: { id: number }) => d.id)).toEqual([good])
  expect(result.json.errors).toEqual([{ id: blocked, message: `Document with ID ${blocked} is currently locked by another user and cannot be updated.`, isPublic: true }])
  expect(await latest(blocked)).toEqual(before.doc)
  expect(await versions()).toEqual(before.versions)
  expect((await cms.findByID({ collection: 'payload-locked-documents', id: lock.id })).id).toBe(lock.id)
})
it('delegates native bulk publish, edit and draft=true update unchanged', async () => {
  const endpoints = cms.collections.quotes.config.endpoints
  if (!endpoints) throw new Error('No endpoints')
  const fallback = [...endpoints].reverse().find((item) => item.method === 'patch' && item.path === '/')!
  const delegated = vi.spyOn(fallback, 'handler')
  const id = await quote()
  const patch = (body: unknown, extra = '') => api('PATCH', `/quotes?where[id][equals]=${id}&locale=en${extra}`, body)
  expect((await patch({ author: 'Bulk author' })).status).toBe(200)
  expect((await latest(id)).author).toMatchObject({ en: 'Bulk author' })
  expect((await patch({ _status: 'draft' }, '&draft=true')).status).toBe(200)
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(200)
  expect((await patch({ _status: 'published' })).status).toBe(200)
  expect(delegated).toHaveBeenCalledTimes(3)
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(200)
})
it('forwards the unread original body when the narrow request shape does not match', async () => {
  const endpoints = cms.collections.quotes.config.endpoints
  if (!endpoints) throw new Error('No endpoints')
  const fallback = [...endpoints].reverse().find((item) => item.method === 'patch' && item.path === '/')!
  const delegated = vi.spyOn(fallback, 'handler').mockImplementation(async (req) => Response.json({ data: await (req as Request).json(), query: req.query }))
  for (const { path, body } of [
    { path: '/quotes?locale=zh', body: { _status: 'draft' } },
    { path: '/quotes?locale=zh&where[id][equals]=42', body: { _status: 'draft', author: 'Extra field' } },
    { path: '/quotes?locale=zh&where[id][equals]=42&draft=true', body: { _status: 'draft' } },
  ]) {
    const result = await api('PATCH', path, body)
    expect(result.json.data).toEqual(body)
    expect(result.json.query.locale).toBe('zh')
  }
  expect(delegated).toHaveBeenCalledTimes(3)
})
it('keeps unrelated field validation out of quote unpublish and prunes only after completion', async () => {
  const id = await quote()
  const config = cms.collections.quotes.config.versions
  if (!config) throw new Error('Quotes must retain versions')
  const maximum = config.maxPerDoc!
  for (let n = 0; n < maximum + 2; n++) await cms.update({ collection: 'quotes', id, draft: true, data: { text: `Latest ${n}`, sourceUrl: 'not a URL' } })
  const create = vi.spyOn(cms.db, 'createVersion')
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(200)
  // A status-only change needs the safety version, without an extra content put-back.
  expect(create).toHaveBeenCalledTimes(1)
  expect((await latest(id)).text).toMatchObject({ en: `Latest ${maximum + 1}`, zh: '未完成' })
  const versions = await cms.db.findVersions({ collection: 'quotes', locale: 'all', limit: 0, pagination: false, where: { parent: { equals: id } } })
  expect(versions.docs.length).toBeLessThanOrEqual(maximum)
  expect(versions.docs.some((v) => v.version.text?.en === `Latest ${maximum + 1}` && v.version.text?.zh === '未完成')).toBe(true)
})
it('does not claim success when native update resolves but the public record stays published', async () => {
  const id = await quote()
  vi.spyOn(cms, 'update').mockResolvedValueOnce(await latest(id) as never)
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(400)
  expect(result.json.docs).toEqual([])
  expect(result.json.errors).toHaveLength(1)
  expect(result.json.errors).toEqual([{ id, message: 'Something went wrong.', isPublic: false }])
})
it('checks update access before creating a safety version', async () => {
  const id = await quote()
  vi.spyOn(cms.collections.quotes.config.access, 'update').mockReturnValue(false)
  const create = vi.spyOn(cms.db, 'createVersion')
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(400)
  expect(result.json.errors).toEqual([{ id, message: new Forbidden().message, isPublic: true }])
  expect(create).not.toHaveBeenCalled()
  expect((await api('GET', `/quotes/${id}`, undefined, false)).status).toBe(200)
})

it('returns the original public validation message', async () => {
  const id = await quote()
  const error = new ValidationError({ errors: [{ path: 'text', message: 'Invalid quote' }] })
  vi.spyOn(cms, 'update').mockRejectedValueOnce(error)
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(400)
  expect(result.json.errors).toEqual([{ id, message: error.message, isPublic: true }])
})

it.each([
  new APIError('Failed query: UPDATE quotes SET text = private', 500, null, false),
  Object.assign(new Error('Storage failure with private details'), { isPublic: true }),
])('keeps internal update failures generic: $name', async (error) => {
  const id = await quote()
  vi.spyOn(cms, 'update').mockRejectedValueOnce(error)
  const result = await down({ id: { equals: id } })
  expect(result.status).toBe(400)
  expect(result.json.errors).toEqual([{ id, message: 'Something went wrong.', isPublic: false }])
  expect(JSON.stringify(result.json)).not.toContain(error.message)
})

const bilingual = ['artworks', 'articles', 'exhibitions', 'publications', 'biographyEvents'] as const
it.each(bilingual.flatMap((slug) => ['en', 'zh', 'both', 'one-down'].map((mode) => ({ slug, mode }))))(
  '$slug takes down $mode and preserves the complete latest version', async ({ slug, mode }) => {
    const data = { title: `Original en ${mode}`, summary: 'Summary', body: plainTextBody([slug === 'exhibitions' ? 'Preface' : 'Body']), images: [image], poster: image, startDate: '2020-01-01', dateValue: '1980', datePrecision: 'year' as const }
    const { id } = await cms.create({ collection: slug, locale: 'en', draft: true, data })
    await cms.update({ collection: slug, id, locale: 'zh', draft: true, data: { title: '原文', summary: '摘要', body: plainTextBody([slug === 'exhibitions' ? '前言' : '正文']) } })
    for (const locale of (mode === 'en' ? ['en'] : mode === 'zh' ? ['zh'] : ['en', 'zh']) as ('en' | 'zh')[]) {
      await cms.update({ collection: slug, id, locale, data: { _status: 'published' } })
    }
    if (mode === 'one-down') await cms.update({ collection: slug, id, locale: 'en', data: { _status: 'draft' } })
    await cms.update({ collection: slug, id, locale: 'en', draft: true, data: { title: 'Latest en' } })
    await cms.update({ collection: slug, id, locale: 'zh', draft: true, data: { title: '最新中文' } })
    const result = await down({ id: { equals: id } }, slug)
    expect(result.status, JSON.stringify(result.json)).toBe(200)
    expect(result.json.docs).toHaveLength(1)
    for (const locale of ['en', 'zh']) expect((await api('GET', `/${slug}/${id}?locale=${locale}`, undefined, false)).status).toBe(404)
    const latest = await cms.findByID({ collection: slug, id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })
    expect(latest.title).toEqual({ en: 'Latest en', zh: '最新中文' })
    const versions = await cms.db.findVersions({ collection: slug, locale: 'all', pagination: false, limit: 0, where: { parent: { equals: id } } })
    expect(versions.docs.some((v) => JSON.stringify(v.version.title) === JSON.stringify(latest.title))).toBe(true)
  },
)

// Inject failures at each physical SQLite write, including localized rows. Persistent
// failures also prevent a best-effort put-back; the older complete version must survive.
it.each(['quotes', 'articles'] as const)('%s survives every single and persistent write failure', async (slug) => {
  type Statement = string | { sql: string } | readonly unknown[]
  type Client = { execute: (statement: Statement, ...args: unknown[]) => Promise<unknown> }
  const client = (cms.db as unknown as { client: Client }).client
  const execute = client.execute.bind(client)
  let armed = false
  let count = 0
  let failAt = 0
  let persistent = false
  let writes: string[] = []
  let observedID: number | undefined
  let leaked = false
  const evidence = (line: string) => {
    mkdirSync('test-results/hiy74', { recursive: true })
    appendFileSync(`test-results/hiy74/${slug}-faults.log`, `${line}\n`)
  }
  vi.spyOn(client, 'execute').mockImplementation(async (statement, ...args) => {
    const sql = typeof statement === 'string' ? statement : Array.isArray(statement) ? String(statement[0]) : (statement as { sql: string }).sql
    const write = armed && /^\s*(insert|update|delete)/i.test(sql)
    if (write) {
      count++
      writes.push(sql.replace(/\s+/g, ' ').slice(0, 90))
      if (failAt && (count === failAt || (persistent && count > failAt))) throw new Error(`HIY74 injected write ${count}`)
    }
    const result = await execute(statement, ...args)
    if (write && observedID) for (const locale of ['en', 'zh']) {
      const visitor = await api('GET', `/${slug}/${observedID}?locale=${locale}`, undefined, false)
      leaked ||= /SECRET|秘密/.test(JSON.stringify(visitor.json))
    }
    return result
  })
  let sequence = 0
  const make = async () => {
    const label = `Fault ${slug} ${sequence++}`
    const field = slug === 'quotes' ? 'text' : 'title'
    const { id } = slug === 'quotes'
      ? await cms.create({ collection: 'quotes', locale: 'en', draft: true, data: { text: label } })
      : await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: label, summary: 'Summary', body: plainTextBody(['Body']) } })
    await cms.update({ collection: slug, id, locale: 'zh', draft: true, data: { [field]: `公开 ${label}`, summary: '摘要', body: plainTextBody(['正文']) } })
    for (const locale of ['en', 'zh'] as const) await cms.update({ collection: slug, id, locale, data: { _status: 'published' } })
    await cms.update({ collection: slug, id, locale: 'en', draft: true, data: { [field]: `SECRET en ${label}` } })
    await cms.update({ collection: slug, id, locale: 'zh', draft: true, data: { [field]: `秘密 ${label}` } })
    const versions = () => cms.db.findVersions({ collection: slug, locale: 'all', pagination: false, limit: 0, where: { parent: { equals: id } } })
    const original = (await versions()).docs[0].version
    return { id, field, original, versions }
  }
  const baseline = await make()
  armed = true
  const normal = await down({ id: { equals: baseline.id } }, slug)
  armed = false
  expect(normal.status).toBe(200)
  const total = count
  expect(total).toBeGreaterThan(5)
  evidence(`HIY74 ${slug} baseline writes=${total}: ${JSON.stringify(writes)}`)
  for (persistent of [false, true]) for (failAt = 1; failAt <= total; failAt++) {
    const record = await make()
    count = 0
    writes = []
    observedID = record.id
    leaked = false
    armed = true
    const result = await down({ id: { equals: record.id } }, slug)
    armed = false
    observedID = undefined
    expect(JSON.stringify(result.json)).not.toMatch(/Failed query|\b(?:insert into|update .* set|delete from)\b|HIY74 injected/i)
    for (const error of result.json.errors) expect(error).toMatchObject({ message: 'Something went wrong.', isPublic: false })
    expect(leaked, `visitor after each SQL write ${persistent} ${failAt}`).toBe(false)
    const history = await record.versions()
    // Compare full content, separating publication state and timestamps.
    const strip = (doc: Record<string, unknown>) => Object.fromEntries(Object.entries(doc).filter(([key]) => !['updatedAt', 'createdAt', '_status', 'publishedOnce'].includes(key)))
    expect(history.docs.some((entry) => JSON.stringify(strip(entry.version as Record<string, unknown>)) === JSON.stringify(strip(record.original as Record<string, unknown>))), `history ${slug} ${persistent} ${failAt}`).toBe(true)
    let visible = false
    for (const locale of ['en', 'zh']) {
      const visitor = await api('GET', `/${slug}/${record.id}?locale=${locale}`, undefined, false)
      expect(JSON.stringify(visitor.json)).not.toContain('SECRET')
      expect(JSON.stringify(visitor.json)).not.toContain('秘密')
      visible ||= visitor.status === 200
    }
    if (visible) {
      expect(result.status).toBe(400)
      expect(result.json.docs).toEqual([])
    }
    if (result.status === 200) {
      expect(visible).toBe(false)
      expect(strip(history.docs[0].version as Record<string, unknown>)).toEqual(strip(record.original as Record<string, unknown>))
    }
    evidence(`HIY74 ${slug} ${persistent ? 'persistent' : 'once'} @${failAt}: status=${result.status} docs=${result.json.docs.length} history=complete visitor=${visible ? 'public-original' : 'hidden'} transientLeak=${leaked}`)
  }
}, 120_000)
