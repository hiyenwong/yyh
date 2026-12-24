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
const html = (data: Partial<Archive>) => renderToStaticMarkup(createElement(HomeView, { archive: { ...archive, ...data }, locale: 'en' }))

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
