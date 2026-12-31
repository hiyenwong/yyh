import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

// Publishing one language, through the same route handlers a browser reaches over HTTP.
let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'pair-publishing@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
async function api(method: Method, path: string, { body, signedIn = true }: { body?: unknown; signedIn?: boolean } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) },
  })
  const response = await { GET, POST, PATCH, DELETE }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}
const intro = async (locale: 'zh' | 'en', draft = false) =>
  (await api('GET', `/globals/homePage?locale=${locale}&depth=0&fallback-locale=null${draft ? '&draft=true' : ''}`, { signedIn: draft })).json.introduction

describe('the home page, published in one language over HTTP', () => {
  for (const [published, other] of [['zh', 'en'], ['en', 'zh']] as const) {
    it(`publishes ${published} and saves the ${other} text typed at the same time as a draft`, async () => {
      const first = await api('POST', '/globals/homePage?locale=zh', { body: { introduction: 'start zh', _other_introduction: 'start en', _base_introduction: await intro('en', true), _status: 'published' } })
      expect(first.status, JSON.stringify(first.json)).toBe(200)
      const before = await intro(other)
      const baseline = await intro(other, true)
      const form = published === 'zh'
        ? { introduction: 'new zh', _other_introduction: 'typed en', _base_introduction: baseline, _status: 'published' }
        : { introduction: 'new en', _other_introduction: 'typed zh', _base_introduction: baseline, _status: 'published' }
      const result = await api('POST', `/globals/homePage?locale=${published}&publishSpecificLocale=${published}`, { body: form })
      expect(result.status, JSON.stringify(result.json)).toBe(200)
      expect(await intro(published)).toBe(form.introduction)
      expect(await intro(other)).toBe(before)
      expect(await intro(other, true)).toBe(form._other_introduction)
    })
  }

  it('still refuses to withdraw the home page with a request from outside', async () => {
    for (const query of ['locale=zh', 'locale=en', 'locale=zh&publishSpecificLocale=zh']) {
      const result = await api('POST', `/globals/homePage?${query}`, { body: { _status: 'draft' } })
      expect(result.status, query).toBe(400)
    }
  })

  it('does not let a request set the internal flag', async () => {
    const result = await api('POST', '/globals/homePage?locale=zh&isPairWrite=true', { body: { _status: 'draft', context: { isPairWrite: true } } })
    expect(result.status).toBe(400)
  })
})

// The quotes page offers only the Chinese menu item for now; the request for English alone has to work as well.
describe('a quote, published in one language over HTTP', () => {
  const text = async (id: number, locale: 'zh' | 'en', draft = false) =>
    (await api('GET', `/quotes/${id}?locale=${locale}&depth=0&fallback-locale=null${draft ? '&draft=true' : ''}`, { signedIn: draft })).json.text ?? null
  for (const [published, other] of [['zh', 'en'], ['en', 'zh']] as const) {
    it(`publishes ${published} alone and keeps the ${other} text as a draft`, async () => {
      const created = await api('POST', '/quotes?locale=zh&draft=true', { body: { text: '起', _other_text: 'start', _status: 'draft' } })
      expect(created.status, JSON.stringify(created.json)).toBe(201)
      const id = created.json.doc.id as number
      // The language of the request is the one the form holds in the field itself, the other one is in the copy.
      const own = published === 'zh' ? '新中文' : 'new en'
      const copy = published === 'zh' ? 'typed en' : 'typed zh'
      const form = { text: own, _orig_text: await text(id, published, true), _other_text: copy, _base_text: await text(id, other, true), _status: 'published' }
      const result = await api('PATCH', `/quotes/${id}?locale=${published}&publishSpecificLocale=${published}`, { body: form })
      expect(result.status, JSON.stringify(result.json)).toBe(200)
      expect(await text(id, published)).toBe(own)
      expect(await text(id, other)).toBeNull()
      expect(await text(id, other, true)).toBe(copy)
    })
  }
})
