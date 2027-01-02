import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { NextRequest, type NextResponse } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY, SITE_COPYRIGHT_PREFIX } from '../../src/lib/site-footer'

const ERROR_DOCUMENT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

const stripLawfulFooter = (html: string) => html
  .replaceAll(`${SITE_COPYRIGHT_PREFIX}<span lang="zh-Hans">${SITE_COPYRIGHT_ENTITY}</span>`, '')
  .replaceAll(ICP_RECORD.text, '')
  .replaceAll(GONGAN_RECORD.text, '')

const mainAndTitle = (html: string) => {
  const title = html.match(/<title>[\s\S]*?<\/title>/)?.[0] ?? ''
  const main = html.match(/<main>[\s\S]*?<\/main>/)?.[0] ?? ''
  return `${title}\n${main}`
}

function expectUnifiedFooter(html: string, basePath: string) {
  expect(html).toContain('data-site-footer')
  expect(html).toContain(`${SITE_COPYRIGHT_PREFIX}<span lang="zh-Hans">${SITE_COPYRIGHT_ENTITY}</span>`)
  expect(html).toContain(ICP_RECORD.text)
  expect(html).toContain(GONGAN_RECORD.text)
  expect(html).toContain(`src="${basePath}/beian-badge.png"`)
}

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

