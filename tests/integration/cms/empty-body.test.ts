import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CollectionSlug, GlobalSlug, Payload } from 'payload'
import sharp from 'sharp'
import { manageableKeys } from '../../../src/access/collection-keys'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

// HIY-113: Payload only parses a body that names its type, so a write with an empty body and no
// Content-Type reached the operation without data and answered 500. It is now refused with 400 and changes
// nothing; a deliberate empty update is `{}` sent as application/json.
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
const globals: GlobalSlug[] = ['homePage', 'aboutPage', 'siteSettings', 'emailSettings']
const collections: CollectionSlug[] = [...manageableKeys.filter((key): key is CollectionSlug & typeof key => !(globals as string[]).includes(key)), 'autosaveSandbox', 'users', 'translationReviews']
// Nobody may write these through the API, so they answer 403 whatever is sent.
const closed: string[] = ['translationReviews', 'emailSettings']
const message = /^Empty request body\. Send JSON data; for a deliberate empty update send \{\} with Content-Type: application\/json\.$/

function expectRefusal(result: { status: number; json: { errors?: { message: string }[] } }, slug: string, label = slug) {
  expect(result.status, label).toBe(closed.includes(slug) ? 403 : 400)
  if (!closed.includes(slug)) expect(result.json.errors?.[0]?.message, label).toMatch(message)
}

const snapshot = async (id: number) => ({
  record: await cms.findByID({ collection: 'quotes', id, locale: 'all', depth: 0 }),
  draft: await cms.findByID({ collection: 'quotes', id, locale: 'all', depth: 0, draft: true }),
  versions: (await cms.findVersions({ collection: 'quotes', where: { parent: { equals: id } } })).totalDocs,
})

async function quoteWithWaitingDraft() {
  const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Public', _status: 'published' } })
  await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: 'Waiting' } })
  return id
}

describe.each(nothing)('a write with %s and no Content-Type', (_name, empty) => {
  it.each(collections)('creating in %s is refused and creates nothing', async (slug) => {
    const before = (await cms.count({ collection: slug })).totalDocs
    expectRefusal(await send('POST', `/${slug}`, empty), slug)
    expect((await cms.count({ collection: slug })).totalDocs).toBe(before)
  }, timeout)

  // Twice each: a refusal that kept the write lock would stall the second one past the time limit.
  it.each(globals)('saving the global %s is refused and changes nothing', async (slug) => {
    const read = () => cms.findGlobal({ slug, locale: 'all', depth: 0, draft: true })
    const before = await read()
    for (const path of [`/globals/${slug}?draft=true`, `/globals/${slug}`, `/globals/${slug}`]) {
      expectRefusal(await send('POST', path, empty), slug, path)
    }
    expect(await read()).toEqual(before)
  }, timeout)

  // HIY-113: taken as {}, this save would have taken the waiting draft's status and removed the quote
  // from the website.
  it('updating a published quote with a waiting draft is refused; it stays published and the draft stays', async () => {
    const id = await quoteWithWaitingDraft()
    const before = await snapshot(id)
    for (const path of [`/quotes/${id}?locale=en`, `/quotes/${id}?locale=en&draft=true`, `/quotes?locale=en&where[id][equals]=${id}`]) {
      expectRefusal(await send('PATCH', path, empty), 'quotes', path)
    }
    expect(await snapshot(id)).toEqual(before)
    expect(before.record).toMatchObject({ _status: 'published', text: { en: 'Public' } })
    expect(before.draft).toMatchObject({ text: { en: 'Waiting' } })
    expect(await visitorStatus(`/quotes/${id}`)).toBe(200)
    // The lock of that quote is free again.
    expect((await send('PATCH', `/quotes/${id}?locale=en&draft=true`, json({ text: 'Later' }))).status).toBe(200)
  }, timeout)

  it('updating an image is refused and leaves its lock free', async () => {
    const data = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#777' } }).png().toBuffer()
    const { id } = await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate' }, file: { data, mimetype: 'image/png', name: 'empty-body.png', size: data.length } })
    expectRefusal(await send('PATCH', `/media/${id}`, empty), 'media')
    expectRefusal(await send('PATCH', `/media/${id}`, empty), 'media')
  }, timeout)
})

// The refused request keeps the image's lock until Payload has run its media rollback. Released earlier, a
// save waiting for the lock got in first and the rollback wrote the old record back over it.
it('a refused empty update does not undo a save of the same image made at the same time', async () => {
  const data = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#555' } }).png().toBuffer()
  const { id } = await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate' }, file: { data, mimetype: 'image/png', name: 'empty-body-race.png', size: data.length } })
  for (let round = 0; round < 5; round += 1) {
    const [refused, saved] = await Promise.all([
      send('PATCH', `/media/${id}?locale=en`),
      send('PATCH', `/media/${id}?locale=en`, json({ credit: `Round ${round}` })),
    ])
    expect(refused.status).toBe(400)
    expect(saved.status).toBe(200)
    expect((await cms.findByID({ collection: 'media', id, locale: 'en' })).credit).toBe(`Round ${round}`)
  }
}, timeout)

describe('requests that send something', () => {
  it('saves a JSON body as before', async () => {
    const created = await send('POST', '/quotes?locale=en', json({ text: 'Sent text', _status: 'published' }))
    expect(created.status).toBe(201)
    const updated = await send('PATCH', `/quotes/${created.json.doc.id}?locale=en`, json({ text: 'Changed text' }))
    expect(updated.status).toBe(200)
    expect(updated.json.doc.text).toBe('Changed text')
  })

  // A deliberate empty update is still possible, and behaves as it did before HIY-113.
  it('takes {} sent as JSON as an update that names nothing', async () => {
    const id = await quoteWithWaitingDraft()
    expect((await send('PATCH', `/quotes/${id}?locale=en`, json({}))).status).toBe(200)
  }, timeout)

  it('says in Chinese what to send', async () => {
    const result = await send('POST', '/quotes', { headers: { 'Accept-Language': 'zh' } })
    expect(result.status).toBe(400)
    expect(result.json.errors[0].message).toBe('空请求体，请提供 JSON 数据；如需显式空更新请发送带 Content-Type: application/json 的 {}。')
  })

  it('does not drop a body of another type and call that a success', async () => {
    const { id } = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'Untouched', _status: 'published' } })
    const result = await send('PATCH', `/quotes/${id}?locale=en`, { headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ text: 'Lost' }) })
    expect(result.status).toBeGreaterThanOrEqual(400)
    expect((await cms.findByID({ collection: 'quotes', id, locale: 'en' })).text).toBe('Untouched')
  }, timeout)
})

describe('an empty write without permission is still refused with 403', () => {
  const writes: ['PATCH' | 'POST', string][] = [
    ...manageableKeys.map((key): ['PATCH' | 'POST', string] => ['POST', (globals as string[]).includes(key) ? `/globals/${key}` : `/${key}`]),
    ['POST', '/users'], ['PATCH', '/users/1'], ['POST', '/translationReviews'], ['POST', '/globals/emailSettings'],
    ['PATCH', '/quotes/1'], ['PATCH', '/media/1'],
  ]

  it.each(writes)('%s %s, for a visitor and for an editor not assigned to it', async (method, path) => {
    for (const token of [null, unassigned]) {
      for (const sent of [{ token }, json({}, token)]) expect((await send(method, path, sent)).status).toBe(403)
    }
  }, timeout)
})
