import { describe, expect, it } from 'vitest'
import { prototypeArchive } from '../../src/lib/content/prototype'
import type { ArchiveEntry, RelatedExhibition, RelatedPublication } from '../../src/lib/content/types'
import {
  collectPublishedRelatedDocs,
  collectPublishedRelationSlugs,
  compareRelatedExhibitions,
  compareRelatedPublications,
  extractFourDigitYear,
  formatRelatedExhibitionLabel,
  formatRelatedPublicationLabel,
  relatedLinksForWork,
  resolveRelatedYear,
} from '../../src/lib/content/work-relations'

describe('DC-008 year extraction, PR #41 year priority, and label formatting', () => {
  it('extracts valid 4-digit years and prioritizes item.year over startDate/publishedAt fallback', () => {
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

    // item.year takes precedence; falls back to startDate/publishedAt when item.year is absent or blank.
    expect(resolveRelatedYear('2027', '2026-03-20')).toBe('2027')
    expect(resolveRelatedYear(undefined, '2026-03-20')).toBe('2026')
    expect(resolveRelatedYear('', '2025-03-14')).toBe('2025')
    expect(resolveRelatedYear('  ', '')).toBeUndefined()
  })

  it('joins only non-empty RelatedExhibition fields with locale-specific separators and no orphan commas', () => {
    expect(formatRelatedExhibitionLabel({
      slug: 'origins',
      title: 'Oriental Origins & Evolution',
      venue: 'Shenzhen International Museum of Art',
      city: 'Shenzhen',
      country: 'China',
      startDate: '2026-03-20',
      year: '2026',
    }, 'en')).toBe('Oriental Origins & Evolution, Shenzhen International Museum of Art, Shenzhen, China, 2026')

    expect(formatRelatedExhibitionLabel({
      slug: 'origins',
      title: '东方源流与演进',
      venue: '深圳国际美术馆',
      city: '深圳',
      country: '中国',
      startDate: '2026-03-20',
      year: '2026',
    }, 'zh')).toBe('东方源流与演进，深圳国际美术馆，深圳，中国，2026')

    // Missing year falls back to startDate; empty/whitespace fields leave no orphan commas.
    expect(formatRelatedExhibitionLabel({
      slug: 'minimal',
      title: '  Minimal Show  ',
      venue: '',
      city: '   ',
      country: undefined,
      startDate: '2024-10-18',
    }, 'en')).toBe('Minimal Show, 2024')

    expect(formatRelatedExhibitionLabel({
      slug: 'undated',
      title: '无年份展览',
      venue: '上海美术馆',
      city: undefined,
      country: '',
    }, 'zh')).toBe('无年份展览，上海美术馆')
  })

  it('joins only non-empty RelatedPublication fields with locale-specific separators', () => {
    expect(formatRelatedPublicationLabel({
      slug: 'supplement-i',
      title: 'Yu Youhan Paintings, Supplement I',
      publisher: "Shanghai People's Fine Arts Publishing House",
      place: 'Shanghai',
      publishedAt: '2026-06-01',
      year: '2026',
    }, 'en')).toBe("Yu Youhan Paintings, Supplement I, Shanghai People's Fine Arts Publishing House, Shanghai, 2026")

    expect(formatRelatedPublicationLabel({
      slug: 'supplement-i',
      title: '余友涵画集·补编一',
      publisher: '上海人民美术出版社',
      place: '上海',
      publishedAt: '2026-06-01',
      year: '2026',
    }, 'zh')).toBe('余友涵画集·补编一，上海人民美术出版社，上海，2026')

    // Missing year falls back to publishedAt.
    expect(formatRelatedPublicationLabel({
      slug: 'fallback-date',
      title: 'Monograph',
      publisher: 'Archive Press',
      publishedAt: '2023-09-15',
    }, 'en')).toBe('Monograph, Archive Press, 2023')

    expect(formatRelatedPublicationLabel({
      slug: 'undated-book',
      title: 'Undated Monograph',
      publisher: '',
      place: '  Beijing  ',
    }, 'en')).toBe('Undated Monograph, Beijing')
  })
})

describe('DC-008 sorting', () => {
  it('sorts exhibitions and publications by year descending (item.year -> startDate/publishedAt, undated last) then title and slug', () => {
    const exhibitions: RelatedExhibition[] = [
      { slug: 'undated-a', title: 'Alpha' },
      { slug: 'beta-2', title: 'Beta', startDate: '2024-01-01' },
      { slug: 'beta-1', title: 'Beta', startDate: '2024-11-30', year: '2024' },
      { slug: 'alpha-2024', title: 'Alpha', startDate: '2024-05-01' },
      { slug: 'gamma-2026', title: 'Gamma', year: '2026' },
      { slug: 'undated-z', title: 'Zeta' },
    ]
    expect([...exhibitions].sort((a, b) => compareRelatedExhibitions(a, b, 'en')).map((item) => item.slug)).toEqual([
      'gamma-2026',
      'alpha-2024',
      'beta-1',
      'beta-2',
      'undated-a',
      'undated-z',
    ])

    const publications: RelatedPublication[] = [
      { slug: 'pub-undated', title: 'Alpha Book' },
      { slug: 'pub-2025', title: 'Beta Book', publishedAt: '2025-02-01' },
      { slug: 'pub-2026', title: 'Gamma Book', year: '2026', publishedAt: '2024-01-01' },
    ]
    expect([...publications].sort((a, b) => compareRelatedPublications(a, b, 'en')).map((item) => item.slug)).toEqual([
      'pub-2026',
      'pub-2025',
      'pub-undated',
    ])
  })
})

