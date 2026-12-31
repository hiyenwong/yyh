import { describe, expect, it } from 'vitest'
import { prototypeArchive } from '../../src/lib/content/prototype'
import type { ArchiveEntry } from '../../src/lib/content/types'
import {
  collectPublishedRelationSlugs,
  compareRelatedEntries,
  extractFourDigitYear,
  formatRelatedExhibitionLabel,
  formatRelatedPublicationLabel,
  relatedLinksForWork,
} from '../../src/lib/content/work-relations'

describe('DC-008 year extraction and label formatting', () => {
  it('extracts valid 4-digit years and rejects missing or malformed dates', () => {
    expect(extractFourDigitYear('2026-03-20')).toBe('2026')
    expect(extractFourDigitYear('2025-03-14T00:00:00.000Z')).toBe('2025')
    expect(extractFourDigitYear('1989')).toBe('1989')
    expect(extractFourDigitYear(' 1993-07 ')).toBe('1993')
    expect(extractFourDigitYear('')).toBeUndefined()
    expect(extractFourDigitYear('   ')).toBeUndefined()
    expect(extractFourDigitYear(null)).toBeUndefined()
    expect(extractFourDigitYear(undefined)).toBeUndefined()
    expect(extractFourDigitYear('0000-01-01')).toBeUndefined()
    expect(extractFourDigitYear('99')).toBeUndefined()
    expect(extractFourDigitYear('TBD')).toBeUndefined()
  })

  it('joins only non-empty exhibition fields with locale-specific separators and no orphan commas', () => {
    expect(formatRelatedExhibitionLabel({
      title: 'Oriental Origins & Evolution',
      venue: 'Shenzhen International Museum of Art',
      city: 'Shenzhen',
      country: 'China',
      date: '2026-03-20',
    }, 'en')).toBe('Oriental Origins & Evolution, Shenzhen International Museum of Art, Shenzhen, China, 2026')

    expect(formatRelatedExhibitionLabel({
      title: '东方源流与演进',
      venue: '深圳国际美术馆',
      city: '深圳',
      country: '中国',
      date: '2026-03-20',
    }, 'zh')).toBe('东方源流与演进，深圳国际美术馆，深圳，中国，2026')

    // Missing venue, country, and whitespace-only city leave no leading, trailing, or double commas.
    expect(formatRelatedExhibitionLabel({
      title: '  Minimal Show  ',
      venue: '',
      city: '   ',
      country: undefined,
      date: '2024-10-18',
    }, 'en')).toBe('Minimal Show, 2024')

    expect(formatRelatedExhibitionLabel({
      title: '无年份展览',
      venue: '上海美术馆',
      city: undefined,
      country: '',
      date: '',
    }, 'zh')).toBe('无年份展览，上海美术馆')
  })

  it('joins only non-empty publication fields with locale-specific separators', () => {
    expect(formatRelatedPublicationLabel({
      title: 'Yu Youhan Paintings, Supplement I',
      publisher: "Shanghai People's Fine Arts Publishing House",
      publicationPlace: 'Shanghai',
      date: '2026-06-01',
    }, 'en')).toBe("Yu Youhan Paintings, Supplement I, Shanghai People's Fine Arts Publishing House, Shanghai, 2026")

    expect(formatRelatedPublicationLabel({
      title: '余友涵画集·补编一',
      publisher: '上海人民美术出版社',
      publicationPlace: '上海',
      date: '2026-06-01',
    }, 'zh')).toBe('余友涵画集·补编一，上海人民美术出版社，上海，2026')

    expect(formatRelatedPublicationLabel({
      title: 'Undated Monograph',
      publisher: '',
      publicationPlace: '  Beijing  ',
      date: '',
    }, 'en')).toBe('Undated Monograph, Beijing')
  })
})

describe('DC-008 sorting', () => {
  it('sorts by 4-digit year descending, places undated last, then compares title and slug', () => {
    const items = [
      { title: 'Alpha', date: '', slug: 'undated-a' },
      { title: 'Beta', date: '2024-01-01', slug: 'beta-2' },
      { title: 'Beta', date: '2024-11-30', slug: 'beta-1' },
      { title: 'Alpha', date: '2024-05-01', slug: 'alpha-2024' },
      { title: 'Gamma', date: '2026-03-20', slug: 'gamma-2026' },
      { title: 'Zeta', date: '', slug: 'undated-z' },
    ]
    const sorted = [...items].sort((a, b) => compareRelatedEntries(a, b, 'en'))
    expect(sorted.map((item) => item.slug)).toEqual([
      'gamma-2026',
      'alpha-2024',
      'beta-1',
      'beta-2',
      'undated-a',
      'undated-z',
    ])
  })
})

