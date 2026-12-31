import { expect, it, vi } from 'vitest'
import { createReadinessGuard } from '../../src/lib/http/readiness'
import { renderErrorDocument } from '../../src/lib/http/error-document'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY, SITE_COPYRIGHT_PREFIX } from '../../src/lib/site-footer'
import { bilingual } from './mode'
import { errorCopy } from '../../src/i18n/error-copy'

const page = { basePath: '', retryPath: '/zh/works', reference: 'abc123' }
const both = ['en', 'zh'] as const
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
  expect(html).toContain('.site-footer-gongan{gap:.25rem}')
}

it('renders a readable bilingual page with the requested language first and no script', () => {
  const html = renderErrorDocument({ ...page, locale: 'zh', languages: both })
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
  expectUnifiedFooter(html, '')
})

it('keeps the base path on every link and escapes what it prints', () => {
  const html = renderErrorDocument({ locale: 'en', basePath: '/yyh', retryPath: '/en/search?q="><b>', reference: '<x>', languages: both })
  expect(html).toContain('<html lang="en">')
  expect(html).toContain('href="/yyh/en"')
  expect(html).toContain('href="/yyh/zh"')
  expect(html).toContain('src="/yyh/beian-badge.png"')
  expect(html).toContain('href="/yyh/en/search?q=&quot;&gt;&lt;b&gt;"')
  expect(html).not.toContain('<b>')
  expect(html).toContain('&lt;x&gt;')
})

it('marks the language of each part of the reference line', () => {
  const html = renderErrorDocument({ ...page, locale: 'en', languages: both })
  expect(html).toContain('<span lang="en">Reference</span> / <span lang="zh-Hans">参考编号</span>: abc123')
})

it.runIf(!bilingual)('prints only the public languages by default, allowing only the lawful footer records', () => {
  for (const locale of ['en', 'zh'] as const) {
    const html = renderErrorDocument({ ...page, locale, retryPath: `/${locale}/works` })
    expect(html).toContain('<html lang="en">')
    expect(html).toContain(`<title>${errorCopy.en.title} | Yu Youhan Archive</title>`)
    expect(html).toContain('<span lang="en">Reference</span>: abc123')
    expect(html).toContain('href="/en"')
    expectUnifiedFooter(html, '')
    expect(mainAndTitle(html)).not.toMatch(/\p{Script=Han}/u)
    expect(stripLawfulFooter(html)).not.toMatch(/\p{Script=Han}/u)
    expect(html).not.toContain('href="/zh"')
  }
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

it('renders the search limit page in both languages without a reference', () => {
  const html = renderErrorDocument({ locale: 'en', basePath: '/yyh', retryPath: '/en/search?q=a&b', kind: 'rate-limit', languages: both })
  expect(html).toContain('<title>Too many searches | Yu Youhan Archive</title>')
  expect(html.indexOf('Too many searches')).toBeLessThan(html.indexOf('搜索过于频繁'))
  expect(html).toContain('Please wait about a minute, then try again.')
  expect(html).toContain('请等约一分钟后再试。')
  expect(html).toContain('href="/yyh/en/search?q=a&amp;b"')
  expect(html).toContain('href="/yyh/en"')
  expect(html).toContain('href="/yyh/zh"')
  expect(html).not.toContain('class="reference"')
  expect(html).not.toContain('<script')
  expectUnifiedFooter(html, '/yyh')
})

it.runIf(!bilingual)('renders the search limit page in English only by default, allowing only the lawful footer records', () => {
  for (const locale of ['en', 'zh'] as const) {
    const html = renderErrorDocument({ locale, basePath: '/yyh', retryPath: `/${locale}/search?q=ink`, kind: 'rate-limit' })
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>Too many searches | Yu Youhan Archive</title>')
    expect(html).toContain('Please wait about a minute, then try again.')
    expect(html).toContain(`href="/yyh/${locale}/search?q=ink"`)
    expect(html).toContain('href="/yyh/en"')
    expectUnifiedFooter(html, '/yyh')
    expect(mainAndTitle(html)).not.toMatch(/\p{Script=Han}/u)
    expect(stripLawfulFooter(html)).not.toMatch(/\p{Script=Han}/u)
    expect(html).not.toContain('href="/yyh/zh"')
    expect(html).not.toContain('class="reference"')
    expect(html).not.toContain('<script')
  }
})

it.runIf(bilingual)('renders the search limit page bilingually by default when both languages are public', () => {
  const html = renderErrorDocument({ locale: 'zh', basePath: '/yyh', retryPath: '/zh/search?q=%E5%A2%A8', kind: 'rate-limit' })
  expect(html).toContain('<html lang="zh-Hans">')
  expect(html).toContain('<title>搜索过于频繁 | 余友涵档案</title>')
  expect(html.indexOf('搜索过于频繁')).toBeLessThan(html.indexOf('Too many searches'))
  expect(html).toContain('href="/yyh/zh/search?q=%E5%A2%A8"')
  expect(html).toContain('href="/yyh/zh"')
  expect(html).toContain('href="/yyh/en"')
  expectUnifiedFooter(html, '/yyh')
  expect(html).not.toContain('class="reference"')
  expect(html).not.toContain('<script')
})
