import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HomeView } from '../../src/app/(frontend)/[locale]/HomeView'
import { portraitWork } from '../../src/lib/content/home'
import type { Archive, ArchiveEntry } from '../../src/lib/content/types'

const work = (slug: string, displayOrder?: number, extra: Partial<ArchiveEntry> = {}): ArchiveEntry => ({
  type: 'artwork', slug, title: `Title ${slug}`, date: '', displayOrder, genre: ['figure'], images: [], ...extra,
})
const four = [work('a', 5), work('b', 6), work('c', 7), work('d', 13)]
const placeholder = work('details-pending-portrait-5', 17, {
  images: [{ url: '/api/media/file/p.webp', alt: 'Details pending', width: 960, height: 960, caption: 'Awaiting the studio archive' }],
})

describe('portraitWork: the 5th published figure work by display order', () => {
  it('orders by display order, not by input order', () => {
    expect(portraitWork([placeholder, ...[...four].reverse()])?.slug).toBe(placeholder.slug)
  })

  it('returns nothing with fewer than 5 figure works', () => {
    expect(portraitWork(four)).toBeUndefined()
  })

  it('ignores other genres and other kinds of entry', () => {
    const others = [work('abstract', 0, { genre: ['abstract'] }), { ...work('show', 1), type: 'exhibition' as const }]
    expect(portraitWork([...others, ...four])).toBeUndefined()
  })

  it('puts works without a display order last, the earliest added first', () => {
    // A work added later does not take the portrait over, whatever its address is.
    const earlier = work('zz', undefined, { addedAt: '2027-01-01T00:00:00.000Z' })
    const later = work('aa', undefined, { addedAt: '2027-02-01T00:00:00.000Z' })
    expect(portraitWork([later, earlier, ...four])?.slug).toBe('zz')
    expect(portraitWork([work('zz'), work('yy'), ...four])?.slug).toBe('yy')
    expect(portraitWork([work('aa'), ...four, work('zero', 0)])?.slug).toBe('d')
  })
})

const archive: Archive = {
  entries: [], terms: { genre: [{ name: 'Figure', slug: 'figure' }], medium: [], support: [] },
}
const html = (data: Partial<Archive>) => renderToStaticMarkup(createElement(HomeView, { archive: { ...archive, ...data }, locale: 'en' }))
const portraitTile = (page: string) => page.match(/<a[^>]*grid-area:portrait[^>]*>.*?<\/a>/)?.[0] ?? ''
const links = (page: string, slug: string) => page.split(`href="/en/works/${slug}"`).length - 1

describe('home portrait slot', () => {
  it('shows the 5th figure work with its caption, linking to the work', () => {
    const page = html({ entries: [placeholder, ...four], featured: 'a' })
    expect(portraitTile(page)).toContain('href="/en/works/details-pending-portrait-5"')
    expect(portraitTile(page)).toContain('Title details-pending-portrait-5')
    expect(portraitTile(page)).toContain('Awaiting the studio archive')
  })

  it('prefers the facts of the work over the image caption once they are filled in', () => {
    const real = { ...placeholder, dimensions: '90 × 90 cm' }
    const tile = portraitTile(html({ entries: [real, ...four] }))
    expect(tile).toContain('90 × 90 cm')
    expect(tile).not.toContain('Awaiting the studio archive')
  })

  it('shows a neutral box, without a link, with fewer than 5 figure works', () => {
    const page = html({ entries: four })
    expect(page).toContain('data-portrait-empty')
    expect(portraitTile(page)).toBe('')
  })

  it('does not repeat the portrait among the automatic figure works or at the top', () => {
    // Newest first, as the works arrive from the database.
    const page = html({ entries: [placeholder, ...four] })
    expect(links(page, placeholder.slug)).toBe(1)
    expect(links(page, 'd')).toBe(1)
  })

  it('shows the portrait work once even when an editor also selected it', () => {
    const page = html({ entries: [placeholder, ...four], featured: 'a', homeWorks: { figure: ['b', placeholder.slug], abstract: [], landscape: [], other: [] } })
    expect(links(page, 'b')).toBe(1)
    expect(links(page, placeholder.slug)).toBe(1)
  })
})
