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
  await cms.create({ collection: 'users', data: { ...account, role: 'editor' } })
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