it('carries the locale-page location on the request for the header Suspense fallback', async () => {
  vi.stubEnv('APP_ENV', 'development')
  const visit = await load()
  const detail = await visit('/en/works/figure-study?genre=figure&sort=date-desc')
  expect(detail.headers.get('x-middleware-request-x-yyh-pathname')).toBe('/en/works/figure-study')
  expect(detail.headers.get('x-middleware-request-x-yyh-search')).toBe('genre=figure&sort=date-desc')
  const bare = await visit('/zh')
  expect(bare.headers.get('x-middleware-request-x-yyh-pathname')).toBe('/zh')
  expect(bare.headers.get('x-middleware-request-x-yyh-search')).toBe('')
  expect((await visit('/api/health')).headers.get('x-middleware-request-x-yyh-pathname')).toBeNull()
  vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh')
  const based = await visit('/yyh/zh/search?q=%E5%A2%A8&in=work')
  expect(based.headers.get('x-middleware-request-x-yyh-pathname')).toBe('/zh/search')
  expect(based.headers.get('x-middleware-request-x-yyh-search')).toBe('q=%E5%A2%A8&in=work')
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
  const searchLimited = await visit('/api/search', first)
  expect(searchLimited.status).toBe(429)
  expect(searchLimited.headers.get('retry-after')).toBe('50')
  expect(await searchLimited.json()).toEqual({ error: 'Too many requests' })
  for (let request = 31; request < 120; request++) expect((await visit('/api/timeline', first)).status).toBe(200)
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
  expect(response.headers.get('content-security-policy')).toBe(ERROR_DOCUMENT_CSP)
  expect(html).toContain('<html lang="zh-Hans">')
  expectUnifiedFooter(html, '')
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
  vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  stubCatalogue(503)
  const visit = await load()
  for (const path of ['/en/works', '/zh/preview/home']) {
    const response = await visit(path)
    const html = await response.text()
    expect(response.status).toBe(500)
    expect(response.headers.get('content-security-policy')).toBe(ERROR_DOCUMENT_CSP)
    expect(html).toContain('<html lang="en">')
    expect(html).toMatch(/<span lang="en">Reference<\/span>: [0-9a-f]{8}</)
    expectUnifiedFooter(html, '/yyh')
    expect(mainAndTitle(html)).not.toMatch(/\p{Script=Han}/u)
    expect(stripLawfulFooter(html)).not.toMatch(/\p{Script=Han}/u)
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

const searcher = { 'x-real-ip': '192.0.2.20' }

it('does not count search pages opened without a term, however often', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  stubCatalogue(200)
  const visit = await load()
  for (const path of ['/en/search', '/zh/search/', '/en/search?q=', '/en/search?page=2', '/zh/search?q=&q=']) {
    for (let request = 0; request < 40; request++) expect((await visit(path, searcher)).status).toBe(200)
  }
  // The quota is untouched: a full 30 searches with a term still pass.
  for (let request = 0; request < 30; request++) expect((await visit('/en/search?q=ink', searcher)).status).toBe(200)
  expect((await visit('/en/search?q=ink', searcher)).status).toBe(429)
})

it('answers the 31st search with a term with a bilingual 429 page when both languages are public', async () => {
  // Production cannot switch languages by environment, so the bilingual public list is set here.
  vi.doMock('../../src/i18n/public-locales', async (original) => ({ ...await original<object>(), publicLocales: ['en', 'zh'], isPublicLocale: () => true }))
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  stubCatalogue(200)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:10:10Z'))
  const visit = await load()
  for (let request = 0; request < 30; request++) expect((await visit('/zh/search?q=%E5%A2%A8', searcher)).status).toBe(200)
  const limited = await visit('/zh/search?q=%E5%A2%A8&page=2', searcher)
  const html = await limited.text()
  expect(limited.status).toBe(429)
  expect(limited.headers.get('retry-after')).toBe('50')
  expect(limited.headers.get('content-type')).toContain('text/html')
  expect(limited.headers.get('cache-control')).toContain('no-store')
  expect(limited.headers.get('x-robots-tag')).toBe('noindex')
  expect(limited.headers.get('content-security-policy')).toBe(ERROR_DOCUMENT_CSP)
  expect(html).toContain('<html lang="zh-Hans">')
  expectUnifiedFooter(html, '')
  expect(html.indexOf('搜索过于频繁')).toBeLessThan(html.indexOf('Too many searches'))
  expect(html).toContain('请等约一分钟后再试。')
  expect(html).toContain('Please wait about a minute, then try again.')
  expect(html).toContain('href="/zh/search?q=%E5%A2%A8&amp;page=2"')
  expect(html).toContain('>重试<')
  expect(html).toContain('>返回首页<')
  expect(html).not.toMatch(/class="reference"|<meta http-equiv="refresh"/)
  expect((await (await visit('/en/search?q=ink', searcher)).text())).toContain('<html lang="en">')
  expect(await (await visit('/en/search?q=ink', searcher, 'HEAD')).text()).toBe('')
  vi.advanceTimersByTime(50_000)
  expect((await visit('/zh/search?q=%E5%A2%A8', searcher)).status).toBe(200)
})

it('answers a 429 search limit in English only while Chinese is not public and respects siteBasePath', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh')
  stubCatalogue(200)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:10:10Z'))
  const visit = await load()
  for (let request = 0; request < 30; request++) expect((await visit('/en/search?q=ink', searcher)).status).toBe(200)
  for (const path of ['/en/search?q=ink&page=2', '/zh/search?q=ink']) {
    const limited = await visit(path, searcher)
    const html = await limited.text()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('50')
    expect(limited.headers.get('cache-control')).toContain('no-store')
    expect(limited.headers.get('x-robots-tag')).toBe('noindex')
    expect(limited.headers.get('content-security-policy')).toBe(ERROR_DOCUMENT_CSP)
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>Too many searches | Yu Youhan Archive</title>')
    expect(html).toContain('Please wait about a minute, then try again.')
    expect(html).toContain(`href="/yyh${path.replace('&', '&amp;')}"`)
    expect(html).toContain('href="/yyh/en"')
    expectUnifiedFooter(html, '/yyh')
    expect(mainAndTitle(html)).not.toMatch(/\p{Script=Han}/u)
    expect(stripLawfulFooter(html)).not.toMatch(/\p{Script=Han}/u)
    expect(html).not.toContain('href="/yyh/zh"')
    expect(html).not.toMatch(/class="reference"|<meta http-equiv="refresh"/)
  }
})

it('allows enabling rate limits in test mode only via TEST_RATE_LIMIT without triggering CSP or readiness probes', async () => {
  vi.stubEnv('APP_ENV', 'test')
  vi.stubEnv('TEST_RATE_LIMIT', 'true')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  const probe = stubCatalogue(503)
  const visit = await load()
  for (let request = 0; request < 30; request++) expect((await visit('/en/search?q=ink', searcher)).status).toBe(200)
  const limited = await visit('/en/search?q=ink', searcher)
  expect(limited.status).toBe(429)
  expect(limited.headers.get('content-type')).toContain('text/html')
  expect((await visit('/en/search', searcher)).headers.get('content-security-policy')).toBeNull()
  expect(probe).not.toHaveBeenCalled()

  vi.stubEnv('APP_ENV', 'development')
  expect((await visit('/en/search?q=ink', searcher)).status).toBe(200)
})

it('counts a search with a term even when the request claims to be a prefetch', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  stubCatalogue(200)
  const visit = await load()
  const prefetch = { ...searcher, 'next-router-prefetch': '1', purpose: 'prefetch', 'sec-purpose': 'prefetch', rsc: '1' }
  for (let request = 0; request < 30; request++) expect((await visit('/en/search?q=ink', prefetch)).status).toBe(200)
  expect((await visit('/en/search?q=ink', prefetch)).status).toBe(429)
  expect((await visit('/en/search?q=ink', searcher)).status).toBe(429)
})

