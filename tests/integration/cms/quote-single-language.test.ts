import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLocalReq, type Payload } from 'payload'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'one-language@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor', assignedCollections: [...manageableKeys] } })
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

// The published versions of one quote, newest first, with both languages of each text.
async function publishedVersions(id: number): Promise<{ id: number; version: { text?: Record<string, string | null>; author?: Record<string, string | null> } }[]> {
  const { json } = await api('GET', `/quotes/versions?locale=all&depth=0&sort=-updatedAt&limit=50&where[parent][equals]=${id}&where[version._status][equals]=published`)
  return json.docs.filter((doc: { snapshot?: boolean }) => doc.snapshot !== true)
}

it.each([
  ['after 26 drafts of the other language', async (id: number) => { for (let n = 0; n < 26; n += 1) await draft(id, 'en', `Draft ${n}`) }],
  ['with a draft of the other language', async (id: number) => { await draft(id, 'en', 'Draft one') }],
] as const)('%s, the new published version holds the public other language, so restoring it and publishing keeps it', async (_name, prepare) => {
  const id = await publishedQuote('Public English', '公开中文')
  await prepare(id)
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  const [latest] = await publishedVersions(id)
  expect(latest.version.text).toEqual({ en: 'Public English', zh: '新的中文' })
  expect((await api('POST', `/quotes/versions/${latest.id}`)).status).toBe(200)
  expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: '新的中文', _status: 'published' } })).status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('新的中文')
})

it('after a take-down, the new published version carries no old text of the other language', async () => {
  const id = await publishedQuote('Old English', '旧中文')
  expect((await api('PATCH', `/quotes/${id}?locale=en`, { body: { _status: 'draft' } })).status).toBe(200)
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  const [latest] = await publishedVersions(id)
  expect(latest.version.text?.en ?? null).toBeNull()
  expect(latest.version.text?.zh).toBe('新的中文')
})

it('keeps the other language in the new published version for the author too, and leaves drafts as they were', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await draft(id, 'en', 'Draft English')
  const before = (await api('GET', `/quotes/versions?locale=all&depth=0&limit=50&where[parent][equals]=${id}&where[version._status][equals]=draft`)).json.docs
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  const after = (await api('GET', `/quotes/versions?locale=all&depth=0&limit=50&where[parent][equals]=${id}&where[version._status][equals]=draft`)).json.docs
  // The text of the draft versions that were there is untouched; Payload adds its own snapshot of the draft.
  const kept = after.filter((doc: { id: number }) => before.some((old: { id: number }) => old.id === doc.id))
  expect(kept.map((doc: { version: unknown }) => doc.version)).toEqual(before.map((doc: { version: unknown }) => doc.version))
  expect(await draftText(id, 'en')).toBe('Draft English')
})

it('does not carry the text of one quote into the next save on the same request', async () => {
  const first = await publishedQuote('First English', '第一中文')
  const second = await publishedQuote('Second English', '第二中文')
  await draft(first, 'en', 'First draft')
  await draft(second, 'en', 'Second draft')
  const req = await createLocalReq({}, cms)
  req.user = (await cms.find({ collection: 'users', where: { email: { equals: 'one-language@example.test' } }, limit: 1 })).docs[0] as never
  req.context = {}
  await cms.update({ collection: 'quotes', id: first, locale: 'zh', data: { text: '新的第一', _status: 'published' }, publishSpecificLocale: 'zh', req })
  expect(req.context.publicBefore).toBeUndefined()
  await cms.update({ collection: 'quotes', id: second, locale: 'zh', data: { text: '新的第二' }, draft: true, req })
  expect(await publicText(second, 'en')).toBe('Second English')
  expect(await publicText(second, 'zh')).toBe('第二中文')
  expect(await publicText(first, 'en')).toBe('First English')
})

it('answers a record ID that is not a number as before, with a 400 and no database read', async () => {
  const spy = vi.spyOn(cms.db, 'findOne')
  const result = await api('PATCH', '/quotes/abc?locale=zh&publishSpecificLocale=zh', { body: { text: '中文', _status: 'published' } })
  const reads = spy.mock.calls.filter(([args]) => (args as { locale?: string }).locale === 'all').length
  vi.restoreAllMocks()
  expect(result.status).toBe(400)
  expect(reads).toBe(0)
})

it('does not read the public record for a request with no signed-in user', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  const spy = vi.spyOn(cms.db, 'findOne')
  const result = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { body: { text: '中文', _status: 'published' }, signedIn: false })
  const reads = spy.mock.calls.filter(([args]) => (args as { locale?: string }).locale === 'all').length
  vi.restoreAllMocks()
  expect([401, 403]).toContain(result.status)
  expect(reads).toBe(0)
})