describe('forward-compatible relation union, draft filtering, and work link resolution', () => {
  it('unions optional forward relations with reverse relations, filters drafts, and deduplicates by id and slug', () => {
    const publishedTargets = [
      { id: 10, slug: 'pub-a', _status: 'published', title: 'A' },
      { id: 20, slug: 'pub-b', _status: 'published', title: 'B' },
      { id: 30, slug: 'draft-c', _status: 'draft', title: 'Draft' },
      { id: 40, slug: 'pub-b', _status: 'published', title: 'Dup B' },
    ]
    const forwardRefs = [
      10,
      { id: 10, _status: 'published', slug: 'pub-a' },
      { id: 30, _status: 'draft', slug: 'draft-c' },
      30,
      999,
    ]
    const reverseTargets = [
      { id: 20, slug: 'pub-b', _status: 'published', refs: [1, { id: 2 }] },
      { id: 10, slug: 'pub-a', _status: 'published', refs: [{ id: 1 }] },
      { id: 30, slug: 'draft-c', _status: 'draft', refs: [1] },
      { id: 40, slug: 'pub-b', _status: 'published', refs: [1] },
    ]

    expect(collectPublishedRelatedDocs(publishedTargets, forwardRefs, reverseTargets, 1).map(({ id, slug }) => ({ id, slug })))
      .toEqual([{ id: 10, slug: 'pub-a' }, { id: 20, slug: 'pub-b' }])
    expect(collectPublishedRelationSlugs(publishedTargets, forwardRefs, reverseTargets, 1))
      .toEqual(['pub-a', 'pub-b'])

    // Backward-compatible when forwardRefs is undefined (before backend PR #41 merges).
    expect(collectPublishedRelationSlugs(publishedTargets, undefined, reverseTargets, 1))
      .toEqual(['pub-b', 'pub-a'])

    // Empty when neither side references the owner.
    expect(collectPublishedRelationSlugs(publishedTargets, [], reverseTargets, 999))
      .toEqual([])
  })

  it('deduplicates, sorts, and formats PR #41 RelatedExhibition[] / RelatedPublication[] directly from ArchiveEntry', () => {
    const work: ArchiveEntry = {
      type: 'artwork',
      slug: 'w-1',
      title: 'Work 1',
      date: '1989',
      images: [],
      relatedExhibitions: [
        { slug: 'ex-reverse', title: 'Reverse Show', venue: 'Museum C' },
        { slug: 'ex-forward', title: 'Forward Show', venue: 'Museum A', startDate: '2025-05-01' },
        { slug: 'ex-both', title: 'Both Sides Show', venue: 'Museum B', startDate: '2026-01-01', year: '2026' },
        { slug: 'ex-both', title: 'Duplicate Should Drop', venue: 'Museum B', year: '2026' },
      ],
      relatedPublications: [
        { slug: 'pub-forward', title: 'Forward Book', publisher: 'Press A', publishedAt: '2024' },
        { slug: 'pub-reverse', title: 'Reverse Book', publisher: 'Press B', place: 'Shanghai', year: '2026' },
        { slug: 'pub-reverse', title: 'Dup Book', publisher: 'Press B', year: '2026' },
      ],
    }
    const result = relatedLinksForWork(work, 'en')
    expect(result.exhibitions.map((item) => ({ slug: item.slug, href: item.href, label: item.label }))).toEqual([
      { slug: 'ex-both', href: '/en/exhibitions/ex-both', label: 'Both Sides Show, Museum B, 2026' },
      { slug: 'ex-forward', href: '/en/exhibitions/ex-forward', label: 'Forward Show, Museum A, 2025' },
      { slug: 'ex-reverse', href: '/en/exhibitions/ex-reverse', label: 'Reverse Show, Museum C' },
    ])
    expect(result.publications.map((item) => ({ slug: item.slug, href: item.href, label: item.label }))).toEqual([
      { slug: 'pub-reverse', href: '/en/publications/pub-reverse', label: 'Reverse Book, Press B, Shanghai, 2026' },
      { slug: 'pub-forward', href: '/en/publications/pub-forward', label: 'Forward Book, Press A, 2024' },
    ])
  })

  it.each(['en', 'zh'] as const)('prototype fixtures populate PR #41 RelatedExhibition/RelatedPublication arrays across populated, partial, and empty works in %s', (locale) => {
    const archive = prototypeArchive(locale)
    const populated = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'landscape-study')!
    const empty = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'orchard')!
    const partial = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === 'landscape')!

    const populatedLinks = relatedLinksForWork(populated, locale)
    expect(populatedLinks.exhibitions.length).toBeGreaterThanOrEqual(3)
    expect(populatedLinks.publications.length).toBeGreaterThanOrEqual(2)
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

    const emptyLinks = relatedLinksForWork(empty, locale)
    expect(emptyLinks.exhibitions).toEqual([])
    expect(emptyLinks.publications).toEqual([])

    const partialLinks = relatedLinksForWork(partial, locale)
    expect(partialLinks.exhibitions.length).toBeGreaterThan(0)
    expect(partialLinks.publications).toEqual([])
  })
})
