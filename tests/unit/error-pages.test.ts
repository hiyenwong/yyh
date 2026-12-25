import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { errorCopy } from '../../src/i18n/error-copy'

const params = vi.hoisted(() => ({ locale: 'en' as string | undefined }))
vi.mock('next/navigation', () => ({ useParams: () => params }))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: string }) => createElement('a', { href }, children),
}))

import LocaleError from '../../src/app/(frontend)/[locale]/error'
import GlobalError from '../../src/app/global-error'

const retry = () => {}
beforeEach(() => { params.locale = 'en' })

it('says the same thing in English and Chinese', () => {
  expect(Object.keys(errorCopy.zh)).toEqual(Object.keys(errorCopy.en))
  for (const locale of ['en', 'zh'] as const) {
    for (const text of Object.values(errorCopy[locale])) expect(text.trim()).not.toBe('')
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

it('shows both languages with its own document when the layout fails', () => {
  const html = renderToStaticMarkup(createElement(GlobalError, { error: new Error('x'), retry }))
  expect(html).toContain('<html lang="en">')
  for (const locale of ['en', 'zh'] as const) {
    expect(html).toContain(errorCopy[locale].title)
    expect(html).toContain(errorCopy[locale].body)
    expect(html).toContain(`href="/${locale}"`)
  }
  expect(html).toContain('lang="zh-Hans"')
})
