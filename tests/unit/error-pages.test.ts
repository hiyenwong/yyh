import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { errorCopy, rateLimitCopy } from '../../src/i18n/error-copy'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY } from '../../src/lib/site-footer'

const params = vi.hoisted(() => ({ locale: 'en' as string | undefined }))
vi.mock('next/navigation', () => ({ useParams: () => params }))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: string }) => createElement('a', { href }, children),
}))

import LocaleError from '../../src/app/(frontend)/[locale]/error'
// global-error reads the public languages when it loads, so each case loads it with its own setting.
async function globalError(languages?: string) {
  vi.resetModules()
  if (languages) vi.stubEnv('SITE_PUBLIC_LOCALES', languages)
  return (await import('../../src/app/global-error')).default
}

const retry = () => {}
beforeEach(() => { params.locale = 'en' })
afterEach(() => { vi.unstubAllEnvs() })

it('says the same thing in English and Chinese', () => {
  for (const copy of [errorCopy, rateLimitCopy]) {
    expect(Object.keys(copy.zh)).toEqual(Object.keys(copy.en))
    for (const locale of ['en', 'zh'] as const) {
      for (const text of Object.values(copy[locale])) expect(text.trim()).not.toBe('')
    }
  }
})

it.each([['en', 'Something went wrong', 'Try again', '/en'], ['zh', '出了点问题', '重试', '/zh']] as const)(
  'renders the %s error page inside the locale layout',
  (locale, title, button, home) => {
    params.locale = locale
    const html = renderToStaticMarkup(createElement(LocaleError, { error: Object.assign(new Error('x'), { digest: 'abc123' }), retry }))
    expect(html).toContain(`<h1 id="error-heading">${title}</h1>`)
    expect(html).toContain(`>${button}</button>`)
    expect(html).toContain(`href="${home}"`)
    expect(html).toContain('abc123')
    expect(html).not.toContain('Error: x')
  },
)

it('falls back to English for an unknown locale', () => {
  params.locale = undefined
  expect(renderToStaticMarkup(createElement(LocaleError, { error: new Error('x'), retry }))).toContain(errorCopy.en.title)
})

it('shows only English, with the English reference label and lawful footer, when the layout fails and Chinese is not public', async () => {
  const GlobalError = await globalError()
  const html = renderToStaticMarkup(createElement(GlobalError, { error: Object.assign(new Error('x'), { digest: 'abc123' }), retry }))
  expect(html).toContain('<html lang="en">')
  expect(html).toContain(errorCopy.en.title)
  expect(html).toContain('>Reference: abc123<')
  expect(html).toContain('href="/en"')
  expect(html).toContain(ICP_RECORD.text)
  expect(html).toContain(GONGAN_RECORD.text)
  const withoutFooter = html
    .replaceAll(SITE_COPYRIGHT_ENTITY, '')
    .replaceAll(ICP_RECORD.text, '')
    .replaceAll(GONGAN_RECORD.text, '')
  expect(withoutFooter).not.toMatch(/\p{Script=Han}/u)
  expect(html).not.toContain('/zh')
})

it('shows both languages with its own document when the layout fails and both are public', async () => {
  const GlobalError = await globalError('en,zh')
  const html = renderToStaticMarkup(createElement(GlobalError, { error: new Error('x'), retry }))
  expect(html).toContain('<html lang="en">')
  for (const locale of ['en', 'zh'] as const) {
    expect(html).toContain(errorCopy[locale].title)
    expect(html).toContain(errorCopy[locale].body)
    expect(html).toContain(`href="/${locale}"`)
  }
  expect(html).toContain('lang="zh-Hans"')
})
