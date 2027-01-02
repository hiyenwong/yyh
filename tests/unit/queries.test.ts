import { describe, expect, it } from 'vitest'
import {
  canonicalWorksRoute, clampPage, entrySearchCategory, entryTypes, formatWorkGenres,
  hasInvalidSearchCategory, isPlainLeftClick, listWorks, pageSize, paginationItems,
  paramsFromUrl, parseSearchCategories, parseSort, positivePage, queryString,
  resolvedYearRange, resolveGoToPage, resolveOptimisticBase, safeSearchBack, searchCategories,
  searchEntries, searchText, selectedDecade, selectedYearDropdown, syncOptimisticState,
  timelineEntries, timelineReturnQuery, timelineTypes, validSearchText, values, workYears,
  worksControlState, yearMatches, yearParam,
} from '../../src/lib/content/queries'
import { formatPublicationDate } from '../../src/lib/content/dates'
import { entryHref, type ArchiveEntry } from '../../src/lib/content/types'
import { pageMetadata, typeLabel } from '../../src/lib/content/metadata'
import { bilingual } from './mode'

const works: ArchiveEntry[] = [
  { type: 'artwork', slug: 'arabesque', title: 'Zinc', date: '1989', genre: ['figure'], medium: ['oil'], support: ['canvas'], size: 's', area: 2, images: [] },
  { type: 'artwork', slug: 'blue', title: 'Blue', date: '1989', genre: ['abstract'], medium: ['oil'], support: ['paper'], size: 'm', area: 2, images: [] },
  { type: 'artwork', slug: 'circle', title: 'Blue', date: '1992-01', genre: ['abstract'], medium: ['ink'], support: ['paper'], size: 'l', area: 4, images: [] },
  { type: 'artwork', slug: 'unknown', title: 'Unknown', date: '', images: [] },
]
const biography: ArchiveEntry = { type: 'biography', slug: 'born', title: 'Blue', date: '1943', images: [] }
const exhibition: ArchiveEntry = { type: 'exhibition', slug: 'survey', title: 'Survey', date: '2001', summary: 'Blue archive', images: [] }
const article: ArchiveEntry = { type: 'article', slug: 'review', title: 'Review', date: '2001', author: 'Blue Curator', images: [] }
const archive = [...works, biography, exhibition, article]
const slugs = (entries: ArchiveEntry[]) => entries.map(({ slug }) => slug)

