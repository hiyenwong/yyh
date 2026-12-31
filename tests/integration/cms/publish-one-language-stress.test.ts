// Stress regression for the stale latest-flag sweep (see src/lib/payload/publish-one-language.ts).
// "Publish only this language" writes the new published version and the snapshot of the draft it replaced
// within the same millisecond; Payload clears `latest` only on strictly older timestamps, so on a tie both
// rows stay latest and the next draft read returns the published row. The sweep must leave exactly one
// latest row — the newest snapshot. Before the fix this failed on a timestamp tie in a large share of runs.
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'latest-sweep@example.test', password: 'long-enough-password' }
  // Admin identity: this regression targets the latest-flag sweep, and an editor
  // without content assignments is read-only under the HIY-48 access rules.
  await cms.create({ collection: 'users', data: { ...account, role: 'admin' } })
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
const text = (language: Language, label: string) => language === 'en' ? `${label} English` : `${label}中文`
const publicText = async (id: number, language: Language): Promise<unknown> => {
  const { json, status } = await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&depth=0`, { signedIn: false })
  return status === 200 ? json.text ?? null : `HTTP ${status}`
}
const draftText = async (id: number, language: Language): Promise<unknown> =>
  (await api('GET', `/quotes/${id}?locale=${language}&fallback-locale=null&draft=true&depth=0`)).json.text ?? null
const saveDraft = (id: number, language: Language, value: string) => api('PATCH', `/quotes/${id}?locale=${language}&draft=true`, { body: { text: value } })
const publishOnly = (id: number, language: Language, value: string) =>
  api('PATCH', `/quotes/${id}?locale=${language}&publishSpecificLocale=${language}`, { body: { text: value, _status: 'published' } })
async function publishedQuote(en: string, zh: string): Promise<number> {
  const created = await api('POST', '/quotes?locale=en', { body: { text: en, _status: 'published' } })
  const id = created.json.doc.id as number
  expect((await api('PATCH', `/quotes/${id}?locale=zh`, { body: { text: zh, _status: 'published' } })).status).toBe(200)
  return id
}

type VersionRow = { id: number; latest?: boolean | null; snapshot?: boolean | null }
// Draft reads filter on `latest` alone: exactly one version row may carry it, and it must be the newest
// snapshot row (the true draft carrier), chosen by version id.
function expectSingleLatestSnapshot(rows: unknown[]) {
  const latest = (rows as VersionRow[]).filter((row) => row.latest === true)
  expect(latest.map((row) => row.id)).toHaveLength(1)
  const snapshots = (rows as VersionRow[]).filter((row) => row.snapshot === true)
  expect(latest[0].id).toBe(Math.max(...snapshots.map((row) => row.id)))
}
async function quoteVersions(id: number): Promise<unknown[]> {
  const { docs } = await cms.db.findVersions({ collection: 'quotes', limit: 200, pagination: false, where: { parent: { equals: id } } } as never)
  return docs
}

const ROUNDS = 15
it.each([['zh', 'en'], ['en', 'zh']] as const)('quotes: publishing only %s keeps the %s draft, round after round', async (language, kept) => {
  for (let round = 0; round < ROUNDS; round += 1) {
    const id = await publishedQuote(text('en', 'Public'), text('zh', 'Public'))
    // Every fifth round crosses the 50-version limit, so old published versions are trimmed while we publish.
    const drafts = round % 5 === 4 ? 55 : 3
    for (let n = 0; n < drafts; n += 1) expect((await saveDraft(id, kept, `${text(kept, 'Draft')} ${round}-${n}`)).status).toBe(200)
    const published = await publishOnly(id, language, `${text(language, 'New')} ${round}`)
    expect(published.status, JSON.stringify(published.json)).toBe(200)
    expect(await publicText(id, language)).toBe(`${text(language, 'New')} ${round}`)
    expect(await publicText(id, kept)).toBe(text(kept, 'Public'))
    expect(await draftText(id, kept)).toBe(`${text(kept, 'Draft')} ${round}-${drafts - 1}`)
    expectSingleLatestSnapshot(await quoteVersions(id))
  }
})

const homePublic = async (language: Language): Promise<unknown> =>
  (await api('GET', `/globals/homePage?locale=${language}&fallback-locale=null&depth=0`)).json.introduction ?? null
const homeDraftText = async (language: Language): Promise<unknown> =>
  (await api('GET', `/globals/homePage?locale=${language}&fallback-locale=null&draft=true&depth=0`)).json.introduction ?? null
const homeSaveDraft = (language: Language, value: string) => api('POST', `/globals/homePage?locale=${language}&draft=true`, { body: { introduction: value } })
const homePublishOnly = (language: Language, value: string) =>
  api('POST', `/globals/homePage?locale=${language}&publishSpecificLocale=${language}`, { body: { introduction: value, _status: 'published' } })
async function homeVersions(): Promise<unknown[]> {
  const { docs } = await cms.db.findGlobalVersions({ global: 'homePage', limit: 200, pagination: false } as never)
  return docs
}

it('home page: repeated single-language publications keep the other language draft', async () => {
  const publicValue: Record<Language, string> = { en: text('en', 'Public'), zh: text('zh', 'Public') }
  expect((await api('POST', '/globals/homePage?locale=en', { body: { introduction: publicValue.en, _status: 'published' } })).status).toBe(200)
  expect((await api('POST', '/globals/homePage?locale=zh', { body: { introduction: publicValue.zh, _status: 'published' } })).status).toBe(200)
  for (let round = 0; round < 10; round += 1) {
    const language: Language = round % 2 === 0 ? 'zh' : 'en'
    const kept = other(language)
    expect((await homeSaveDraft(kept, `${text(kept, 'Draft')} ${round}`)).status).toBe(200)
    publicValue[language] = `${text(language, 'New')} ${round}`
    const published = await homePublishOnly(language, publicValue[language])
    expect(published.status, JSON.stringify(published.json)).toBe(200)
    expect(await homePublic(language)).toBe(publicValue[language])
    expect(await homePublic(kept)).toBe(publicValue[kept])
    expect(await homeDraftText(kept)).toBe(`${text(kept, 'Draft')} ${round}`)
    expectSingleLatestSnapshot(await homeVersions())
  }
})