describe('forward-compatible relation union and draft filtering', () => {
  it('unions optional forward relations with reverse relations, filters drafts, and deduplicates by id and slug', () => {
    const publishedTargets = [
      { id: 10, slug: 'pub-a', _status: 'published' },
      { id: 20, slug: 'pub-b', _status: 'published' },
      { id: 30, slug: 'draft-c', _status: 'draft' },
      { id: 40, slug: 'pub-b', _status: 'published' }, // duplicate slug guard
    ]
    const forwardRefs = [
      10,
      { id: 10, _status: 'published', slug: 'pub-a' }, // duplicate id
      { id: 30, _status: 'draft', slug: 'draft-c' }, // draft object
      30, // draft numeric id
      999, // unpublished in current locale or missing
    ]
    const reverseTargets = [
      { id: 20, slug: 'pub-b', _status: 'published', refs: [1, { id: 2 }] },
      { id: 10, slug: 'pub-a', _status: 'published', refs: [{ id: 1 }] }, // overlaps forward
      { id: 30, slug: 'draft-c', _status: 'draft', refs: [1] }, // draft reverse link
      { id: 40, slug: 'pub-b', _status: 'published', refs: [1] }, // duplicate slug
    ]

    expect(collectPublishedRelationSlugs(publishedTargets, forwardRefs, reverseTargets, 1))
      .toEqual(['pub-a', 'pub-b'])

    // Backward-compatible when forwardRefs is undefined (before backend schema PR merges).
    expect(collectPublishedRelationSlugs(publishedTargets, undefined, reverseTargets, 1))
      .toEqual(['pub-b', 'pub-a'])

    // Empty when neither side references the owner.
    expect(collectPublishedRelationSlugs(publishedTargets, [], reverseTargets, 999))
      .toEqual([])
  })

  it('merges work-side forward slugs and reverse entry.related slugs without duplicates and hides missing targets', () => {
    const work: ArchiveEntry = {
      type: 'artwork',
      slug: 'w-1',
      title: 'Work 1',
      date: '1989',
      images: [],
      relatedExhibitions: ['ex-forward', 'ex-both', 'ex-unpublished'],
      relatedPublications: ['pub-forward'],
    }
    const entries: ArchiveEntry[] = [
      work,
      { type: 'exhibition', slug: 'ex-forward', title: 'Forward Show', venue: 'Museum A', date: '2025-05-01', images: [] },
      { type: 'exhibition', slug: 'ex-both', title: 'Both Sides Show', venue: 'Museum B', date: '2026-01-01', images: [], related: ['w-1'] },
      { type: 'exhibition', slug: 'ex-reverse', title: 'Reverse Show', venue: 'Museum C', date: '', images: [], related: ['w-1'] },
      { type: 'publication', slug: 'pub-forward', title: 'Forward Book', publisher: 'Press A', date: '2024', images: [] },
      { type: 'publication', slug: 'pub-reverse', title: 'Reverse Book', publisher: 'Press B', date: '2026', images: [], related: ['w-1'] },
    ]
    const result = relatedLinksForWork(entries, work, 'en')
    expect(result.exhibitions.map((item) => ({ slug: item.slug, href: item.href, label: item.label }))).toEqual([
      { slug: 'ex-both', href: '/en/exhibitions/ex-both', label: 'Both Sides Show, Museum B, 2026' },
      { slug: 'ex-forward', href: '/en/exhibitions/ex-forward', label: 'Forward Show, Museum A, 2025' },
      { slug: 'ex-reverse', href: '/en/exhibitions/ex-reverse', label: 'Reverse Show, Museum C' },
    ])
    expect(result.publications.map((item) => ({ slug: item.slug, href: item.href, label: item.label }))).toEqual([
      { slug: 'pub-reverse', href: '/en/publications/pub-reverse', label: 'Reverse Book, Press B, 2026' },
      { slug: 'pub-forward', href: '/en/publications/pub-forward', label: 'Forward Book, Press A, 2024' },
    ])
  })

  it.each(['en', 'zh'] as const)('prototype fixtures cover multiple exhibitions, multiple publications, and empty state in %s', (locale) => {
    const archive = prototypeArchive(locale)
    const populated = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'landscape-study')!
    const empty = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'orchard')!
    const partial = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'landscape')!

    const populatedLinks = relatedLinksForWork(archive.entries, populated, locale)
    expect(populatedLinks.exhibitions.length).toBeGreaterThanOrEqual(3)
    expect(populatedLinks.publications.length).toBeGreaterThanOrEqual(2)
    // Sorted newest year first, undated last.
    expect(populatedLinks.exhibitions.map((item) => item.slug)).toEqual([
      'oriental-origins-and-evolution',
      'early-experience-and-last-style',
      'cycle-freedom-abstract-works',
      'test-overflow-exhibition',
    ])
    expect(populatedLinks.publications.map((item) => item.slug)).toEqual([
      'yu-youhan-paintings-supplement-i',
      'exhibition-catalogue',
    ])

    // Empty work has neither exhibitions nor publications.
    const emptyLinks = relatedLinksForWork(archive.entries, empty, locale)
    expect(emptyLinks.exhibitions).toEqual([])
    expect(emptyLinks.publications).toEqual([])

    // Partial work has exhibitions only.
    const partialLinks = relatedLinksForWork(archive.entries, partial, locale)
    expect(partialLinks.exhibitions.length).toBeGreaterThan(0)
    expect(partialLinks.publications).toEqual([])
  })
})