it('keeps /api/search limited with a JSON 429, shared with search pages that carry a term', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  stubCatalogue(200)
  const visit = await load()
  for (let request = 0; request < 30; request++) expect((await visit('/api/search?q=ink', searcher)).status).toBe(200)
  const limited = await visit('/api/search?q=ink', searcher)
  expect(limited.status).toBe(429)
  expect(limited.headers.get('content-type')).toContain('application/json')
  expect(await limited.json()).toEqual({ error: 'Too many requests' })
  expect((await visit('/en/search?q=ink', searcher)).status).toBe(429)
  expect((await visit('/en/search', searcher)).status).toBe(200)
})

const forgedHeaders = { 'x-yyh-pathname': '/forged', 'X-YYH-Search': 'forged=1', 'x-yyh-future': 'forged', accept: 'text/html' }

/** The request headers the app receives after the proxy, following Next's header-override protocol. */
function appHeaders(sent: HeadersInit, response: NextResponse) {
  const override = response.headers.get('x-middleware-override-headers')
  if (override === null) return new Headers(sent)
  return new Headers(override.split(',').filter(Boolean).map((name): [string, string] => [name, response.headers.get(`x-middleware-request-${name}`) ?? '']))
}

// Outside the language pages and the API, every one of these still renders the locale layout or may do so.
const outside = ['/', '/missing', '/missing.rsc', '/fr', '/fr/missing', '/works', '/xx/works', '/EN/works', '/en-x', '/en.png', '/favicon.ico', '/_next/static/missing.js', '/admin']

it('runs the proxy on every path, so no request reaches the app unfiltered', async () => {
  const { config } = await import('../../src/proxy')
  for (const path of [...outside, '/en', '/zh/works', '/api/health']) {
    expect(unstable_doesMiddlewareMatch({ config, url: path }), path).toBe(true)
  }
})

it('removes every x-yyh-* header a client sends, on any path and in every mode', async () => {
  const modes = [{ APP_ENV: 'production' }, { APP_ENV: 'development' }, { APP_ENV: 'test', TEST_RATE_LIMIT: 'true' }]
  for (const mode of modes) {
    for (const [name, value] of Object.entries(mode)) vi.stubEnv(name, value)
    stubCatalogue(200)
    const visit = await load()
    for (const path of [...outside, '/en/works', '/zh', '/api/health']) {
      const seen = appHeaders(forgedHeaders, await visit(path, forgedHeaders))
      expect([...seen.values()].filter((value) => value.includes('forged')), `${mode.APP_ENV} ${path}`).toEqual([])
      expect(seen.get('accept')).toBe('text/html')
    }
    // Language pages still get their real location in place of the forged one.
    const page = appHeaders(forgedHeaders, await visit('/en/works?genre=figure', forgedHeaders))
    expect(page.get('x-yyh-pathname')).toBe('/en/works')
    expect(page.get('x-yyh-search')).toBe('genre=figure')
    vi.unstubAllEnvs()
    vi.stubEnv('PAYLOAD_SECRET', 'unit-test-secret-0123456789abcdef0123')
  }
})

it('does its page work on exactly the paths Next matches for the language pages and the API', async () => {
  vi.stubEnv('APP_ENV', 'production')
  stubCatalogue(200)
  const visit = await load()
  const pageScope = { matcher: ['/en/:path*', '/zh/:path*'] }
  const variants = ['', '/', '/works', '.rsc', '.json', '/works.rsc', '.png', '-x', 'x', '%2Fworks', '.segments/_tree.segment.rsc', '%3F', '%23', '.rsc%3F']
  const paths = [...outside, '/%65n/works', '/%7Ah', '/en/%zz', '/_next/data/build/en.json', ...['/en', '/zh', '/EN', '/fr'].flatMap((root) => variants.map((tail) => root + tail))]
  for (const path of paths) {
    // The running server matches the decoded spelling too (/%65n/works is /en/works); the testing helper only reads the raw one.
    const spellings = [path, path.includes('%zz') ? path : decodeURIComponent(path)]
    const expected = spellings.some((spelling) => unstable_doesMiddlewareMatch({ config: pageScope, url: `https://archive.example.test${spelling}` }))
    expect((await visit(path)).headers.has('content-security-policy'), path).toBe(expected)
  }
})