it('puts the public quote back when the correction fails twice, and a second publication then comes out right', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await draft(id, 'en', 'Draft English')
  const original = cms.db.updateOne.bind(cms.db)
  let calls = 0
  vi.spyOn(cms.db, 'updateOne').mockImplementation((args) => {
    calls += 1
    // 1: Payload's own save. 2 and 3: the correction and its retry. 4: putting the record back.
    return calls === 2 || calls === 3 ? Promise.reject(new Error('locked')) : original(args)
  })
  const failed = await publishOnly(id, 'zh', '新的中文')
  vi.restoreAllMocks()
  expect(failed.status).toBeGreaterThanOrEqual(500)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('公开中文')
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('新的中文')
})

it('retries the correction once, so one failed write does not fail the publication', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  const original = cms.db.updateOne.bind(cms.db)
  let calls = 0
  vi.spyOn(cms.db, 'updateOne').mockImplementation((args) => {
    calls += 1
    return calls === 2 ? Promise.reject(new Error('locked')) : original(args)
  })
  const result = await publishOnly(id, 'zh', '新的中文')
  vi.restoreAllMocks()
  expect(result.status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
})

// Fails the read of the public record that comes right after Payload's own save, as many times as asked.
function failReadAfterSave(times: number): void {
  const read = cms.db.findOne.bind(cms.db)
  const save = cms.db.updateOne.bind(cms.db)
  let saved = false
  let failures = 0
  vi.spyOn(cms.db, 'updateOne').mockImplementation((args) => { saved = true; return save(args) })
  vi.spyOn(cms.db, 'findOne').mockImplementation((args) => {
    if (saved && failures < times) { failures += 1; return Promise.reject(new Error('read failed')) }
    return read(args)
  })
}

it('retries a failed read after the save, and the publication succeeds with the other language as it was', async () => {
  const id = await publishedQuote('Public English', '公开中文')
  await draft(id, 'en', 'Draft English')
  failReadAfterSave(1)
  const result = await publishOnly(id, 'zh', '新的中文')
  vi.restoreAllMocks()
  expect(result.status, JSON.stringify(result.json)).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('新的中文')
})

it('puts the whole public record back when the read fails twice, and reports the error', async () => {
  const created = await api('POST', '/quotes?locale=en', { body: { text: 'Public English', author: 'Author', sourceUrl: 'https://example.test/source', _status: 'published' } })
  const id = created.json.doc.id as number
  await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: '公开中文', author: '署名', _status: 'published' } })
  await draft(id, 'en', 'Draft English')
  const before = await cms.db.findOne({ collection: 'quotes', locale: 'all', where: { id: { equals: id } } }) as Record<string, unknown>
  failReadAfterSave(2)
  const result = await publishOnly(id, 'zh', '新的中文')
  vi.restoreAllMocks()
  expect(result.status).toBeGreaterThanOrEqual(500)
  const after = await cms.db.findOne({ collection: 'quotes', locale: 'all', where: { id: { equals: id } } }) as Record<string, unknown>
  expect(after).toEqual(before)
  expect(await publicText(id, 'en')).toBe('Public English')
  expect(await publicText(id, 'zh')).toBe('公开中文')
  expect(after.sourceUrl).toBe('https://example.test/source')
  expect((await publishOnly(id, 'zh', '新的中文')).status).toBe(200)
  expect(await publicText(id, 'en')).toBe('Public English')
})

describe('publishing only one language needs text that becomes public', () => {
  it('refuses "only Chinese" for a quote that has only an English draft and no Chinese text', async () => {
    const created = await api('POST', '/quotes?locale=en&draft=true', { body: { text: 'Only English draft' } })
    const id = created.json.doc.id as number
    const result = await publishOnly(id, 'zh', '')
    expect(result.status).toBe(400)
    expect(JSON.stringify(result.json)).toContain('Enter the quote in at least one language before publishing.')
    expect(await publicText(id, 'zh')).toBe('HTTP 404')
  })

  it('accepts it when the other language is already public, with no new text in this one', async () => {
    const id = await publishedQuote('Public English', '公开中文')
    const result = await publishOnly(id, 'zh', '')
    expect(result.status).toBe(200)
    expect(await publicText(id, 'en')).toBe('Public English')
  })

  it('accepts it when text is entered for the language published', async () => {
    const created = await api('POST', '/quotes?locale=en&draft=true', { body: { text: 'Only English draft' } })
    const id = created.json.doc.id as number
    expect((await publishOnly(id, 'zh', '中文')).status).toBe(200)
    expect(await publicText(id, 'zh')).toBe('中文')
  })
})
