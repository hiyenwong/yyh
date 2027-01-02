import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { HomeView } from '../../src/app/(frontend)/[locale]/HomeView'
import type { Archive, ArchiveEntry } from '../../src/lib/content/types'

const entry = (type: ArchiveEntry['type'], slug: string): ArchiveEntry => ({
  type, slug, title: `Title ${slug}`, date: '1990-01-01', images: [], genre: ['figure'],
})
const archive: Archive = {
  entries: [entry('artwork', 'first-work'), entry('artwork', 'other-work'), entry('exhibition', 'other-show')],
  terms: { genre: [{ name: 'Figure', slug: 'figure' }], medium: [], support: [] },
}
const html = (data: Partial<Archive>, locale: 'en' | 'zh' = 'en') =>
  renderToStaticMarkup(createElement(HomeView, { archive: { ...archive, ...data }, locale }))

it('shows published content when the editor selected nothing', () => {
  const page = html({})
  expect(page).toContain('Title other-work')
  expect(page).toContain('Title other-show')
})

it('does not replace selections that are not published in this language', () => {
  const page = html({ homeWorks: { figure: [], abstract: [], landscape: [], other: [] }, featuredExhibitions: [] })
  // The featured work at the top still falls back to the first published one.
  expect(page).not.toContain('Title other-work')
  expect(page).not.toContain('Title other-show')
})

it('shows the first published about quote with its author on the home page', () => {
  const signed = html({ aboutQuotes: [{ key: 'q1', text: 'A sorrowful soul’s longing for beauty, this is my painting.', author: 'Yu Youhan' }] })
  expect(signed).toContain('A sorrowful soul’s longing for beauty, this is my painting.')
  // heroQuote, heroReprise and mosaicQuote read the first published about quote (literatureQuote too when featured quotes exist).
  expect(signed.match(/<cite>Yu Youhan<\/cite>/g)?.length).toBe(3)
  const unsigned = html({ aboutQuotes: [{ key: 'q2', text: 'An unsigned quote' }] })
  expect(unsigned).toContain('An unsigned quote')
  expect(unsigned).not.toContain('<cite>')
  expect(html({})).not.toContain('heroQuote')
})

it('hides Email and WeChat when blank and renders them with English labels in both locales when configured', () => {
  const logo = { url: '/api/prototype-image/studio-logo', alt: 'Yu Youhan Studio', width: 310, height: 87 }
  const blank = html({ studioLogo: logo })
  expect(blank).toContain('data-home-section="studio"')
  expect(blank).not.toContain('mailto:')
  expect(blank).not.toContain('>Email<')
  expect(blank).not.toContain('>WeChat<')

  const qr = { url: '/api/media/file/qr.png', alt: 'WeChat QR', width: 240, height: 240 }
  for (const locale of ['en', 'zh'] as const) {
    const filled = html({ studioLogo: logo, studioEmail: 'studio@example.test', studioWechatId: 'yyh_studio', studioWechatQr: qr }, locale)
    expect(filled).toContain('href="mailto:studio@example.test"')
    expect(filled).toContain('>Email<')
    expect(filled).toContain('>WeChat<')
    expect(filled).toContain('yyh_studio')
    expect(filled).not.toContain('联系工作室')
    expect(filled).not.toContain('Contact the studio')
  }
})
