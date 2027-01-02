import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CollectionSlug, GlobalSlug, Payload } from 'payload'
import { manageableKeys } from '../../../src/access/collection-keys'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

// HIY-113: Payload only parses a body that names its type, so a write with an empty body and no
// Content-Type reached the operation without data and answered 500.
let cms: Payload
let admin: string
let unassigned: string
const origin = 'http://localhost:3000'
// Each of these would stall for the 90 s lock watchdog if a request left its write lock held.
const timeout = 20_000

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const password = 'long-enough-password'
  admin = (await createAndLoginMfaUser(cms, { email: 'empty-admin@example.test', password, role: 'admin' })).token
  unassigned = (await createAndLoginMfaUser(cms, { email: 'empty-editor@example.test', password, role: 'editor', assignedCollections: [] })).token
})
afterAll(async () => { await cms?.destroy() })

type Sent = { token?: string | null; headers?: Record<string, string>; body?: BodyInit }
async function send(method: 'PATCH' | 'POST', path: string, { token = admin, headers = {}, body }: Sent = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, { method, body, headers: { Origin: origin, ...(token && { Authorization: `JWT ${token}` }), ...headers } })
  const response = await { PATCH, POST }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}
const json = (value: unknown, token: string | null = admin): Sent => ({ token, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })

async function visitorStatus(path: string) {
  const url = new URL(`/api${path}`, origin)
  return (await GET(new Request(url, { headers: { Origin: origin } }), { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })).status
}

// The ways a client sends nothing: no body at all, or a body of zero bytes.
const nothing: [string, Sent][] = [
  ['no body', {}],
  ['a zero-length body', { headers: { 'Content-Length': '0' }, body: new Uint8Array(0) }],
  ['an empty stream without a length', { body: new Uint8Array(0) }],
]
const collections: CollectionSlug[] = [...manageableKeys.filter((key): key is CollectionSlug & typeof key => !['homePage', 'aboutPage', 'siteSettings'].includes(key)), 'autosaveSandbox', 'users', 'translationReviews']
const globals: GlobalSlug[] = ['homePage', 'aboutPage', 'siteSettings', 'emailSettings']

describe.each(nothing)('a write with %s and no Content-Type', (_name, empty) => {
  it.each(collections)('creating in %s answers as an empty JSON object does, not with 500', async (slug) => {
    const expected = await send('POST', `/${slug}`, json({}))
    const result = await send('POST', `/${slug}`, empty)
    expect(expected.status).toBeLessThan(500)
    expect(result.status).toBe(expected.status)
  }, timeout)

  it.each(globals)('saving the global %s answers as an empty JSON object does, not with 500', async (slug) => {
    for (const path of [`/globals/${slug}?draft=true`, `/globals/${slug}`]) {
      const expected = await send('POST', path, json({}))
      const result = await send('POST', path, empty)
      expect(expected.status, path).toBeLessThan(500)
      expect(result.status, path).toBe(expected.status)
    }
  }, timeout)

  // The same as JSON {}: a save that names no status takes the waiting draft's, so the quote leaves the website.
  // Before HIY-113 the empty request failed with 500 and changed nothing.
  it('updating a quote with a waiting draft takes it offline, as an empty JSON object does', async () => {
    for (const sent of [json({}), empty]) {
      const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Public', _status: 'published' } })
      await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: 'Waiting' } })
      expect(await visitorStatus(`/quotes/${id}`)).toBe(200)
      expect((await send('PATCH', `/quotes/${id}?locale=en`, sent)).status).toBe(200)
      expect(await visitorStatus(`/quotes/${id}`)).toBe(404)
    }
  }, timeout)

  it('updating one record answers as an empty JSON object does, and changes no text', async () => {
    const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Kept', _status: 'published' } })
    const expected = await send('PATCH', `/quotes/${id}?locale=en`, json({}))
    const result = await send('PATCH', `/quotes/${id}?locale=en`, empty)
    expect(expected.status).toBe(200)
    expect(result.status).toBe(200)
    expect((await cms.findByID({ collection: 'quotes', id, locale: 'en' })).text).toBe('Kept')
  }, timeout)
})

describe('requests that send something', () => {
  it('saves a JSON body as before', async () => {
    const created = await send('POST', '/quotes?locale=en', json({ text: 'Sent text', _status: 'published' }))
    expect(created.status).toBe(201)
    const updated = await send('PATCH', `/quotes/${created.json.doc.id}?locale=en`, json({ text: 'Changed text' }))
    expect(updated.status).toBe(200)
    expect(updated.json.doc.text).toBe('Changed text')
  })

  it('does not drop a body of another type and call that a success', async () => {
    const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Untouched', _status: 'published' } })
    const result = await send('PATCH', `/quotes/${id}?locale=en`, { headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ text: 'Lost' }) })
    expect(result.status).toBeGreaterThanOrEqual(400)
    expect((await cms.findByID({ collection: 'quotes', id, locale: 'en' })).text).toBe('Untouched')
  }, timeout)
})

describe('an empty write without permission is still refused with 403', () => {
  const guarded = manageableKeys.map((key) => ['homePage', 'aboutPage', 'siteSettings'].includes(key) ? `/globals/${key}` : `/${key}`)

  it.each(guarded)('%s, for a visitor and for an editor not assigned to it', async (path) => {
    for (const token of [null, unassigned]) {
      expect((await send('POST', path, { token })).status).toBe(403)
      expect((await send('POST', path, json({}, token))).status).toBe(403)
    }
  }, timeout)
})
