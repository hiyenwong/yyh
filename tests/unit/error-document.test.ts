import { expect, it, vi } from 'vitest'
import { GET } from '../../src/app/(frontend)/error-document/route'
import { createReadinessGuard } from '../../src/lib/http/readiness'
import { renderErrorDocument } from '../../src/lib/http/error-document'
import { errorCopy } from '../../src/i18n/error-copy'

const page = { basePath: '', retryPath: '/zh/works', reference: 'abc123' }

it('renders a readable bilingual page with the requested language first and no script', () => {
  const html = renderErrorDocument({ ...page, locale: 'zh' })
  expect(html).toContain('<html lang="zh-Hans">')
  expect(html).toContain(`<title>${errorCopy.zh.title} | 余友涵档案</title>`)
  expect(html.indexOf(errorCopy.zh.title)).toBeLessThan(html.indexOf(errorCopy.en.title))
  expect(html).toContain('<section lang="en"')
  for (const language of ['en', 'zh'] as const) {
    expect(html).toContain(errorCopy[language].body)
    expect(html).toContain(`href="/${language}"`)
  }
  expect(html).toContain('href="/zh/works"')
  expect(html).toContain('abc123')
  expect(html).toContain('noindex')
  expect(html).not.toContain('<script')
})

it('keeps the base path on every link and escapes what it prints', () => {
  const html = renderErrorDocument({ locale: 'en', basePath: '/yyh', retryPath: '/en/search?q="><b>', reference: '<x>' })
  expect(html).toContain('<html lang="en">')
  expect(html).toContain('href="/yyh/en"')
  expect(html).toContain('href="/yyh/zh"')
  expect(html).toContain('href="/yyh/en/search?q=&quot;&gt;&lt;b&gt;"')
  expect(html).not.toContain('<b>')
  expect(html).toContain('&lt;x&gt;')
})

it('serves the document with status 500 and refuses retry targets outside the site', async () => {
  const response = GET(new Request('https://archive.example.test/error-document?locale=zh&path=//evil.example&ref=zz-12ab'))
  expect(response.status).toBe(500)
  expect(response.headers.get('content-type')).toContain('text/html')
  expect(response.headers.get('cache-control')).toContain('no-store')
  const html = await response.text()
  expect(html).toContain('lang="zh-Hans"')
  expect(html).not.toContain('evil.example')
  expect(html).toContain('12ab')
})

it('probes once per interval, shares a running probe and remembers failures briefly', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let clock = 0
  const guard = createReadinessGuard({ okMs: 5_000, failMs: 2_000, now: () => clock, makeReference: () => 'ref1' })
  const probe = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('no table')).mockResolvedValue(undefined)
  const [first, second] = await Promise.all([guard.check(probe), guard.check(probe)])
  expect(first).toEqual({ ok: false, reference: 'ref1' })
  expect(second).toEqual(first)
  expect(probe).toHaveBeenCalledTimes(1)
  clock = 1_999
  expect(await guard.check(probe)).toEqual(first)
  clock = 2_000
  expect(await guard.check(probe)).toEqual({ ok: true })
  clock = 6_999
  await guard.check(probe)
  expect(probe).toHaveBeenCalledTimes(2)
  clock = 7_000
  await guard.check(probe)
  expect(probe).toHaveBeenCalledTimes(3)
})
