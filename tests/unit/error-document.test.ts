import { expect, it, vi } from 'vitest'
import { createReadinessGuard } from '../../src/lib/http/readiness'
import { renderErrorDocument } from '../../src/lib/http/error-document'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY } from '../../src/lib/site-footer'
import { bilingual } from './mode'
import { errorCopy } from '../../src/i18n/error-copy'

const page = { basePath: '', retryPath: '/zh/works', reference: 'abc123' }
const both = ['en', 'zh'] as const
const stripLawfulFooter = (html: string) => html
  .replaceAll(SITE_COPYRIGHT_ENTITY, '')
  .replaceAll(ICP_RECORD.text, '')
  .replaceAll(GONGAN_RECORD.text, '')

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
    expect(html).toContain(ICP_RECORD.text)
    expect(html).toContain(GONGAN_RECORD.text)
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
