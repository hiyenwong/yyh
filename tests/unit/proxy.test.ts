import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY } from '../../src/lib/site-footer'

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('PAYLOAD_SECRET', 'unit-test-secret-0123456789abcdef0123')
})
afterEach(() => {
  vi.doUnmock('../../src/i18n/public-locales')
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** The proxy calls its own /api/ready; the stub answers with this status (or fails the connection when 0). */
function stubCatalogue(status: number) {
  const probe = vi.fn(async () => {
    if (status === 0) throw new TypeError('fetch failed')
    return new Response(null, { status })
  })
  vi.stubGlobal('fetch', probe)
  return probe
}

async function load() {
  const { proxy } = await import('../../src/proxy')
  return (path: string, headers: HeadersInit = {}, method = 'GET') => proxy(new NextRequest(`https://archive.example.test${path}`, { headers, method }))
}

it('issues a distinct CSP nonce for each production document and leaves API and RSC responses unchanged', async () => {
  vi.stubEnv('APP_ENV', 'production')
  stubCatalogue(200)
  const visit = await load()
  const first = await visit('/en')
  const second = await visit('/en')
  const policy = first.headers.get('content-security-policy')
  expect(policy).toMatch(/script-src 'self' 'nonce-[a-zA-Z0-9+/=]+'/)
  expect(policy?.match(/script-src[^;]+/)?.[0]).not.toContain('unsafe-inline')
  expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy)
  expect(second.headers.get('content-security-policy')).not.toBe(policy)
  expect((await visit('/api/health')).headers.get('content-security-policy')).toBeNull()
  vi.stubEnv('APP_ENV', 'test')
  expect((await visit('/zh')).headers.get('content-security-policy')).toBeNull()
})

it('enforces separate production API and search quotas with a minute reset', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  stubCatalogue(200)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:10:10Z'))
  const visit = await load()
  const first = { 'x-real-ip': '192.0.2.10' }
  for (let request = 0; request < 30; request++) expect((await visit('/api/search', first)).status).toBe(200)
  const searchLimited = await visit('/zh/search', first)
  expect(searchLimited.status).toBe(429)
  expect(searchLimited.headers.get('retry-after')).toBe('50')
  expect(await searchLimited.json()).toEqual({ error: 'Too many requests' })
  for (let request = 30; request < 120; request++) expect((await visit('/api/timeline', first)).status).toBe(200)
  expect((await visit('/api/health', first)).status).toBe(429)
  expect((await visit('/api/health', { 'x-real-ip': '192.0.2.11' })).status).toBe(200)
  vi.advanceTimersByTime(50_000)
  expect((await visit('/api/search', first)).status).toBe(200)
})

it('answers pages with the server-rendered 500 document while the catalogue cannot be read', async () => {
  // This case is about the bilingual document; production cannot switch languages by environment, so the languages are set here.
  vi.doMock('../../src/i18n/public-locales', async (original) => ({ ...await original<object>(), publicLocales: ['en', 'zh'], isPublicLocale: () => true }))
  vi.stubEnv('APP_ENV', 'production')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const probe = stubCatalogue(503)
  const visit = await load()
  const response = await visit('/zh/works?genre=abstract&size=L&ref=forged&q=%22x', { 'x-forwarded-ref': 'forged' })
  const html = await response.text()
  expect(response.status).toBe(500)
  expect(response.headers.get('x-middleware-rewrite')).toBeNull()
  expect(response.headers.get('content-type')).toContain('text/html')
  expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect(html).toContain('<html lang="zh-Hans">')
  // The retry link keeps the whole query, and a reference the visitor supplied is never shown.
  expect(html).toContain('href="/zh/works?genre=abstract&amp;size=L&amp;ref=forged&amp;q=%22x"')
  expect(html).toMatch(/<span lang="zh-Hans">参考编号<\/span> \/ <span lang="en">Reference<\/span>: [0-9a-f]{8}</)
  expect(html).not.toContain('>forged<')
  // The probe carries the internal token and reaches the readiness route, not a public address.
  const [url, init] = probe.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toMatch(/\/api\/ready$/)
  expect((init.headers as Record<string, string>)['x-readiness-token']).toMatch(/^[0-9a-f]{64}$/)
  expect(await (await visit('/en', {}, 'HEAD')).text()).toBe('')
})

it('answers a 500 in English only while Chinese is not public, allowing only the lawful footer records', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  stubCatalogue(503)
  const visit = await load()
  for (const path of ['/en/works', '/zh/preview/home']) {
    const response = await visit(path)
    const html = await response.text()
    expect(response.status).toBe(500)
    expect(html).toContain('<html lang="en">')
    expect(html).toMatch(/<span lang="en">Reference<\/span>: [0-9a-f]{8}</)
    expect(html).toContain(ICP_RECORD.text)
    expect(html).toContain(GONGAN_RECORD.text)
    const withoutFooter = html
      .replaceAll(SITE_COPYRIGHT_ENTITY, '')
      .replaceAll(ICP_RECORD.text, '')
      .replaceAll(GONGAN_RECORD.text, '')
    expect(withoutFooter).not.toMatch(/\p{Script=Han}/u)
  }
})

it('gives up on a hung probe after three seconds', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers()
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  }))
  const visit = await load()
  const pending = visit('/en')
  await vi.advanceTimersByTimeAsync(2_900)
  let settled = false
  void pending.then(() => { settled = true })
  await vi.advanceTimersByTimeAsync(0)
  expect(settled).toBe(false)
  await vi.advanceTimersByTimeAsync(200)
  expect((await pending).status).toBe(500)
})

it('leaves API calls and writes alone, and recovers when the catalogue comes back', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers()
  const probe = stubCatalogue(0)
  const visit = await load()
  expect((await visit('/en')).status).toBe(500)
  expect((await visit('/api/search')).status).toBe(200)
  expect((await visit('/en/works', {}, 'POST')).status).toBe(200)
  stubCatalogue(200)
  vi.advanceTimersByTime(2_500)
  expect((await visit('/en')).status).toBe(200)
  expect(probe).toHaveBeenCalledTimes(1)
})

it('answers its own readiness probe without using the public API quota', async () => {
  vi.stubEnv('APP_ENV', 'production')
  stubCatalogue(200)
  const { readinessToken } = await import('../../src/lib/http/readiness')
  const visit = await load()
  for (let request = 0; request < 150; request++) {
    expect((await visit('/api/ready', { 'x-readiness-token': readinessToken() })).status).toBe(200)
  }
  expect((await visit('/api/ready')).status).toBe(200)
  expect((await visit('/api/health')).status).toBe(200)
})