describe('archive URL state', () => {
  it('round-trips multiple and comma-separated filters', () => {
    const params = paramsFromUrl(new URL('https://example.test/?genre=figure,abstract&genre=figure&from=1989&page=2&empty='))
    expect(values(params, 'genre')).toEqual(['figure', 'abstract'])
    expect(values({ genre: 'figure' }, 'genre')).toEqual(['figure'])
    expect(values(params, 'empty')).toEqual([])
    expect(values(params, 'missing')).toEqual([])
    expect(queryString(params, { page: undefined, sort: 'date-asc' })).toBe('?genre=figure%2Cabstract&genre=figure&from=1989&sort=date-asc')
    expect(queryString({})).toBe('')
    expect(queryString({ q: 'red, blue' })).toBe('?q=red%2C+blue')
    expect(searchText(paramsFromUrl(new URL('https://example.test/?q=red%2C+blue&q=green')))).toBe('red, blue')
    expect(searchText({ q: '   red  ' })).toBe('red')
    expect(searchText({})).toBe('')
  })

  it.each([['0', 0], ['-1', 0], ['1.2', 0], ['99999999999999999', 0], ['02', 2], [undefined, 1]])(
    'parses page %s as %s', (page, expected) => expect(positivePage({ page })).toBe(expected),
  )

  it('matches year ranges, decades, exact years, legacy custom ranges and undated work', () => {
    expect(yearParam({ from: 'bad' }, 'from')).toBeUndefined()
    expect(yearParam({ year: '0000' }, 'year')).toBeUndefined()
    expect(yearParam({ year: '9999' }, 'year')).toBeUndefined()
    expect(yearParam({ from: '1989' }, 'from')).toBe(1989)
    expect(yearParam({ year: '1989' }, 'year')).toBe(1989)
    expect(resolvedYearRange({ decade: '1980' })).toEqual({ from: 1980, to: 1989 })
    expect(resolvedYearRange({ year: '1989', decade: '1980' })).toEqual({ from: 1989, to: 1989 })
    expect(resolvedYearRange({ prevDecade: '1980', decade: ['1980', '1990'] })).toEqual({ from: 1990, to: 1999 })
    expect(resolvedYearRange({ prevDecade: '1990', decade: ['1970', '1990'] })).toEqual({ from: 1970, to: 1979 })
    expect(resolvedYearRange({ prevYear: '1985', year: '1985', decade: '1990' })).toEqual({ from: 1990, to: 1999 })
    expect(resolvedYearRange({ prevDecade: '1980', decade: '1980', year: '1985' })).toEqual({ from: 1985, to: 1985 })
    expect(resolvedYearRange({ prevYear: '1985', year: '1985' })).toEqual({ from: 1985, to: 1985 })
    expect(resolvedYearRange({ prevYear: '1985-1995', year: '1985-1995', decade: '2000' })).toEqual({ from: 2000, to: 2009 })
    expect(resolvedYearRange({ year: '1985-1995' })).toEqual({ from: 1985, to: 1995 })
    expect(resolvedYearRange({ year: '1985-' })).toEqual({ from: 1985, to: undefined })
    expect(resolvedYearRange({ year: '-1995' })).toEqual({ from: undefined, to: 1995 })
    expect(resolvedYearRange({ year: '2010-1980' })).toEqual({})
    expect(resolvedYearRange({ from: '2010', to: '1980' })).toEqual({})
    expect(yearMatches('', {})).toBe(true)
    expect(yearMatches('', { from: '1980' })).toBe(false)
    expect(yearMatches('1989-01', { from: '1990' })).toBe(false)
    expect(yearMatches('1989-01', { from: '1989' })).toBe(true)
    expect(yearMatches('1989-01', { to: '1989' })).toBe(true)
    expect(yearMatches('1992', { to: '1989' })).toBe(false)
    expect(yearMatches('1989-01', { from: '1989', to: '1989' })).toBe(true)
    expect(yearMatches('1992-01', { from: '1989', to: '1989' })).toBe(false)
    expect(yearMatches('1989-01', { year: 'bad' })).toBe(true)
    expect(yearMatches('1989-01', { from: '2010', to: '1980' })).toBe(true)
    expect(selectedDecade({ from: '1980', to: '1989' })).toBe(1980)
    expect(selectedDecade({ from: '1960', to: '1969' })).toBeUndefined()
    expect(selectedYearDropdown({ from: '1980', to: '1989' })).toBeUndefined()
    expect(selectedYearDropdown({ from: '1989', to: '1989' })).toEqual({ value: '1989', label: '1989', custom: false })
    expect(selectedYearDropdown({ from: '1985', to: '1995' })).toEqual({ value: '1985-1995', label: '1985–1995', custom: true })
    expect(selectedYearDropdown({ from: '1985' })).toEqual({ value: '1985-', label: '1985–', custom: true })
    expect(selectedYearDropdown({ to: '1995' })).toEqual({ value: '-1995', label: '–1995', custom: true })
    expect(selectedYearDropdown({})).toBeUndefined()
    expect(workYears(archive, 1975)).toEqual([1992, 1989, 1975])
  })

  it('clamps pages, validates perPage (20/40/60), sort, Go to Page and pagination ellipsis', () => {
    expect(clampPage({ page: '0' }, 5)).toBe(1)
    expect(clampPage({ page: '99' }, 5)).toBe(5)
    expect(clampPage({ page: '3' }, 5)).toBe(3)
    expect(pageSize({})).toBe(20)
    expect(pageSize({ perPage: '40' })).toBe(40)
    expect(pageSize({ perPage: '60' })).toBe(60)
    expect(pageSize({ perPage: '999' })).toBe(20)
    expect(parseSort({})).toBe('date-desc')
    expect(parseSort({ sort: 'title-asc' })).toBe('title-asc')
    expect(parseSort({ sort: ['title-asc', 'size-desc'] })).toBe('size-desc')
    expect(parseSort({ sort: 'bad' })).toBe('date-desc')
    expect(resolveGoToPage('', 5)).toBeNull()
    expect(resolveGoToPage('abc', 5)).toBeNull()
    expect(resolveGoToPage('0', 5)).toBeNull()
    expect(resolveGoToPage('-2', 5)).toBeNull()
    expect(resolveGoToPage('99', 5)).toBe(5)
    expect(resolveGoToPage('03', 5)).toBe(3)
    expect(resolveGoToPage('99999999999999999999', 5)).toBe(5)
    expect(resolveGoToPage('123456789012345678901234', 8)).toBe(8)
    expect(resolveGoToPage('000000000000000000003', 5)).toBe(3)
    expect(resolveGoToPage('00000000000000000000', 5)).toBeNull()
    expect(paginationItems(1, 1)).toEqual([1])
    expect(paginationItems(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(paginationItems(1, 50)).toEqual([1, 2, 3, 4, 5, 'ellipsis', 50])
    expect(paginationItems(10, 50)).toEqual([1, 'ellipsis', 9, 10, 11, 'ellipsis', 50])
    expect(paginationItems(49, 50)).toEqual([1, 'ellipsis', 46, 47, 48, 49, 50])
  })

  it('orders existing work genres per MoDao without fabricating absent terms', () => {
    expect(formatWorkGenres([
      { slug: 'landscape', name: 'Landscape' },
      { slug: 'custom', name: 'Custom' },
      { slug: 'abstract', name: 'Abstract' },
      { slug: 'figure', name: 'Figure' },
    ], 'en')).toEqual([
      { slug: 'figure', name: 'Figure' },
      { slug: 'abstract', name: 'Abstract' },
      { slug: 'landscape', name: 'landscape' },
      { slug: 'custom', name: 'Custom' },
    ])
    expect(formatWorkGenres([{ slug: 'landscape', name: '风景' }], 'zh')).toEqual([
      { slug: 'landscape', name: '风景' },
    ])
  })

  it('invalidates optimistic control state on ABA server transitions and chains rapid updates in one epoch', () => {
    const empty = { genre: [] as string[] }
    const abstract = { genre: ['abstract'] }
    const figure = { genre: ['figure'] }
    const s0 = { key: 'A', epoch: 0, pending: null as typeof empty | null }
    expect(syncOptimisticState(s0, 'A')).toBe(s0)
    // Optimistic click on A -> Abstract
    const s1 = { key: 'A', epoch: 0, pending: abstract }
    const refAfterClick1 = { epoch: 0, state: abstract }
    // Rapid second click in same epoch still builds on ref
    expect(resolveOptimisticBase(refAfterClick1, s1.epoch, empty)).toEqual(abstract)
    // Server catches up to B -> epoch advances and pending clears
    const s2 = syncOptimisticState(s1, 'B')
    expect(s2).toEqual({ key: 'B', epoch: 1, pending: null })
    // User clicks top nav Works back to A -> epoch advances again, old A state is NOT resurrected
    const s3 = syncOptimisticState(s2, 'A')
    expect(s3).toEqual({ key: 'A', epoch: 2, pending: null })
    // Even if an earlier ref survived from epoch 0, next interaction starts cleanly from empty initial
    expect(resolveOptimisticBase(refAfterClick1, s3.epoch, empty)).toEqual(empty)
    expect(resolveOptimisticBase({ epoch: 2, state: figure }, s3.epoch, empty)).toEqual(figure)
  })

  it('canonicalizes works routes across parameter order, defaults and basePath prefixes', () => {
    expect(canonicalWorksRoute('/en/works?sort=title-asc&genre=abstract'))
      .toBe('/en/works?genre=abstract&sort=title-asc')
    expect(canonicalWorksRoute('/yyh/en/works?sort=title-asc&genre=abstract&page=1&perPage=20'))
      .toBe('/en/works?genre=abstract&sort=title-asc')
    expect(canonicalWorksRoute('/en/works?genre=figure&genre=abstract&decade=1980&sort=date-desc'))
      .toBe('/en/works?genre=abstract&genre=figure&from=1980&to=1989')
    expect(canonicalWorksRoute('/en/works?genre=abstract&page=2&perPage=40'))
      .not.toBe(canonicalWorksRoute('/en/works?genre=abstract&perPage=40'))
    expect(canonicalWorksRoute('/zh/works?genre=abstract'))
      .not.toBe(canonicalWorksRoute('/en/works?genre=abstract'))
  })

  it('recognizes only unmodified primary-button clicks for client interception', () => {
    expect(isPlainLeftClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(true)
    expect(isPlainLeftClick({ button: 1, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
    expect(isPlainLeftClick({ button: 2, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
    expect(isPlainLeftClick({ button: 0, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
    expect(isPlainLeftClick({ button: 0, metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBe(false)
    expect(isPlainLeftClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe(false)
    expect(isPlainLeftClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBe(false)
  })
})

it('applies OR within a facet, AND across facets and supports every sort', () => {
  expect(slugs(listWorks(archive, { genre: ['figure', 'abstract'], medium: 'oil', support: 'paper', size: 'm' }, 'en'))).toEqual(['blue'])
  expect(slugs(listWorks(archive, { size: 'unknown' }, 'en'))).toEqual(['unknown'])
  expect(slugs(listWorks(archive, {}, 'en'))).toEqual(['circle', 'blue', 'arabesque', 'unknown'])
  expect(slugs(listWorks(archive, { sort: 'date-asc' }, 'en'))).toEqual(['blue', 'arabesque', 'circle', 'unknown'])
  expect(slugs(listWorks(archive, { sort: 'title-asc' }, 'en'))).toEqual(['blue', 'circle', 'unknown', 'arabesque'])
  expect(slugs(listWorks(archive, { sort: 'size-asc' }, 'en'))).toEqual(['blue', 'arabesque', 'circle', 'unknown'])
  expect(slugs(listWorks(archive, { sort: 'size-desc' }, 'en'))).toEqual(['circle', 'blue', 'arabesque', 'unknown'])
})

it('orders works of equal size by date (newest first, undated last), then title A–Z, then slug', () => {
  const work = (slug: string, date: string, title: string): ArchiveEntry => ({ type: 'artwork', slug, title, date, area: 6, images: [] })
  // Slugs run against the expected order, so a slug-only tie-break cannot pass.
  const tied = [work('a-undated', '', 'Alpha'), work('b-old', '1980', 'Alpha'), work('c-zebra', '1990', 'Zebra'), work('e-apple', '1990', 'Apple'), work('d-apple', '1990', 'Apple')]
  for (const sort of ['size-asc', 'size-desc']) {
    expect(slugs(listWorks(tied, { sort }, 'en'))).toEqual(['d-apple', 'e-apple', 'c-zebra', 'b-old', 'a-undated'])
  }
})

it('keeps empty dates and areas last in both directions, zero valid, and existing deterministic ties', () => {
  const zero = { ...works[0], slug: 'zero', area: 0, date: '1980' }
  const empty = { ...works[3], slug: 'empty' }
  const entries = [works[3], ...works.slice(0, 3), zero, empty]
  expect(slugs(listWorks(entries, { sort: 'size-asc' }, 'en'))).toEqual(['zero', 'blue', 'arabesque', 'circle', 'empty', 'unknown'])
  expect(slugs(listWorks(entries, { sort: 'size-desc' }, 'en'))).toEqual(['circle', 'blue', 'arabesque', 'zero', 'empty', 'unknown'])
  expect(slugs(listWorks(entries, { sort: 'date-asc' }, 'en'))).toEqual(['zero', 'blue', 'arabesque', 'circle', 'empty', 'unknown'])
  expect(slugs(listWorks(entries, { sort: 'date-desc' }, 'en'))).toEqual(['circle', 'blue', 'arabesque', 'zero', 'empty', 'unknown'])
  for (const sort of ['date-asc', 'date-desc', 'size-asc', 'size-desc']) {
    const sorted = listWorks(entries, { sort }, 'en')
    expect(slugs([...sorted.slice(0, 3), ...sorted.slice(3)])).toEqual(slugs(listWorks([...entries].reverse(), { sort }, 'en')))
  }
})

it('uses destination URL state during external navigation and keeps newer intent over stale snapshots', () => {
  const empty = worksControlState({})
  expect(empty.genre).toEqual([])
  expect(worksControlState({ genre: 'abstract,abstract', perPage: '40', sort: 'title-asc', year: '1989' })).toMatchObject({
    genre: ['abstract'], perPage: 40, sort: 'title-asc', from: '1989', to: '1989', page: 1,
  })
  const pending = { ...empty, genre: ['abstract'] }
  const state = { key: JSON.stringify(empty), epoch: 2, pending }
  const stale = syncOptimisticState(state, 'older-response', JSON.stringify(pending))
  expect(stale.pending).toBe(pending)
  expect(stale.epoch).toBe(2)
  expect(syncOptimisticState(stale, JSON.stringify(pending), JSON.stringify(pending))).toMatchObject({ epoch: 3, pending: null })
  expect(syncOptimisticState(state, JSON.stringify(empty), JSON.stringify(pending), JSON.stringify(pending)))
    .toMatchObject({ key: JSON.stringify(empty), epoch: 3, pending: null })
})

it('validates native Go submissions with the same clamp/restore semantics as the client', () => {
  expect(clampPage({ page: '1', goToPage: '2' }, 2)).toBe(2)
  expect(clampPage({ page: '2', goToPage: '0' }, 5)).toBe(2)
  expect(clampPage({ page: '2', goToPage: '' }, 5)).toBe(2)
  expect(clampPage({ page: '2', goToPage: 'invalid' }, 5)).toBe(2)
  expect(clampPage({ page: '1', goToPage: '99999999999999999999999999' }, 3)).toBe(3)
})

it('searches title, summary and author, orders in MoDao 5-category order, filters by In categories, and omits biography', () => {
  expect(validSearchText('余友')).toBe(true)
  expect(validSearchText('余')).toBe(false)
  expect(validSearchText('余'.repeat(81))).toBe(false)
  const publication: ArchiveEntry = { type: 'publication', slug: 'book', title: 'Blue Book', date: '2016-06-01', images: [] }
  const news: ArchiveEntry = { type: 'article', slug: 'dispatch', category: 'news', title: 'Blue News', date: '2025', images: [] }
  const mixed = [news, publication, article, exhibition, biography, ...works]
  expect(slugs(searchEntries(mixed, 'BLUE', 'en'))).toEqual(['blue', 'circle', 'survey', 'review', 'book', 'dispatch'])
  expect(slugs(searchEntries(mixed, 'BLUE', 'en', ['publication', 'work']))).toEqual(['blue', 'circle', 'book'])
  expect(slugs(searchEntries(mixed, 'BLUE', 'en', ['news']))).toEqual(['dispatch'])
  expect(slugs(searchEntries(mixed, 'BLUE', 'en', ['literature']))).toEqual(['review'])
  expect(parseSearchCategories({ in: ['NEWS,work', 'bad', 'work'] })).toEqual(['work', 'news'])
  expect(parseSearchCategories({ in: ['exhibition', 'publication'] })).toEqual(['exhibition', 'publication'])
  expect(hasInvalidSearchCategory({ in: ['work', 'NEWS'] })).toBe(false)
  expect(hasInvalidSearchCategory({ in: ['work,biography'] })).toBe(true)
  expect(hasInvalidSearchCategory({})).toBe(false)
  expect(searchCategories).toEqual(['work', 'exhibition', 'literature', 'publication', 'news'])
  expect(entrySearchCategory(works[0])).toBe('work')
  expect(entrySearchCategory(exhibition)).toBe('exhibition')
  expect(entrySearchCategory(article)).toBe('literature')
  expect(entrySearchCategory(publication)).toBe('publication')
  expect(entrySearchCategory(news)).toBe('news')
  expect(entrySearchCategory(biography)).toBeNull()
})

it('validates safe search back return paths and formats publication dates', () => {
  expect(safeSearchBack(undefined, 'en')).toBe('/en')
  expect(safeSearchBack('/en/works?genre=abstract', 'en')).toBe('/en/works?genre=abstract')
  expect(safeSearchBack('/yyh/en/works?genre=abstract', 'en', '/yyh')).toBe('/en/works?genre=abstract')
  expect(safeSearchBack('/en/search?q=foo', 'en')).toBe('/en')
  expect(safeSearchBack('https://evil.example/en/works', 'en')).toBe('/en')
  expect(safeSearchBack('//evil.example/en/works', 'en')).toBe('/en')
  expect(safeSearchBack('/zh/works', 'en')).toBe('/en')
  expect(safeSearchBack('/en/works\\bad', 'en')).toBe('/en')
  expect(safeSearchBack('/en/' + 'a'.repeat(250), 'en')).toBe('/en')
  expect(formatPublicationDate('2016-06-01', 'en')).toBe('June 2016')
  expect(formatPublicationDate('2016-06-01', 'zh')).toBe('2016年6月')
  expect(formatPublicationDate('2016-06', 'en')).toBe('June 2016')
  expect(formatPublicationDate('2016', 'en')).toBe('2016')
  expect(formatPublicationDate('2016', 'zh')).toBe('2016年')
  expect(formatPublicationDate('', 'en')).toBe('')
})

it('aggregates the selected timeline types and produces locale-specific canonical paths', () => {
  expect(timelineTypes({})).toEqual(['biography'])
  expect(timelineTypes({ types: [...entryTypes, 'bad'] })).toEqual(entryTypes)
  expect(slugs(timelineEntries(archive, { types: 'artwork,article,exhibition', from: '1990' }))).toEqual(['review', 'survey', 'circle'])
  expect(entryHref('en', biography)).toBe('/en/timeline#born')
  expect(entryHref('zh', exhibition)).toBe('/zh/exhibitions/survey')
  expect(typeLabel('zh', 'Works', '作品')).toBe('作品')
  expect(typeLabel('en', 'Works', '作品')).toBe('Works')
  expect(pageMetadata('en', '/works', 'Works')).toMatchObject({ alternates: { canonical: expect.stringMatching(/\/en\/works$/) } })
  expect(pageMetadata('zh', '/works', '作品', '档案', {
    ...works[0], images: [{ url: '/art.webp', width: 80, height: 120, alt: '画' }],
  })).toMatchObject({ description: '档案', openGraph: { images: [{ alt: '画' }] } })
})

it.runIf(bilingual)('lists every published language as an alternate when both are public', () => {
  expect(pageMetadata('en', '/works', 'Works')).toMatchObject({ alternates: { languages: { en: expect.stringMatching(/\/en\/works$/), 'zh-Hans': expect.stringMatching(/\/zh\/works$/) } } })
})

it.runIf(!bilingual)('writes no hreflang group and no og:locale while only English is public', () => {
  const metadata = pageMetadata('en', '/works', 'Works', undefined, undefined, ['en', 'zh'])
  expect(metadata.alternates).toEqual({ canonical: expect.stringMatching(/\/en\/works$/) })
  expect(JSON.stringify(metadata)).not.toMatch(/zh|locale/)
})

describe('timelineReturnQuery', () => {
  const fallback = { types: 'article' }
  it('keeps the filters of the timeline the visitor came from', () => {
    expect(timelineReturnQuery('types=article&articleKind=news&brief=off', fallback))
      .toBe('?types=article&articleKind=news&brief=off')
    expect(timelineReturnQuery('from=1980&to=1989&types=biography%2Cexhibition', fallback))
      .toBe('?types=biography%2Cexhibition&from=1980&to=1989')
  })
  it('uses the fallback without context and ignores anything that is not a timeline filter', () => {
    expect(timelineReturnQuery(undefined, fallback)).toBe('?types=article')
    expect(timelineReturnQuery('redirect=https://example.test&types=%3Cscript%3E', fallback)).toBe('?types=article')
    expect(timelineReturnQuery(['types=a'], fallback)).toBe('?types=article')
  })
})
