import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

// A record that has text in only one language, published from the page of the other language, over HTTP.
// The page sends nothing for a text it did not show, and it sends back what the last answer said.
let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'single-language@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

type Answer = { status: number; json: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
async function api(method: 'GET' | 'PATCH' | 'POST', path: string, body?: unknown): Promise<Answer> {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` } })
  const response = await { GET, PATCH, POST }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}
const visitor = { overrideAccess: false as const, depth: 0, fallbackLocale: false as const }
const publish = (id: number | string, body: Record<string, unknown>) => api('PATCH', `/quotes/${id}?locale=zh`, { ...body, _status: 'published' })
const saveDraft = (id: number | string, body: Record<string, unknown>) => api('PATCH', `/quotes/${id}?locale=zh&draft=true`, body)
const englishOnly = async () => (await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'E1', _status: 'published' } as never })).id
const publicZh = async (id: number | string) => ((await cms.findByID({ collection: 'quotes', id, locale: 'zh', ...visitor })) as unknown as { text: string | null }).text ?? null
const draftZh = async (id: number | string) => ((await cms.findByID({ collection: 'quotes', id, locale: 'zh', draft: true, depth: 0, fallbackLocale: false })) as unknown as { text: string | null }).text ?? null

describe('publishing twice from one page, for a text with one language only', () => {
  const twice = async (id: number | string, opened: { text: unknown; orig: unknown; base: unknown }) => {
    const first = await publish(id, { text: opened.text, _orig_text: opened.orig, _other_text: 'E2', _base_text: opened.base })
    expect(first.status, JSON.stringify(first.json)).toBe(200)
    // The answer is the next request: the Chinese column stays empty and its original is empty too.
    expect([first.json.doc.text ?? null, first.json.doc._orig_text ?? null]).toEqual([null, null])
    const second = await publish(id, { text: first.json.doc.text, _orig_text: first.json.doc._orig_text, _other_text: 'E3', _base_text: first.json.doc._base_text })
    expect(second.status, JSON.stringify(second.json)).toBe(200)
    expect([second.json.doc.text ?? null, second.json.doc._orig_text ?? null]).toEqual([null, null])
    expect(await publicZh(id)).toBeNull()
  }

  it('a quote that only has English', async () => {
    await twice(await englishOnly(), { text: null, orig: null, base: 'E1' })
  })

  it('a quote whose Chinese was just cleared', async () => {
    const id = (await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })).id
    const cleared = await publish(id, { text: null, _orig_text: 'Z1', _other_text: 'E1', _base_text: 'E1' })
    expect(cleared.status, JSON.stringify(cleared.json)).toBe(200)
    await twice(id, { text: cleared.json.doc.text, orig: cleared.json.doc._orig_text, base: cleared.json.doc._base_text })
  })
})

describe('a Chinese draft the page never showed, for a text that never had Chinese', () => {
  it('is not published by a quote saved from the Chinese page, and stays a draft', async () => {
    const id = await englishOnly()
    await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { text: 'Z-draft' } as never })
    const refused = await publish(id, { _orig_text: null, _other_text: 'E2', _base_text: 'E1' })
    expect(refused.status).toBe(409)
    expect(refused.json.errors?.[0]?.message ?? '').toMatch(/Chinese was changed by someone else/)
    expect([await publicZh(id), await draftZh(id)]).toEqual([null, 'Z-draft'])
  })

  it('is kept when the page saves a draft without having shown it', async () => {
    const id = await englishOnly()
    await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { text: 'Z-draft' } as never })
    const saved = await saveDraft(id, { _orig_text: null, _other_text: 'E2', _base_text: 'E1' })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    expect(await draftZh(id)).toBe('Z-draft')
  })

  it('is still cleared when the page sends the text as null and had shown one', async () => {
    const id = await englishOnly()
    await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { text: 'Z-draft' } as never })
    const saved = await saveDraft(id, { text: null, _orig_text: 'Z-draft', _other_text: 'E2', _base_text: 'E1' })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    expect(await draftZh(id)).toBeNull()
  })
})

describe('the home page that never had a Chinese text', () => {
  const draft = async () => ((await cms.findGlobal({ slug: 'homePage', locale: 'zh', draft: true, depth: 0, fallbackLocale: false })) as unknown as { introduction: string | null }).introduction ?? null
  const live = async () => ((await cms.findGlobal({ slug: 'homePage', locale: 'zh', ...visitor })) as unknown as { introduction: string | null }).introduction ?? null
  const post = (body: Record<string, unknown>, draftOnly = false) => api('POST', `/globals/homePage?locale=zh${draftOnly ? '&draft=true' : ''}`, draftOnly ? body : { ...body, _status: 'published' })

  it('is not published with a Chinese draft someone else saved; a draft save keeps it', async () => {
    await cms.updateGlobal({ slug: 'homePage', locale: 'en', data: { introduction: 'E1', _status: 'published' } as never })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { introduction: 'Z-draft' } as never })
    const saved = await post({ _orig_introduction: null, _other_introduction: 'E2', _base_introduction: 'E1' }, true)
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    expect(await draft()).toBe('Z-draft')
    const refused = await post({ _orig_introduction: null, _other_introduction: 'E3', _base_introduction: 'E2' })
    expect(refused.status, JSON.stringify(refused.json)).toBe(409)
    expect([await live(), await draft()]).toEqual([null, 'Z-draft'])
  })
})

describe('publishing both languages with the English baseline but without the English copy', () => {
  const publicEn = async (id: number | string) => ((await cms.findByID({ collection: 'quotes', id, locale: 'en', ...visitor })) as unknown as { text: string | null }).text ?? null

  it('does not publish an English draft someone else saved after the page was opened', async () => {
    const id = (await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })).id
    await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: 'E2 from someone else' } as never })
    const refused = await publish(id, { text: 'Z2', _orig_text: 'Z1', _base_text: 'E1' })
    expect(refused.status, JSON.stringify(refused.json)).toBe(409)
    expect(refused.json.errors?.[0]?.message ?? '').toMatch(/English was changed by someone else/)
    expect([await publicEn(id), await publicZh(id)]).toEqual(['E1', 'Z1'])
  })

  it('publishes when the English draft is the one the page was opened with', async () => {
    const id = (await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })).id
    await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: 'E2 draft' } as never })
    const published = await publish(id, { text: 'Z2', _orig_text: 'Z1', _base_text: 'E2 draft' })
    expect(published.status, JSON.stringify(published.json)).toBe(200)
    expect([await publicEn(id), await publicZh(id)]).toEqual(['E2 draft', 'Z2'])
  })
})
