import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { manageableKeys } from '../../../src/access/collection-keys'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

// HIY-122: a relationship node that points to media is stored as the upload node it stands for,
// so that a text holding one can be published and shows its picture.
let cms: Payload
let token = ''
let media = 0
let cover = 0
let artwork = 0
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  token = (await createAndLoginMfaUser(cms, { email: 'hiy122@example.test', password: 'long-enough-password', role: 'editor', assignedCollections: [...manageableKeys] })).token
  const data = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#555' } }).png().toBuffer()
  const image = async (name: string) => (await cms.create({ collection: 'media', locale: 'en', data: { alt: name } as never, file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length } })).id
  // The picture in the text is no other field's, so it is reached through the text alone.
  media = await image('hiy122-plate')
  cover = await image('hiy122-cover')
  artwork = (await cms.create({ collection: 'artworks', locale: 'en', draft: true, data: { title: 'hiy122 target' } as never })).id
})
afterAll(async () => { await cms?.destroy() })

type Method = 'GET' | 'POST' | 'PATCH'
async function api(method: Method, path: string, body?: unknown) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` },
  })
  const response = await { GET, POST, PATCH }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}

const rich = (...children: object[]) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children } })
const relationship = (relationTo: string, value: number) => ({ type: 'relationship', version: 2, format: '', relationTo, value })
const paragraph = (text: string) => ({
  type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
  children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
})
const bodyWith = (text: string) => rich(paragraph(text), relationship('media', media), relationship('artworks', artwork))

type Node = { type: string; relationTo?: string; value?: unknown; id?: string }
const shape = (body: unknown) => (body as { root: { children: Node[] } }).root.children.map(({ type, relationTo, value }) =>
  [type, relationTo, typeof value === 'object' && value !== null ? (value as { id: number }).id : value])
const converted = () => [['paragraph', undefined, undefined], ['upload', 'media', media], ['relationship', 'artworks', artwork]]
const bodyOf = async (path: string, locale: 'zh' | 'en', draft = false) =>
  (await api('GET', `${path}?locale=${locale}&depth=0&fallback-locale=null${draft ? '&draft=true' : ''}`)).json.body

let count = 0
async function draftInBothLanguages(collection: string) {
  const created = await api('POST', `/${collection}?locale=zh&draft=true`, { title: `标题 ${++count}`, _other_title: `hiy122 ${count}`, _status: 'draft' })
  expect(created.status, JSON.stringify(created.json)).toBe(201)
  const path = `/${collection}/${created.json.doc.id as number}`
  const form = { ...(collection === 'artworks' && { images: [cover] }), body: bodyWith('中文'), _other_body: bodyWith('English'), _status: 'draft' }
  const saved = await api('PATCH', `${path}?locale=zh&draft=true`, form)
  expect(saved.status, JSON.stringify(saved.json)).toBe(200)
  return { path, saved: saved.json.doc }
}
const publish = (path: string, language: 'zh' | 'en') => api('PATCH', `${path}?locale=${language}&publishSpecificLocale=${language}`, { _status: 'published' })

describe.each(['articles', 'artworks', 'publications'])('a %s body with a media relationship node', (collection) => {
  it.each([['zh', 'en'], ['en', 'zh']] as const)('publishes %s and then %s, with upload nodes in both', async (first, second) => {
    const { path, saved } = await draftInBothLanguages(collection)
    expect(shape(saved.body)).toEqual(converted())
    for (const language of ['zh', 'en'] as const) expect(shape(await bodyOf(path, language, true))).toEqual(converted())
    for (const language of [first, second]) {
      const result = await publish(path, language)
      expect(result.status, JSON.stringify(result.json)).toBe(200)
      expect(shape(await bodyOf(path, language))).toEqual(converted())
    }
  })
})

async function storedBeforeTheChange() {
  const created = await api('POST', '/articles?locale=zh&draft=true', { title: `旧稿 ${++count}`, _other_title: `hiy122 old ${count}`, _status: 'draft' })
  const id = created.json.doc.id as number
  // Written below the hooks, as the row a save before this change left.
  const { docs: [stored] } = await cms.db.findVersions<Record<string, unknown>>({ collection: 'articles', locale: 'all', limit: 1, sort: '-createdAt', where: { parent: { equals: id } } })
  await cms.db.updateVersion({ collection: 'articles', id: stored!.id, locale: 'all', versionData: { ...stored!, version: { ...(stored!.version as object), body: { zh: bodyWith('zh'), en: bodyWith('en') } } } as never })
  return { path: `/articles/${id}` }
}

describe('saving again', () => {
  it('does not rewrite the nodes, and takes what the page was answered as unchanged', async () => {
    const { path, saved } = await draftInBothLanguages('articles')
    const before = { zh: await bodyOf(path, 'zh', true), en: await bodyOf(path, 'en', true) }
    const again = await api('PATCH', `${path}?locale=zh&draft=true`, {
      body: saved.body, _orig_body: saved._orig_body, _other_body: saved._other_body, _base_body: saved._base_body, _status: 'draft',
    })
    expect(again.status, JSON.stringify(again.json)).toBe(200)
    expect(await bodyOf(path, 'zh', true)).toEqual(before.zh)
    expect(await bodyOf(path, 'en', true)).toEqual(before.en)
  })

  // A draft saved before this change still holds the relationship node.
  it('publishes a draft stored before the change, and a page opened on it can still save', async () => {
    const { path } = await storedBeforeTheChange()
    const opened = (await api('GET', `${path}?locale=zh&depth=0&fallback-locale=null&draft=true`)).json
    expect(shape(opened.body)[1]?.[0]).toBe('relationship')
    const saved = await api('PATCH', `${path}?locale=zh&draft=true`, {
      body: opened.body, _orig_body: opened._orig_body, _other_body: opened._other_body, _base_body: opened._base_body, _status: 'draft',
    })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    for (const language of ['zh', 'en'] as const) {
      const result = await publish(path, language)
      expect(result.status, JSON.stringify(result.json)).toBe(200)
      expect(shape(await bodyOf(path, language))).toEqual(converted())
    }
  })

  // Publishing rewrites the stored text, while the open page keeps the text it was opened with.
  it.each([['zh'], ['en']] as const)('lets a page opened before the change save %s text after publishing', async (edited) => {
    const { path } = await storedBeforeTheChange()
    const opened = (await api('GET', `${path}?locale=zh&depth=0&fallback-locale=null&draft=true`)).json
    for (const language of ['zh', 'en'] as const) expect((await publish(path, language)).status).toBe(200)
    const typed = rich(paragraph('typed after publishing'), ...bodyWith(edited).root.children.slice(1))
    const saved = await api('PATCH', `${path}?locale=zh&draft=true`, {
      body: edited === 'zh' ? typed : opened.body, _orig_body: opened._orig_body,
      _other_body: edited === 'en' ? typed : opened._other_body, _base_body: opened._base_body, _status: 'draft',
    })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    expect((await bodyOf(path, edited, true)).root.children[0].children[0].text).toBe('typed after publishing')
  })

  it('stores upload nodes on the about page, which is public at once', async () => {
    const result = await api('POST', '/globals/aboutPage?locale=zh', { biography: bodyWith('中文'), _other_biography: bodyWith('English') })
    expect(result.status, JSON.stringify(result.json)).toBe(200)
    for (const locale of ['zh', 'en'] as const) {
      const read = await api('GET', `/globals/aboutPage?locale=${locale}&depth=0&fallback-locale=null`)
      expect(shape(read.json.biography)).toEqual(converted())
    }
  })
})

describe('a relationship node that names a file that does not exist', () => {
  const missing = 99999
  const text = () => rich(relationship('media', missing), relationship('media', media))
  const kept = () => [['relationship', 'media', missing], ['upload', 'media', media]]
  const refusal = /relationship node failed to validate/

  it.each(['zh', 'en'] as const)('stays as it is beside one that does, and the %s publication is refused', async (language) => {
    const { path } = await draftInBothLanguages('articles')
    const saved = await api('PATCH', `${path}?locale=zh&draft=true`, { body: text(), _other_body: text(), _status: 'draft' })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    for (const locale of ['zh', 'en'] as const) expect(shape(await bodyOf(path, locale, true))).toEqual(kept())
    const result = await publish(path, language)
    expect(result.status).toBe(400)
    expect(result.json.errors[0].data.errors[0].message).toMatch(refusal)
    expect((await bodyOf(path, language)) ?? null).toBeNull()
  })

  it('is refused on the about page, which is public at once', async () => {
    const result = await api('POST', '/globals/aboutPage?locale=zh', { biography: text(), _other_biography: text() })
    expect(result.status, JSON.stringify(result.json)).toBe(400)
    expect(JSON.stringify(result.json.errors)).toMatch(refusal)
  })
})

describe('a relationship node that names no collection', () => {
  it.each(['constructor', 'toString', '__proto__'])('saves as a draft without a server error (%s)', async (relationTo) => {
    const result = await api('POST', '/articles?locale=zh&draft=true', { title: `odd ${relationTo}`, body: rich({ type: 'relationship', version: 2, format: '', relationTo, value: 1 }), _status: 'draft' })
    expect(result.status, JSON.stringify(result.json)).toBe(201)
  })
})

describe('the field a refused publication names', () => {
  const broken = rich({ type: 'relationship', version: 2, format: '', relationTo: 'nowhere', value: 1 })

  it.each([['zh', 'Body — Chinese'], ['en', 'Body — English']] as const)('is the text that was published (%s)', async (language, label) => {
    const created = await api('POST', `/articles?locale=${language}&draft=true`, { title: `label ${language}`, body: broken, _status: 'draft' })
    expect(created.status, JSON.stringify(created.json)).toBe(201)
    const result = await publish(`/articles/${created.json.doc.id as number}`, language)
    expect(result.status).toBe(400)
    const [error] = result.json.errors
    expect(error.data.errors.map((entry: { label: string }) => entry.label)).toEqual([label])
    expect(error.message).toBe(`The following field is invalid: ${label}`)
  })
})
