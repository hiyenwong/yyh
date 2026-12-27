import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'one-language@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor' } })
  token = (await cms.login({ collection: 'users', data: account })).token ?? ''
})
afterAll(async () => { await cms?.destroy() })

type Method = 'GET' | 'POST' | 'PATCH'
async function api(method: Method, path: string, { body, signedIn = true }: { body?: unknown; signedIn?: boolean } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) },
  })
  const response = await { GET, POST, PATCH }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : undefined }
}

type Language = 'en' | 'zh'
const other = (language: Language): Language => language === 'en' ? 'zh' : 'en'
// What a visitor reads in one language, with no fallback to the other.
const publicText = async (id: number, language: Language): Promise<unknown> => {
  const { json, status } = await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&depth=0`, { signedIn: false })
  return status === 200 ? json.text ?? null : `HTTP ${status}`
}
const draftText = async (id: number, language: Language): Promise<unknown> =>
  (await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&draft=true&depth=0`)).json.text ?? null
const draft = (id: number, language: Language, text: string) => api('PATCH', `/quotes/${id}?locale=${language}&draft=true`, { body: { text } })
// What the edit page's publish menu sends for "publish only this language".
const publishOnly = (id: number, language: Language, text: string) =>
  api('PATCH', `/quotes/${id}?locale=${language}&publishSpecificLocale=${language}`, { body: { text, _status: 'published' } })
async function publishedQuote(en: string, zh: string): Promise<number> {
  const created = await api('POST', '/quotes?locale=en', { body: { text: en, _status: 'published' } })
  const id = created.json.doc.id as number
  expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: zh, _status: 'published' } })).status).toBe(200)
  return id
}
const text = (language: Language, label: string) => language === 'en' ? `${label} English` : `${label}中文`

it.each([
  [1, 'zh'], [26, 'zh'], [55, 'zh'], [1, 'en'], [26, 'en'], [55, 'en'],
] as const)('after %i drafts in the other language, publishing only %s keeps the other language as it was public', async (count, language) => {
  const id = await publishedQuote(text('en', 'Public'), text('zh', 'Public'))
  const kept = other(language)
  for (let n = 0; n < count; n += 1) expect((await draft(id, kept, `${text(kept, 'Draft')} ${n}`)).status).toBe(200)
  const result = await publishOnly(id, language, text(language, 'New'))
  expect(result.status, JSON.stringify(result.json)).toBe(200)
  expect(await publicText(id, language)).toBe(text(language, 'New'))
  expect(await publicText(id, kept)).toBe(text(kept, 'Public'))
  // The draft of the other language is still there, and is not public.
  expect(await draftText(id, kept)).toBe(`${text(kept, 'Draft')} ${count - 1}`)
})

it.each(['zh', 'en'] as const)('after a quote is taken down, publishing only %s leaves the other language empty for visitors, with its draft kept', async (language) => {
  const kept = other(language)
  const id = await publishedQuote(text('en', 'Old'), text('zh', 'Old'))
  expect((await api('PATCH', `/quotes/${id}?locale=en`, { body: { _status: 'draft' } })).status).toBe(200)
  expect((await draft(id, kept, text(kept, 'Retired'))).status).toBe(200)
  expect((await publishOnly(id, language, text(language, 'New'))).status).toBe(200)
  expect(await publicText(id, language)).toBe(text(language, 'New'))
  expect(await publicText(id, kept)).toBeNull()
  expect(await draftText(id, kept)).toBe(text(kept, 'Retired'))
})

it.each(['zh', 'en'] as const)('for a quote never published, publishing only %s leaves the other language empty for visitors, with its draft kept', async (language) => {
  const kept = other(language)
  const created = await api('POST', '/quotes?locale=en&draft=true', { body: { text: text('en', 'Draft') } })
  const id = created.json.doc.id as number
  expect((await draft(id, 'zh', text('zh', 'Draft'))).status).toBe(200)
  expect((await publishOnly(id, language, text(language, 'First'))).status).toBe(200)
  expect(await publicText(id, language)).toBe(text(language, 'First'))
  expect(await publicText(id, kept)).toBeNull()
  expect(await draftText(id, kept)).toBe(text(kept, 'Draft'))
})

it('does not change a normal publication, which publishes both languages', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  expect((await draft(id, 'en', 'Next English')).status).toBe(200)
  expect((await draft(id, 'zh', '下一版中文')).status).toBe(200)
  const result = await api('PATCH', `/quotes/${id}?locale=en`, { body: { text: 'Next English', _status: 'published' } })
  expect(result.status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Next English')
  expect(await publicText(id, 'zh')).toBe('下一版中文')
})

it('keeps the author of the other language as well', async () => {
  const created = await api('POST', '/quotes?locale=en', { body: { text: 'Public English', author: 'Public author', _status: 'published' } })
  const id = created.json.doc.id as number
  await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: '公开中文', author: '公开署名', _status: 'published' } })
  await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { body: { author: 'Draft author' } })
  expect((await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { body: { text: '新中文', author: '新署名', _status: 'published' } })).status).toBe(200)
  const visitor = (await api('GET', `/quotes/${id}?locale=all&depth=0`, { signedIn: false })).json
  expect(visitor.author).toEqual({ en: 'Public author', zh: '新署名' })
  expect(visitor.text).toEqual({ en: 'Public English', zh: '新中文' })
})

it('goes back to the published version afterwards without losing the other language', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  for (let n = 0; n < 26; n += 1) await draft(id, 'en', `Draft ${n}`)
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  expect((await api('POST', `/quotes/${id}/discard-draft?locale=zh`)).status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('新的中文')
  expect(await draftText(id, 'en')).toBe('Public English')
  expect(await draftText(id, 'zh')).toBe('新的中文')
})

it('reports an error when the other language cannot be put back, instead of hiding it', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  const original = cms.db.updateOne.bind(cms.db)
  let calls = 0
  vi.spyOn(cms.db, 'updateOne').mockImplementation((args) => {
    calls += 1
    return calls === 1 ? original(args) : Promise.reject(new Error('locked'))
  })
  const result = await publishOnly(id, 'zh', '新的中文')
  vi.restoreAllMocks()
  expect(result.status).toBeGreaterThanOrEqual(500)
})
