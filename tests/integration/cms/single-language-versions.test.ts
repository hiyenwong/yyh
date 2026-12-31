import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

// "Publish only this language" followed by restoring the version it made: the other language must come out as it was
// public, whatever the draft history looked like. Quotes and the home page, over HTTP like the edit page.
let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'single-language-versions@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

type Method = 'GET' | 'POST' | 'PATCH'
async function api(method: Method, path: string, { body, signedIn = true }: { body?: unknown; signedIn?: boolean } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) } })
  const response = await { GET, POST, PATCH }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : undefined }
}
type Language = 'en' | 'zh'

describe('a quote whose English is taken down, published in Chinese only, and the version restored', () => {
  const visitor = async (id: number, language: Language) => {
    const { json, status } = await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&depth=0`, { signedIn: false })
    return status === 200 ? json.text ?? null : `HTTP ${status}`
  }
  const draft = async (id: number, language: Language) => (await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&draft=true&depth=0`)).json.text ?? null

  it('keeps the English offline and never brings back its old public text, also after a Chinese-only publication', async () => {
    const created = await api('POST', '/quotes?locale=en', { body: { text: 'E1', _status: 'published' } })
    const id = created.json.doc.id as number
    await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: 'Z1', _status: 'published' } })
    // The whole quote is taken down, then English gets a draft only.
    expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { _status: 'draft' } })).status).toBe(200)
    expect((await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { body: { text: 'E2 draft' } })).status).toBe(200)
    expect((await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { body: { text: 'Z2', _status: 'published' } })).status).toBe(200)
    expect([await visitor(id, 'zh'), await visitor(id, 'en')]).toEqual(['Z2', null])
    const { json } = await api('GET', `/quotes/versions?locale=all&depth=0&sort=-updatedAt&limit=50&where[parent][equals]=${id}&where[version._status][equals]=published`)
    const [latest] = json.docs.filter((doc: { snapshot?: boolean }) => doc.snapshot !== true)
    expect(latest.version.text.en ?? null).toBeNull()
    // Restoring it makes a draft that holds what the version held: no English. The old public English does not come back.
    expect((await api('POST', `/quotes/versions/${latest.id}`)).status).toBe(200)
    expect([await visitor(id, 'zh'), await visitor(id, 'en'), await draft(id, 'en')]).toEqual(['Z2', null, null])
    expect((await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { body: { text: 'Z3', _status: 'published' } })).status).toBe(200)
    expect([await visitor(id, 'zh'), await visitor(id, 'en'), await draft(id, 'en')]).toEqual(['Z3', null, null])
  })
})

describe('the home page, published in one language after many drafts of the other', () => {
  const visitor = async (language: Language) => (await api('GET', `/globals/homePage?locale=${language}&fallback-locale=null&depth=0`, { signedIn: false })).json.introduction ?? null
  const draft = async (language: Language) => (await api('GET', `/globals/homePage?locale=${language}&fallback-locale=null&draft=true&depth=0`)).json.introduction ?? null
  const save = (language: Language, body: Record<string, unknown>, query = '') => api('POST', `/globals/homePage?locale=${language}${query}`, { body })

  it.each(['zh', 'en'] as const)('puts the public %s other language into the new published version, so restoring it and publishing keeps it', async (chosen) => {
    const kept: Language = chosen === 'zh' ? 'en' : 'zh'
    expect((await save('en', { introduction: 'Public English', _status: 'published' })).status).toBe(200)
    expect((await save('zh', { introduction: '公开中文', _status: 'published' })).status).toBe(200)
    for (let n = 0; n < 55; n += 1) expect((await save(kept, { introduction: `${kept} draft ${n}` }, '&draft=true')).status).toBe(200)
    const own = chosen === 'zh' ? '新的中文' : 'New English'
    const published = await save(chosen, { introduction: own, _status: 'published' }, `&publishSpecificLocale=${chosen}`)
    expect(published.status, JSON.stringify(published.json)).toBe(200)
    const publicKept = kept === 'zh' ? '公开中文' : 'Public English'
    expect([await visitor(chosen), await visitor(kept), await draft(kept)]).toEqual([own, publicKept, `${kept} draft 54`])
    const { json } = await api('GET', '/globals/homePage/versions?locale=all&depth=0&sort=-updatedAt&limit=50&where[version._status][equals]=published')
    const [latest] = json.docs.filter((doc: { snapshot?: boolean }) => doc.snapshot !== true)
    expect(latest.version.introduction).toEqual({ en: chosen === 'en' ? own : 'Public English', zh: chosen === 'zh' ? own : '公开中文' })
    // Restoring it makes a draft; publishing the chosen language again changes nothing else.
    expect((await api('POST', `/globals/homePage/versions/${latest.id}`)).status).toBe(200)
    expect((await save(chosen, { introduction: own, _status: 'published' }, `&publishSpecificLocale=${chosen}`)).status).toBe(200)
    expect([await visitor(chosen), await visitor(kept)]).toEqual([own, publicKept])
  })
})
